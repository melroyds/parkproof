// @vitest-environment node
//
// What the page does around its own design (design audit, December 2026).
// Read from index.css. e2e/specs/layout.android.spec.ts checks the same in
// a real browser.
//
// RESP-10: a pull down at the top of a screen reloaded ParkProof in Chrome,
// in the installed app and in a tab, losing the photo, the answer or the
// save form.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS } from './test-support/css-colors'
import { allBlocks, blockAt, parseCss } from './test-support/css-blocks'

const CSS = parseCss(INDEX_CSS)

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
