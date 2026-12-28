// @vitest-environment node
//
// What the page does around its own design (design audit, December 2026).
// Read from index.css. e2e/specs/layout.android.spec.ts checks the same in
// a real browser.
//
// RESP-10: a pull down at the top of a screen reloaded ParkProof in Chrome,
// in the installed app and in a tab, losing the photo, the answer or the
// save form.
//
// RESP-07: nine 14 px text fields, and an iPhone zooms the page in when a
// field under 16 px takes focus, and stays zoomed.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss } from './test-support/css-blocks'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const read = (rel: string) => fs.readFileSync(new URL(rel, SRC), 'utf8')
const CSS = parseCss(INDEX_CSS)

/** Every non-test .tsx file under src/, as [path relative to src, source]. */
function componentSources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      else if (e.name.endsWith('.tsx') && !e.name.includes('.test.')) out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
    }
  }
  walk(SRC, '')
  return out
}

/** Each opening tag of an element: its name and attribute text, nested {...} kept intact (an arrow's > too). */
function openingTags(src: string, names: string[]): { name: string; attrs: string }[] {
  const out: { name: string; attrs: string }[] = []
  for (const m of src.matchAll(new RegExp(`<(${names.join('|')})\\b`, 'g'))) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    out.push({ name: m[1], attrs: src.slice(m.index, i) })
  }
  return out
}

describe('pull to refresh (audit RESP-10)', () => {
  it('is off on the page, in a tab as well as in the installed app, and only up and down', () => {
    const rule = blockAt(CSS, 'html, body')
    expect(rule, 'an html, body rule at the top level, inside no media query').toBeDefined()
    expect(rule!.decls.get('overscroll-behavior-y')).toBe('none')
    // The sideways overscroll is the browser's own back and forward swipe: never touched.
    const anyOverscroll = allBlocks(CSS).flatMap(({ block }) => [...block.decls.keys()].filter((k) => k.startsWith('overscroll-behavior')))
    expect(anyOverscroll).toEqual(['overscroll-behavior-y'])
  })
})

describe('text fields on a touch screen (audit RESP-07)', () => {
  const coarse = allBlocks(CSS).find(({ around }) => around.length === 1 && around[0] === '@media (pointer: coarse)')

  it('are at least 16 px: every text field, text area and select, but a checkbox, a radio or a button', () => {
    expect(coarse, 'a rule in @media (pointer: coarse)').toBeDefined()
    const { block } = coarse!
    expect(block.decls.get('font-size')).toBe('max(16px, 1em)')
    const prelude = block.prelude
    expect(prelude).toMatch(/^:is\(input:not\(/)
    expect(prelude).toMatch(/, textarea, select\)/)
    for (const type of ['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden']) {
      expect(prelude, `leaves input type ${type} alone`).toContain(`[type='${type}']`)
    }
  })

  it("keep a field's own size where it is 16 px or more, and cover every field the app has", () => {
    const kept = coarse!.block.prelude.match(/\):not\(([^)]*)\)$/)?.[1].split(',').map((s) => s.trim().replace(/^\./, ''))
    expect(kept, 'the sizes the rule leaves alone').toEqual(['text-base', 'text-lg', 'text-xl', 'text-2xl', 'text-3xl', 'text-4xl'])
    // Every text field's own size, if it has one: under 16 px (the rule raises it) or in the list
    // above (it keeps its own). Anything else (an arbitrary size) is one the rule can't judge.
    const raised = ['text-2xs', 'text-xs', 'text-sm']
    const odd: string[] = []
    let fields = 0
    for (const [file, src] of componentSources()) {
      for (const { name, attrs } of openingTags(src, ['input', 'textarea', 'select', 'Input', 'Textarea'])) {
        const type = attrs.match(/\btype="([^"]+)"/)?.[1]
        if (type && ['checkbox', 'radio', 'file', 'hidden'].includes(type)) continue
        fields++
        for (const size of attrs.match(/(?<![\w:-])text-(?:2xs|xs|sm|base|lg|[2-9]?xl|\[[^\]]+\])(?![\w-])/g) ?? []) {
          if (!raised.includes(size) && !kept!.includes(size)) odd.push(`${file}: <${name}> ${size}`)
        }
      }
    }
    expect(fields, 'the scan found the fields').toBeGreaterThan(25)
    expect(odd).toEqual([])
    // ui/Input is 16 px already, so it keeps its own size.
    expect(read('components/ui/Input.tsx')).toMatch(/\btext-base\b/)
  })

  it('never by stopping zoom: the viewport tag lets the page be pinched', () => {
    const html = fs.readFileSync(new URL('../index.html', SRC), 'utf8')
    const viewport = html.match(/<meta\s+name="viewport"\s+content="([^"]*)"/)?.[1]
    expect(viewport).toBeDefined()
    expect(viewport).not.toMatch(/maximum-scale|user-scalable\s*=\s*(?:no|0)/)
  })
})
