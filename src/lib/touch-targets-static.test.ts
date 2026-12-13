// @vitest-environment node
//
// Text buttons reach the 44 px touch target (CLAUDE.md, Conventions). A
// button that is only text has no box of its own: it is as tall as its
// line, 20 px at text-sm. The Android emulator run of 13 Dec 2026 measured
// the scanner's "No sign here? Just log my park →", the only way into the
// no-sign flow, at 223 x 20 px, and the no-sign panel's Back and Resend
// code had the same classes. These checks read every component's class
// lists. components/text-button-touch-targets.test.tsx renders the scanner,
// and the controls fixed with it that these checks can't see.
import { describe, expect, it } from 'vitest'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)

/** Every non-test .tsx file under src/ (or src/`dir`/), as [path from src, source]. */
function tsxSources(dir = ''): [string, string][] {
  const out: [string, string][] = []
  const walk = (url: URL, rel: string) => {
    for (const e of fs.readdirSync(url, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, url), `${rel}${e.name}/`)
      else if (e.name.endsWith('.tsx') && !e.name.includes('.test.')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, url), 'utf8')])
      }
    }
  }
  walk(dir ? new URL(`${dir}/`, SRC) : SRC, dir ? `${dir}/` : '')
  return out
}

const lineOf = (src: string, index: number) => src.slice(0, index).split('\n').length

// A comment, or a string literal of any of the three kinds.
const COMMENT_OR_STRING = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g

/** `src` with its comments blanked out (same length, newlines kept) and its strings left alone. */
function withoutComments(src: string): string {
  return src.replace(COMMENT_OR_STRING, (m) => (m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m))
}

/**
 * The words of every string literal outside comments, with its line, a
 * template's ${...} parts dropped. A class list can sit in className or in a
 * constant such as HomeMenu's LINK, so every literal counts.
 */
function stringLiterals(src: string): { line: number; classes: string[] }[] {
  const out: { line: number; classes: string[] }[] = []
  for (const m of src.matchAll(COMMENT_OR_STRING)) {
    if (m[0][0] === '/') continue
    const body = m[0].slice(1, -1).replace(/\$\{[^}]*\}/g, ' ')
    out.push({ line: lineOf(src, m.index), classes: body.split(/\s+/).filter(Boolean) })
  }
  return out
}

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
    out.push({ line: lineOf(src, m.index), attrs: src.slice(m.index, i) })
  }
  return out
}

// className="..." or className={`...`} (the template may be followed by .trim()).
const CLASS_ATTR = /className=(?:"([^"]*)"|\{`([^`]*)`)/

/**
 * Whether a class list has the utility itself, with no variant: `underline`
 * is always underlined, `hover:underline` only under a pointer, which a
 * button with a box of its own may well have.
 */
const has = (classes: string[], utility: string) => classes.includes(utility)

/**
 * Whether a class list sets a min height of at least 44 px on every screen:
 * min-h-[44px] or more, or Tailwind's min-h-11 (2.75rem, 44 px) or more.
 * Its twin is in components/text-button-touch-targets.test.tsx.
 */
const reaches44 = (classes: string[]) =>
  classes.some((c) => {
    const px = c.match(/^min-h-\[(\d+(?:\.\d+)?)px\]$/)
    if (px) return Number(px[1]) >= 44
    const scale = c.match(/^min-h-(\d+(?:\.\d+)?)$/)
    return scale !== null && Number(scale[1]) * 4 >= 44
  })

describe('text buttons in the source reach the 44 px touch target', () => {
  it('every underlined, self-centred class list in src/components (a standalone text button) has a 44 px min height', () => {
    const offenders: string[] = []
    let lists = 0
    for (const [file, src] of tsxSources('components')) {
      for (const { line, classes } of stringLiterals(src)) {
        if (!has(classes, 'underline') || !has(classes, 'self-center')) continue
        lists++
        if (!reaches44(classes)) offenders.push(`${file}:${line}`)
      }
    }
    expect(offenders).toEqual([])
    // The scanner's "No sign here" and its panel's Back, Resend code and
    // HomeMenu's LINK, among others. A drop below 4 means the scan stopped
    // finding them.
    expect(lists).toBeGreaterThanOrEqual(4)
  })

  it('every underlined <button> in src (text with no box of its own) has a 44 px min height', () => {
    // Reads className="..." and className={`...`}. A class list built any
    // other way (a constant, a ternary) isn't read here. The test above
    // reads every string literal, so a self-centred constant such as
    // HomeMenu's LINK is checked there.
    const offenders: string[] = []
    let buttons = 0
    for (const [file, src] of tsxSources()) {
      for (const { line, attrs } of openingTags(withoutComments(src), 'button')) {
        const cls = attrs.match(CLASS_ATTR)
        if (!cls) continue
        const classes = (cls[1] ?? cls[2]).replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter(Boolean)
        if (!has(classes, 'underline')) continue
        buttons++
        if (!reaches44(classes)) offenders.push(`${file}:${line}`)
      }
    }
    expect(offenders).toEqual([])
    // Home's footer links, the install hints, the record screen's and the
    // logger's small links, among others. A drop below 20 means the scan
    // stopped finding them.
    expect(buttons).toBeGreaterThanOrEqual(20)
  })
})
