// @vitest-environment node
//
// The sign reader's own words, made ready for the screen (design audit F4
// and F23): the scopes it writes in English from a fixed list become an
// arrow and translated words, whatever case or spacing they came in, and
// anything off the list is left for the screen to show as written. The
// accessible parking symbol, however the reader wrote it, becomes a piece
// the screen draws as an icon, and other square brackets go. An em-dash
// used as a pause becomes a comma (F24), and one inside a range an en-dash.
import { describe, expect, it } from 'vitest'
import { isWholeSign, plainDashes, scopeLabel, signTextParts } from './model-text'

/** U+2014 and U+2013, built here so the strings read plainly. */
const EM = String.fromCharCode(0x2014)
const EN = String.fromCharCode(0x2013)

const SYMBOL = { kind: 'accessibleSymbol' } as const
const text = (t: string) => ({ kind: 'text', text: t }) as const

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

describe('signTextParts', () => {
  it('splits out the symbol as the prompt writes it, keeping the words around it', () => {
    expect(signTextParts('[accessible parking symbol] ONLY')).toEqual([SYMBOL, text(' ONLY')])
    expect(signTextParts('[accessible parking symbol] ONLY AT ALL TIMES')).toEqual([SYMBOL, text(' ONLY AT ALL TIMES')])
    expect(signTextParts('ALL OTHER TIMES [accessible parking symbol] ONLY')).toEqual([
      text('ALL OTHER TIMES '),
      SYMBOL,
      text(' ONLY'),
    ])
  })

  it('reads the close variants older readings and a straying model write, in any case', () => {
    for (const variant of [
      '[Accessible Parking Symbol]',
      '[accessible symbol]',
      '[accessibility symbol]',
      '[disabled symbol]',
      '[disabled parking sign]',
      '[disability parking symbol]',
      '[wheelchair symbol]',
      '[Wheelchair icon]',
      '[accessible parking pictogram]',
      '[ accessible parking logo ]',
      '[wheelchair access symbol]',
      '\u267F',
      '[\u267F]',
      '\u267F\uFE0F',
    ]) {
      expect(signTextParts(`${variant} 4P`), variant).toEqual([SYMBOL, text(' 4P')])
    }
  })

  it('takes the brackets off other bracketed words and keeps the words', () => {
    expect(signTextParts('[tow truck symbol] TOW AWAY AREA')).toEqual([text('tow truck symbol TOW AWAY AREA')])
    expect(signTextParts('Bay [12]')).toEqual([text('Bay 12')])
    expect(signTextParts('[accessible parking symbol] [arrow] 2P')).toEqual([SYMBOL, text(' arrow 2P')])
  })

  it('leaves plain words alone, and gives nothing for nothing', () => {
    expect(signTextParts('PERMIT ZONE AREA 25 AT ALL TIMES')).toEqual([text('PERMIT ZONE AREA 25 AT ALL TIMES')])
    expect(signTextParts('Mon\u2013Fri 8am\u20136pm')).toEqual([text('Mon\u2013Fri 8am\u20136pm')])
    expect(signTextParts('')).toEqual([])
    expect(signTextParts('[accessible parking symbol]')).toEqual([SYMBOL])
  })

  it('treats other bracketed words as words, and leaves an unmatched bracket as written', () => {
    expect(signTextParts('[accessible parking]')).toEqual([text('accessible parking')])
    expect(signTextParts('2P [8am')).toEqual([text('2P [8am')])
  })
})

