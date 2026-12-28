// @vitest-environment node
//
// How text breaks into lines and how each script is set (design audit,
// December 2026). Read from index.css. e2e/specs/layout.android.spec.ts
// checks the same in a real browser.
//
// RESP-06: Korean broke inside its words, the answer included ("여기 주차
// 가 / 능합니다"), and a Chinese title left one character and a full stop
// alone ("就这么简 / 单。"). Korean now breaks at its spaces, headings break
// into lines of even length and paragraphs keep a lone word off their last
// line, under the components' own utilities (the answer card's headline
// keeps its own wrapping, PR #18).
//
// RESP-08: at 200% text, words too long for a line ran off the screen. On a
// narrow screen a heading or a button breaks such a word, with a hyphen
// where the language has them. Not at a phone's own width and text size,
// where breaking words that ran a little long read worse, a button's words
// could be squeezed apart, and hyphens split words that fit on the next line.
//
// INT-12: spaced, capitalised labels pulled Hindi and Punjabi letters apart,
// small Indic text was hard to read, and the welcome title's tight lines let
// Hindi vowel marks touch the line below.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss, squash } from './test-support/css-blocks'
import { SUPPORTED_LANGUAGES } from './i18n'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const CSS = parseCss(INDEX_CSS)
const NARROW = '@media (max-width: 18.75em)'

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

/** Every declaration of `property` in the stylesheet, with the at-rules around it. */
const declarationsOf = (property: string) =>
  allBlocks(CSS)
    .filter(({ block }) => block.decls.has(property))
    .map(({ block, around }) => ({ where: [...around, block.prelude].join(' > '), value: block.decls.get(property)! }))

/** Whether a language code is matched by CSS :lang(range): the same code, or one that starts with it and a hyphen. */
const langMatches = (range: string, code: string) => code === range || code.startsWith(`${range}-`)

/** The ranges inside the :lang() parts of a selector. */
const langRanges = (selector: string) => [...selector.matchAll(/:lang\(([^)]+)\)/g)].map((m) => m[1])

describe('line breaking (audit RESP-06)', () => {
  it('Korean breaks lines at its spaces, set on <html> so a component\'s own word breaking still wins', () => {
    const korean = blockAt(CSS, 'html:lang(ko)')
    expect(korean, 'an html:lang(ko) rule at the top level').toBeDefined()
    expect(korean!.decls.get('word-break')).toBe('keep-all')
    // A word too long for any line still breaks rather than running off the screen.
    expect(korean!.decls.get('overflow-wrap')).toBe('anywhere')
    // Set on every element instead, it would override a fingerprint's break-all, which the
    // fingerprint's children inherit from it.
    expect(declarationsOf('word-break').map((d) => d.where)).toEqual(['html:lang(ko)'])
  })

  it('headings break into even lines and paragraphs keep a lone word off their last line, in @layer base', () => {
    expect(blockAt(CSS, '@layer base', 'h1, h2, h3')?.decls.get('text-wrap')).toBe('balance')
    expect(blockAt(CSS, '@layer base', ':where(p, li, dd, dt, figcaption, blockquote)')?.decls.get('text-wrap')).toBe('pretty')
    // In the base layer and nowhere else, so a utility on the element itself wins: the answer
    // card's headline (an h2) keeps text-wrap: pretty, which keeps the zone's number off its
    // last line on its own (PR #18).
    expect(declarationsOf('text-wrap').map((d) => d.where)).toEqual([
      '@layer base > h1, h2, h3',
      '@layer base > :where(p, li, dd, dt, figcaption, blockquote)',
    ])
  })
})

