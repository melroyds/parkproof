// @vitest-environment node
//
// How text breaks into lines (design audit, December 2026). Read from
// index.css. e2e/specs/layout.android.spec.ts checks the same in a real
// browser.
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
import { describe, expect, it } from 'vitest'
import { INDEX_CSS } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss } from './test-support/css-blocks'

const CSS = parseCss(INDEX_CSS)
const NARROW = '@media (max-width: 18.75em)'

/** Every declaration of `property` in the stylesheet, with the at-rules around it. */
const declarationsOf = (property: string) =>
  allBlocks(CSS)
    .filter(({ block }) => block.decls.has(property))
    .map(({ block, around }) => ({ where: [...around, block.prelude].join(' > '), value: block.decls.get(property)! }))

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
