// @vitest-environment node
//
// Text fields read as fields, and their placeholders can be read (audit
// A11Y-10 and A11Y-11, Dec 2026). The edge was paper-300, 1.31:1 on a white
// card, so in sun an empty name or note field looked like more card (WCAG
// 1.4.11 asks 3:1). Placeholders were ink-400 (4.42:1) or, in the
// textareas, no colour at all, which Tailwind's preflight paints at half
// the text colour (3.4:1); 1.4.3 asks 4.5:1 for the worked examples in them.
// Fields now rest on ink-400 with ink-500 placeholders: ui/Input and
// ui/Textarea carry both, and the few raw fields left carry the same classes.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS, colour, contrast } from './test-support/css-colors'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const read = (rel: string) => fs.readFileSync(new URL(rel, SRC), 'utf8')

/** Every non-test .ts and .tsx file under src/, as [path relative to src, source]. */
function appSources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      else if (/\.tsx?$/.test(e.name) && !e.name.includes('.test.') && !e.name.endsWith('.d.ts')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
      }
    }
  }
  walk(SRC, '')
  return out
}

/** `src` with comments blanked out (same length), so a tag named in a comment doesn't count. */
const withoutComments = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}|\/\*[\s\S]*?\*\/|(?<![:"'`])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))

/** The attribute text of each opening tag of an element, nested {...} kept intact. */
function openingTags(src: string, name: string): { line: number; attrs: string }[] {
  const out: { line: number; attrs: string }[] = []
  for (const m of src.matchAll(new RegExp(`<${name}\\b`, 'g'))) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    out.push({ line: src.slice(0, m.index).split('\n').length, attrs: src.slice(m.index, i) })
  }
  return out
}

/**
 * A field's classes: className="...", a template's text, or a constant in
 * the same file (className={INLINE_FIELD_CLASS}).
 */
function fieldClasses(attrs: string, src: string): string[] | null {
  const plain = attrs.match(/\sclassName="([^"]*)"/)
  if (plain) return plain[1].split(/\s+/)
  const template = attrs.match(/\sclassName=\{`([^`]*)`/)
  if (template) return template[1].replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)
  const constant = attrs.match(/\sclassName=\{([A-Z_][A-Z0-9_]*)\}/)
  if (constant) {
    const value = src.match(new RegExp(`const ${constant[1]}\\s*=\\s*'([^']*)'`))
    return value ? value[1].split(/\s+/) : null
  }
  return null
}

/** Input types that aren't text fields: their look is the browser's or a chip's. */
const NOT_TEXT = ['checkbox', 'radio', 'file', 'hidden', 'range', 'color', 'submit', 'button', 'reset', 'image']

/** The light surfaces of index.css's focus rules, as colour names: the cards, sheets and boxes a field can sit in. */
const LIGHT = (INDEX_CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/:where\(([^)]*)\)\s*:is\(/)?.[1] ?? '')
  .split(',')
  .map((s) => s.trim().replace(/^\.bg-/, ''))
  .filter(Boolean)

describe('text fields', () => {
  it('have no placeholder at ink-400 anywhere', () => {
    const left = appSources()
      .filter(([, src]) => src.includes('placeholder:text-ink-400'))
      .map(([file]) => file)
    expect(left).toEqual([])
  })

  it('are all ui/Textarea where they take more than a line', () => {
    const raw = appSources()
      .filter(([file, src]) => file !== 'components/ui/Textarea.tsx' && /<textarea\b/.test(src))
      .map(([file]) => file)
    expect(raw).toEqual([])
  })

  it('in ui/Input and ui/Textarea, rest on ink-400 with ink-500 placeholders', () => {
    for (const file of ['components/ui/Input.tsx', 'components/ui/Textarea.tsx']) {
      const src = read(file)
      const tag = file.endsWith('Input.tsx') ? 'input' : 'textarea'
      const [own] = openingTags(src, tag)
      const classes = fieldClasses(own.attrs, src) ?? []
      expect(classes, file).toEqual(expect.arrayContaining(['border', 'border-ink-400', 'placeholder:text-ink-500']))
      expect(classes, file).not.toContain('border-paper-300')
    }
  })

  it('anywhere else, a raw text input or select rests on ink-400, and a placeholder is ink-500', () => {
    const problems: string[] = []
    let read = 0
    for (const [file, src] of appSources()) {
      if (file.startsWith('components/ui/') || !file.endsWith('.tsx')) continue
      for (const tag of ['input', 'select']) {
        for (const { line, attrs } of openingTags(withoutComments(src), tag)) {
          const type = attrs.match(/\stype="([^"]+)"/)?.[1] ?? 'text'
          if (tag === 'input' && NOT_TEXT.includes(type)) continue
          read++
          const where = `${file}:${line} <${tag}${tag === 'input' ? ` type="${type}"` : ''}>`
          const classes = fieldClasses(attrs, src)
          if (!classes) {
            problems.push(`${where}: can't read its classes`)
            continue
          }
          if (!classes.includes('border-ink-400') || classes.includes('border-paper-300')) problems.push(`${where}: its edge isn't border-ink-400`)
          if (/\splaceholder=/.test(attrs) && !classes.includes('placeholder:text-ink-500')) problems.push(`${where}: its placeholder isn't ink-500`)
        }
      }
    }
    expect(problems).toEqual([])
    // The feedback email, the account delete field, the address editor, the
    // share link, the permit state and the weekly editor's time and select.
    expect(read).toBeGreaterThanOrEqual(7)
  })
})

describe('the field colours', () => {
  it('give an edge of 3:1 or more in every light surface a field can sit in', () => {
    expect(LIGHT.length).toBeGreaterThanOrEqual(8)
    for (const name of LIGHT) expect(contrast(colour('ink-400'), colour(name)), name).toBeGreaterThanOrEqual(3)
  })

  it('give a placeholder of 4.5:1 or more in every one of them', () => {
    for (const name of LIGHT) expect(contrast(colour('ink-500'), colour(name)), name).toBeGreaterThanOrEqual(4.5)
  })

  it("are what ui/Input's and ui/Textarea's comments say, and the old ones really failed", () => {
    const f = (a: string, b: string) => contrast(colour(a), colour(b)).toFixed(2)
    // The doc comments, their * margins taken out.
    const prose = (file: string) => read(file).replace(/\n\s*\*(?!\/)/g, ' ').replace(/\s+/g, ' ')
    const textarea = prose('components/ui/Textarea.tsx')
    const input = prose('components/ui/Input.tsx')
    expect(textarea).toContain(`ink-400, ${f('ink-400', 'white')}:1 on white and ${f('ink-400', 'paper-50')}:1 on a paper-50 fill`)
    expect(textarea).toContain(`ink-500, ${f('ink-500', 'white')}:1 on white and ${f('ink-500', 'paper-50')}:1 on paper-50`)
    expect(input).toContain(`ink-400, ${f('ink-400', 'white')}:1 on white`)
    expect(input).toContain(`ink-500, ${f('ink-500', 'white')}:1`)
    expect(contrast(colour('paper-300'), colour('white'))).toBeLessThan(1.4)
    expect(contrast(colour('ink-400'), colour('white'))).toBeLessThan(4.5)
  })
})
