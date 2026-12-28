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
// THEME-08: no colour scheme, so the browser drew its own parts for a light
// page on the dark vault; a contrast theme on Windows lost every card's
// edge; and a printed record lost the vault and kept its light text on
// white paper.
//
// RESP-07: nine 14 px text fields, and an iPhone zooms the page in when a
// field under 16 px takes focus, and stays zoomed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { INDEX_CSS, colour, contrast } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss } from './test-support/css-blocks'
import { navigationUrlForPoint } from './walk-back'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const read = (rel: string) => fs.readFileSync(new URL(rel, SRC), 'utf8')
const CSS = parseCss(INDEX_CSS)

afterEach(() => {
  vi.unstubAllGlobals()
})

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

/** The light surfaces of the focus ring's rule, as written in it (.bg-white, .bg-paper-50...). */
function focusRingLightList(): string[] {
  const code = INDEX_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
  const m = code.match(/:where\(([^)]*)\)\s*:is\([^)]*\):focus-visible\s*\{[^}]*outline-color/)
  if (!m) throw new Error("index.css's focus ring rule for light surfaces moved: update this test")
  return m[1].split(',').map((s) => s.trim())
}

describe('pull to refresh (audit RESP-10)', () => {
  it('is off on the page, in a tab as well as in the installed app, and only up and down', () => {
    const rule = blockAt(CSS, 'html, body')
    expect(rule, 'an html, body rule at the top level, inside no media query').toBeDefined()
    expect(rule!.decls.get('overscroll-behavior-y')).toBe('none')
    // The sideways overscroll is the browser's own back and forward swipe: never touched, here or
    // in any other rule. An open sheet's panel keeps only its up and down scrolling (RESP-12).
    const anyOverscroll = allBlocks(CSS).flatMap(({ block }) => [...block.decls.keys()].filter((k) => k.startsWith('overscroll-behavior')))
    expect(anyOverscroll.length).toBeGreaterThan(0)
    expect(new Set(anyOverscroll)).toEqual(new Set(['overscroll-behavior-y']))
  })
})

describe('colour scheme (audit THEME-08)', () => {
  it('is dark on the vault and light on every light surface, the focus ring\'s list', () => {
    expect(blockAt(CSS, ':root')?.decls.get('color-scheme')).toBe('dark')
    const light = allBlocks(CSS).find(({ block, around }) => around.length === 0 && block.decls.get('color-scheme') === 'light')
    expect(light, 'a top-level rule that makes light surfaces light').toBeDefined()
    const list = light!.block.prelude.match(/^:where\((.*)\)$/)?.[1].split(',').map((s) => s.trim())
    // The same surfaces, so a native checkbox, select or date picker is light wherever the focus
    // ring turns dark, and a new light surface goes in both (focus-ring-contrast.test.ts keeps that
    // list whole).
    expect(list).toEqual(focusRingLightList())
  })
})

describe('contrast themes (audit THEME-08)', () => {
  it('give every card and glass row on the vault a border, and nothing changes outside them', () => {
    const rule = blockAt(CSS, '@media (forced-colors: active)', '.gf-card, .gf-card-lg')
    expect(rule, 'the rule in @media (forced-colors: active)').toBeDefined()
    expect(rule!.decls.get('border')).toBe('1px solid CanvasText')
    // Outside a contrast theme no rule gives a card a border, so nothing moves.
    const outside = allBlocks(CSS).filter(
      ({ block, around }) => !around.includes('@media (forced-colors: active)') && /gf-card/.test(block.prelude) && [...block.decls.keys()].some((k) => k.startsWith('border')),
    )
    expect(outside.map(({ block }) => block.prelude)).toEqual([])
  })
})

describe('printing (audit THEME-08)', () => {
  const print = (selector: string) => blockAt(CSS, '@media print', selector)

  it('prints every text dark on white, with no shadow, glow or colour fade', () => {
    expect(print('html, body')?.decls.get('background')).toBe('#fff !important')
    const every = print('*, *::before, *::after')
    expect(every).toBeDefined()
    expect(Object.fromEntries(every!.decls)).toEqual({
      color: 'var(--color-ink-900) !important',
      background: 'transparent !important',
      'box-shadow': 'none !important',
      'text-shadow': 'none !important',
      filter: 'none !important',
      transition: 'none !important',
    })
    expect(contrast(colour('ink-900'), colour('white'))).toBeGreaterThan(7)
  })

  it('leaves out each screen\'s Back, the walking directions and what floats over the page, never the address', () => {
    const hidden = (blockAt(CSS, '@media print')?.children ?? []).find((b) => b.decls.get('display') === 'none !important')
    expect(hidden, 'a print rule that hides').toBeDefined()
    const selectors = hidden!.prelude.split(',').map((s) => s.trim())
    expect(selectors).toContain('.fixed')
    const prefixes = selectors.map((s) => s.match(/^a\[href\^='([^']+)'\]$/)?.[1]).filter((p): p is string => !!p)
    const hides = (url: string) => prefixes.some((p) => url.startsWith(p))
    // Both kinds of walking directions src/lib/walk-back.ts makes: Apple Maps on an Apple device,
    // Google Maps elsewhere.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
    expect(hides(navigationUrlForPoint({ lat: -37.81, lng: 144.96 })), 'Apple Maps directions').toBe(true)
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 7)' })
    expect(hides(navigationUrlForPoint({ lat: -37.81, lng: 144.96 })), 'Google Maps directions').toBe(true)
    // The record's address is a link to the map too: it is the address, so it prints.
    expect(read('components/SessionDetail.tsx')).toContain('href={`https://www.google.com/maps?q=')
    expect(hides('https://www.google.com/maps?q=-37.81,144.96'), 'the address').toBe(false)
    // BackButton, every screen's Back, prints nothing.
    expect(read('components/ui/BackButton.tsx')).toMatch(/className=\{`[^`]*\bprint:hidden\b/)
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