describe('long words on a narrow screen (audit RESP-08)', () => {
  it('break inside a heading or a button, with a hyphen where the language has them', () => {
    const rule = blockAt(CSS, NARROW, '@layer base', "h1, h2, h3, h4, button, [role='button']")
    expect(rule, `the rule in ${NARROW} > @layer base`).toBeDefined()
    expect(rule!.decls.get('overflow-wrap')).toBe('anywhere')
    expect(rule!.decls.get('hyphens')).toBe('auto')
  })

  it('only on a narrow screen: 200% zoom on a phone, or a larger text size, never a phone as it comes', () => {
    // 18.75em at the browser's usual 16 px is 300 px. A 390 px phone at 200% is 195 px wide and a
    // 412 px one at 150% is 275 px: both narrower. The narrowest phone in use, 320 px, isn't.
    const px = Number(NARROW.match(/max-width: ([\d.]+)em/)![1]) * 16
    expect(px).toBe(300)
    for (const zoomed of [390 / 2, 412 / 1.5, 320 / 1.25]) expect(zoomed).toBeLessThan(px)
    expect(320).toBeGreaterThan(px)
    // Every word breaking and every automatic hyphen is in that query, but Korean's (above). At a
    // phone's own width a word that ran a little long kept to one line, which read better than
    // breaking it ("Parcheggiar / e"), and a hyphen split words that fit on the next line.
    expect(declarationsOf('hyphens').map((d) => d.where)).toEqual([`${NARROW} > @layer base > h1, h2, h3, h4, button, [role='button']`])
    expect(declarationsOf('overflow-wrap').map((d) => d.where)).toEqual([
      `${NARROW} > @layer base > h1, h2, h3, h4, button, [role='button']`,
      'html:lang(ko)',
    ])
  })
})

