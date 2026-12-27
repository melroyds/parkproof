// @vitest-environment node
//
// The sign reader's own words, made ready for the screen (design audit F4):
// the scopes it writes in English from a fixed list become an arrow and
// translated words, whatever case or spacing they came in, and anything off
// the list is left for the screen to show as written.
import { describe, expect, it } from 'vitest'
import { isWholeSign, scopeLabel } from './model-text'

describe('scopeLabel', () => {
  it.each([
    ['\u2190 Left arrow', '\u2190', 'result.scope.left'],
    ['\u2192 Right arrow', '\u2192', 'result.scope.right'],
    ['\u2191 Up arrow', '\u2191', 'result.scope.up'],
    ['\u2193 Down arrow', '\u2193', 'result.scope.down'],
    ['\u2194 Both directions', '\u2194', 'result.scope.both'],
  ] as const)('reads the list\'s "%s" as its arrow and words', (scope, arrow, key) => {
    expect(scopeLabel(scope)).toEqual({ arrow, key })
  })

  it('reads the words without the arrow, in any case and spacing, and draws the list\'s own arrow', () => {
    expect(scopeLabel('Left arrow')).toEqual({ arrow: '\u2190', key: 'result.scope.left' })
    expect(scopeLabel('  RIGHT   ARROW ')).toEqual({ arrow: '\u2192', key: 'result.scope.right' })
    expect(scopeLabel('both directions')).toEqual({ arrow: '\u2194', key: 'result.scope.both' })
    // Another arrow glyph, or an emoji arrow with its variation selector.
    expect(scopeLabel('\u27A1\uFE0F Right arrow')).toEqual({ arrow: '\u2192', key: 'result.scope.right' })
    expect(scopeLabel('\u2192 Left arrow')).toEqual({ arrow: '\u2190', key: 'result.scope.left' })
  })

  it('reads "Whole sign" in any case, with no arrow', () => {
    for (const scope of ['Whole sign', 'whole sign', 'WHOLE SIGN', ' Whole  sign ']) {
      expect(scopeLabel(scope), scope).toEqual({ arrow: null, key: 'result.scope.wholeSign' })
      expect(isWholeSign(scope), scope).toBe(true)
    }
    expect(isWholeSign('\u2194 Both directions')).toBe(false)
  })

  it('reads a bay with the number as printed', () => {
    expect(scopeLabel('Bay 12')).toEqual({ arrow: null, key: 'result.scope.bay', vars: { number: '12' } })
    expect(scopeLabel('bay 12A')).toEqual({ arrow: null, key: 'result.scope.bay', vars: { number: '12A' } })
    expect(scopeLabel('Bay [7]')).toEqual({ arrow: null, key: 'result.scope.bay', vars: { number: '7' } })
    expect(scopeLabel('BAY 3-4')).toEqual({ arrow: null, key: 'result.scope.bay', vars: { number: '3-4' } })
  })

  it('leaves anything off the list to be shown as written', () => {
    for (const scope of ['Sign', 'Left side', 'Bay', 'Top plate', '\u0926\u093E\u092F\u093E\u0901 \u0924\u0940\u0930', '', 'Left arrow plate']) {
      expect(scopeLabel(scope), scope).toBeNull()
    }
  })
})
