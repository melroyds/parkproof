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
import { describe, expect, it } from 'vitest'
import { INDEX_CSS } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss } from './test-support/css-blocks'

const CSS = parseCss(INDEX_CSS)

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