describe('plainDashes', () => {
  it('turns an em-dash used as a pause into a comma, as the recorded readings need', () => {
    // e2e/recordings: a heads-up, and the notes of a covered sign and of a photo with no sign.
    expect(plainDashes(`Permit Zone ends ${EM} anyone can park freely`)).toBe('Permit Zone ends, anyone can park freely')
    expect(plainDashes(`Left portion of middle text obscured by object in foreground ${EM} likely reads 'AT ALL TIMES' but first two letters cut off`)).toBe(
      "Left portion of middle text obscured by object in foreground, likely reads 'AT ALL TIMES' but first two letters cut off",
    )
    expect(plainDashes(`No parking sign visible ${EM} image shows a wooden fence, grass, trees and footpath`)).toBe(
      'No parking sign visible, image shows a wooden fence, grass, trees and footpath',
    )
  })

  it('with a space on one side only, or several spaces, it is still a pause', () => {
    expect(plainDashes(`Plate faded${EM} time unreadable`)).toBe('Plate faded, time unreadable')
    expect(plainDashes(`Plate faded ${EM}time unreadable`)).toBe('Plate faded, time unreadable')
    expect(plainDashes(`Plate faded   ${EM}   time unreadable`)).toBe('Plate faded, time unreadable')
  })

  it('keeps a range a range: an em-dash between letters or digits with no space becomes an en-dash', () => {
    expect(plainDashes(`2P Mon${EM}Fri 8am${EM}6pm`)).toBe(`2P Mon${EN}Fri 8am${EN}6pm`)
    expect(plainDashes(`7${EM}9`)).toBe(`7${EN}9`)
    expect(plainDashes(`\u0394\u03B5\u03C5\u03C4\u03AD\u03C1\u03B1${EM}\u03A0\u03B1\u03C1\u03B1\u03C3\u03BA\u03B5\u03C5\u03AE`)).toBe(
      `\u0394\u03B5\u03C5\u03C4\u03AD\u03C1\u03B1${EN}\u03A0\u03B1\u03C1\u03B1\u03C3\u03BA\u03B5\u03C5\u03AE`,
    )
  })

  it('leaves every en-dash as it is, spaced or not: in Greek or Italian a spaced one writes a range too', () => {
    expect(plainDashes(`Mon${EN}Fri 8am${EN}6pm`)).toBe(`Mon${EN}Fri 8am${EN}6pm`)
    expect(plainDashes(`\u0394\u03B5\u03C5\u03C4\u03AD\u03C1\u03B1 ${EN} \u03A0\u03B1\u03C1\u03B1\u03C3\u03BA\u03B5\u03C5\u03AE`)).toBe(
      `\u0394\u03B5\u03C5\u03C4\u03AD\u03C1\u03B1 ${EN} \u03A0\u03B1\u03C1\u03B1\u03C3\u03BA\u03B5\u03C5\u03AE`,
    )
  })

  it('drops one at either end, or next to other punctuation, instead of doubling it', () => {
    expect(plainDashes(`${EM} plate faded`)).toBe('plate faded')
    expect(plainDashes(`Plate faded ${EM}`)).toBe('Plate faded')
    expect(plainDashes(`Plate faded, ${EM} time unreadable`)).toBe('Plate faded, time unreadable')
    expect(plainDashes(`Plate faded ${EM}.`)).toBe('Plate faded.')
  })

  it('writes the pause the way each language does: a comma and a space, a full-width comma after Chinese', () => {
    // Hindi, Korean, Greek and Vietnamese: a comma and a space.
    expect(plainDashes(`\u0928\u0940\u091A\u0947 \u0915\u0940 \u092A\u094D\u0932\u0947\u091F \u092B\u0940\u0915\u0940 \u0939\u0948 ${EM} \u0938\u092E\u092F \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u093E`)).toBe(
      '\u0928\u0940\u091A\u0947 \u0915\u0940 \u092A\u094D\u0932\u0947\u091F \u092B\u0940\u0915\u0940 \u0939\u0948, \u0938\u092E\u092F \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u093E',
    )
    expect(plainDashes(`\uC544\uB798 \uD310\uC774 \uBC14\uB7A8 ${EM} \uC2DC\uAC04\uC774 \uC548 \uBCF4\uC784`)).toBe(
      '\uC544\uB798 \uD310\uC774 \uBC14\uB7A8, \uC2DC\uAC04\uC774 \uC548 \uBCF4\uC784',
    )
    // Chinese writes its dash as two em-dashes, and takes a full-width comma.
    expect(plainDashes(`\u5E95\u90E8\u6807\u724C\u892A\u8272${EM}${EM}\u65E0\u6CD5\u8BFB\u53D6\u65F6\u95F4`)).toBe('\u5E95\u90E8\u6807\u724C\u892A\u8272\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u65F6\u95F4')
    expect(plainDashes(`\u892A\u8272${EM}\u65E0\u6CD5`)).toBe('\u892A\u8272\uFF0C\u65E0\u6CD5')
    expect(plainDashes(`\u892A\u8272\uFF0C${EM}\u65E0\u6CD5`)).toBe('\u892A\u8272\uFF0C\u65E0\u6CD5')
  })

  it('changes nothing in a sentence with no em-dash', () => {
    for (const s of ['Which side of the sign are you parked on?', 'Left side', 'Clearway starts, move the car by then', '']) {
      expect(plainDashes(s)).toBe(s)
    }
    expect(plainDashes(`a ${EM} b ${EM} c`)).toBe('a, b, c')
    expect(plainDashes(plainDashes(`a ${EM} b`))).toBe('a, b')
  })
})