describe('scripts with no capital letters (audit INT-12)', () => {
  const noSpacing = allBlocks(CSS).find(({ block, around }) => around.length === 0 && /^:is\(:lang\(hi\), :lang\(pa\), :lang\(ko\), :lang\(zh\)\):is\(/.test(block.prelude))

  it('drops the letter-spacing and the capitals in Hindi, Punjabi, Korean and Chinese, wherever they are set', () => {
    expect(noSpacing, 'the rule for the four languages, at the top level (unlayered, so it beats the utilities)').toBeDefined()
    const { block } = noSpacing!
    expect(block.decls.get('letter-spacing')).toBe('normal')
    expect(block.decls.get('text-transform')).toBe('none')
    // The label idiom (uppercase, tracking-widest) and the headings' own tightening (h1 to h4 and
    // .font-display, -0.02em in index.css).
    const targets = block.prelude.slice(block.prelude.indexOf('):is(') + 5, -1).split(',').map((s) => s.trim())
    expect(targets).toEqual(['h1', 'h2', 'h3', 'h4', '.font-display', '.uppercase', "[class*='tracking-']"])
    // Each of the four app languages is matched, zh-CN by :lang(zh).
    const ranges = langRanges(block.prelude)
    for (const code of ['hi', 'pa', 'ko', 'zh-CN']) {
      expect(SUPPORTED_LANGUAGES.some((l) => l.code === code), `${code} is an app language`).toBe(true)
      expect(ranges.some((r) => langMatches(r, code)), `${code} is matched`).toBe(true)
    }
    for (const code of ['en', 'vi', 'id', 'it', 'el']) expect(ranges.some((r) => langMatches(r, code)), `${code} keeps its spacing`).toBe(false)
  })

  it('drops the capitals in Greek, and the spacing that was there for them', () => {
    const greek = blockAt(CSS, '.uppercase:lang(el)')
    expect(greek).toBeDefined()
    expect(greek!.decls.get('text-transform')).toBe('none')
    expect(greek!.decls.get('letter-spacing')).toBe('normal')
  })

  it('every capitalised or spaced class list in the app is one those rules reach', () => {
    // The rules read the class names themselves, so a variant (md:uppercase) would slip past them.
    const variants: string[] = []
    let lists = 0
    for (const [file, src] of componentSources()) {
      for (const m of src.matchAll(/[\w:[\]&()-]*(?:\buppercase\b|tracking-[\w[\].-]+)/g)) {
        lists++
        if (m[0].includes(':')) variants.push(`${file}: ${m[0]}`)
      }
    }
    expect(lists, 'the scan found the labels').toBeGreaterThan(40)
    expect(variants).toEqual([])
  })

  it('makes small Hindi and Punjabi text at least 14 px, with lines at least 1.6 tall', () => {
    const rule = blockAt(CSS, ':is(:lang(hi), :lang(pa)):is(.text-xs, .text-2xs)')
    expect(rule, 'the rule at the top level').toBeDefined()
    expect(rule!.decls.get('font-size')).toBe('0.875rem')
    // A taller line from the component (leading-relaxed) stays: max() of the two.
    expect(rule!.decls.get('line-height')).toBe('max(1.6, var(--tw-leading, 1.6))')
    // Both sizes are under 14 px, so the rule raises each of them.
    const theme = fs.readFileSync(new URL('../node_modules/tailwindcss/theme.css', SRC), 'utf8')
    const rem = (source: string, name: string) => Number(source.match(new RegExp(`--text-${name}:\\s*([\\d.]+)rem`))![1])
    expect(rem(INDEX_CSS, '2xs')).toBeLessThan(0.875)
    expect(rem(theme, 'xs')).toBeLessThan(0.875)
  })

  it('keeps display text at least 1.1 tall in every language, and a taller line a component sets', () => {
    const rule = blockAt(CSS, ":where(h1, h2, h3, h4, .font-display)[class*='leading-']")
    expect(rule, 'the rule at the top level').toBeDefined()
    expect(rule!.decls.get('line-height')).toBe('max(1.1, var(--tw-leading, 1.1))')
    // max() needs --tw-leading to be a number. Every leading-* utility sets it: a keyword's
    // (var(--leading-tight)) is a number, and so is a plain arbitrary one. A length (leading-6,
    // leading-[20px]) would make the rule fall back to the parent's line height.
    const leadings = new Set<string>()
    for (const [, src] of componentSources()) for (const m of src.matchAll(/(?<![\w-])(?:[\w[\]&:()-]*:)?leading-([\w[\].]+)/g)) leadings.add(m[1])
    expect(leadings.size, 'the scan found them').toBeGreaterThan(4)
    const lengths = [...leadings].filter((l) => !/^(?:none|tight|snug|normal|relaxed|loose|\[\d*\.?\d+\])$/.test(l))
    expect(lengths).toEqual([])
    // The answer card's headline keeps PR #18's taller lines in Hindi, Punjabi and Vietnamese, each
    // above the floor, and the welcome title's 0.95 is raised.
    const headline = fs.readFileSync(new URL('components/ParkingResult.tsx', SRC), 'utf8')
    const own = Object.fromEntries([...headline.matchAll(/\[&:lang\((\w+)\)\]:leading-\[([\d.]+)\]/g)].map((m) => [m[1], Number(m[2])]))
    expect(own).toEqual({ hi: 1.4, pa: 1.3, vi: 1.2 })
    for (const value of Object.values(own)) expect(value).toBeGreaterThan(1.1)
    const welcome = fs.readFileSync(new URL('components/LandingFeatures.tsx', SRC), 'utf8')
    expect(Number(welcome.match(/<h1 className="[^"]*leading-\[([\d.]+)\]/)![1])).toBeLessThan(1.1)
  })

  it('come after the rule that tightens the headings, and set their values unlayered, so they win', () => {
    const top = CSS.map((b) => b.prelude)
    const headings = top.indexOf('h1, h2, h3, h4, .font-display')
    expect(headings).toBeGreaterThan(-1)
    for (const prelude of [noSpacing!.block.prelude, '.uppercase:lang(el)', ':is(:lang(hi), :lang(pa)):is(.text-xs, .text-2xs)']) {
      expect(top.indexOf(squash(prelude)), prelude).toBeGreaterThan(headings)
    }
  })
})
