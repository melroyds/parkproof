// @vitest-environment node
//
// Where the open language list goes (the fourth review of the audit fixes):
// at 320 x 568 its last rows sat under the storage notice, and on Home under
// the hero image they ran off the screen, reachable only by scrolling the
// page first. It opens where all nine rows fit; where they can't, on the
// side with more room, no taller than that room, and scrolls inside itself.
import { describe, expect, it } from 'vitest'
import { LIST_GAP_PX, LIST_MARGIN_PX, LIST_MIN_PX, languageListPlacement } from './language-list-placement'

/** Nine 44 px rows, 4 px of padding top and bottom, a 1 px border. */
const LIST = 406
const CLEAR = LIST_GAP_PX + LIST_MARGIN_PX

describe('languageListPlacement', () => {
  it('opens under the button when every row fits there, clear of the bottom safe area', () => {
    // The welcome screen at 390 x 844: the button at the top.
    expect(languageListPlacement({ triggerTop: 24, triggerBottom: 68, viewportHeight: 844, listHeight: LIST, bottomCover: 0 })).toEqual({
      side: 'below',
      room: 844 - 68 - CLEAR,
      inset: 'bottom',
    })
  })

  it('keeps clear of the notice: no taller than the room above it, and the notice already ends at the bottom', () => {
    // The welcome screen at 320 x 568, with a 176 px storage notice.
    expect(languageListPlacement({ triggerTop: 24, triggerBottom: 68, viewportHeight: 568, listHeight: LIST, bottomCover: 176 })).toEqual({
      side: 'below',
      room: 568 - 176 - 68 - CLEAR,
      inset: null,
    })
  })

  it('opens over the button when the rows fit there and not under it', () => {
    // Home without a live card at 1280 x 800: the button under the hero image.
    expect(languageListPlacement({ triggerTop: 431, triggerBottom: 475, viewportHeight: 800, listHeight: LIST, bottomCover: 0 })).toEqual({
      side: 'above',
      room: 431 - CLEAR,
      inset: 'top',
    })
  })

  it("fits on neither side: the side with more room, as tall as that room, and the rest scrolls", () => {
    // Home without a live card at 320 x 568.
    expect(languageListPlacement({ triggerTop: 360, triggerBottom: 404, viewportHeight: 568, listHeight: LIST, bottomCover: 0 })).toEqual({
      side: 'above',
      room: 360 - CLEAR,
      inset: 'top',
    })
    // Home with a live card at 320 x 568 and a notice: more room under the button than over it.
    expect(languageListPlacement({ triggerTop: 76, triggerBottom: 120, viewportHeight: 568, listHeight: LIST, bottomCover: 176 })).toEqual({
      side: 'below',
      room: 568 - 176 - 120 - CLEAR,
      inset: null,
    })
  })

  it('never less than a row', () => {
    expect(languageListPlacement({ triggerTop: 20, triggerBottom: 64, viewportHeight: 120, listHeight: LIST, bottomCover: 60 }).room).toBe(LIST_MIN_PX)
  })
})
