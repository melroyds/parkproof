// Where the open language list goes (LanguageSelector): under its button,
// or over it, and how tall it may be. Pure: the component measures the
// button, the list and the screen, and applies the answer.
//
// The list is nine rows of 44 px, about 406 px with its padding and border.
// Under the button it ran below the storage notice at 320 x 568 (the notice
// is fixed over the bottom of the screen, above the list), and on Home
// without a live card, where the button sits under the hero image, it ran
// off the bottom of a 320 x 568 or 390 x 844 screen: its last rows could be
// reached only by scrolling the page first (the fourth review of the audit
// fixes). Now it opens where it fits whole; where it can't, on the side with
// more room, as tall as that room, and scrolls inside itself, so every row
// can be reached without moving the page.

/** The gap between the button and the list (mt-2 or mb-2). */
export const LIST_GAP_PX = 8
/** What the list keeps clear between itself and the screen's edge, or the notice at the bottom. */
export const LIST_MARGIN_PX = 8
/** The least room the list is given: one 44 px row and its padding. */
export const LIST_MIN_PX = 52

export interface ListRoomInput {
  /** The button's top and bottom edges, in the viewport (getBoundingClientRect). */
  triggerTop: number
  triggerBottom: number
  /** The viewport's height (window.innerHeight). */
  viewportHeight: number
  /** The list's whole height, every row showing. */
  listHeight: number
  /** What covers the bottom of the screen: the notice's room (--toast-space), 0 when none shows. */
  bottomCover: number
}

export interface ListPlacement {
  /** Under the button, or over it. */
  side: 'below' | 'above'
  /** The room on that side, in px: the list's greatest height, before the safe area. */
  room: number
  /**
   * The screen's safe-area inset the list must still clear on that side: the
   * top one over the button, the bottom one under it unless the notice's
   * room (which already ends at the bottom of the screen) is taken off.
   */
  inset: 'top' | 'bottom' | null
}

/**
 * Under the button when the whole list fits there, or when there is at
 * least as much room there as over the button; else over it. Either way no
 * taller than the room on its side, so it never runs under the notice or off
 * the screen: the rest scrolls inside the list.
 */
export function languageListPlacement(input: ListRoomInput): ListPlacement {
  const below = input.viewportHeight - input.bottomCover - input.triggerBottom - LIST_GAP_PX - LIST_MARGIN_PX
  const above = input.triggerTop - LIST_GAP_PX - LIST_MARGIN_PX
  const side = input.listHeight <= below || below >= above ? 'below' : 'above'
  const room = Math.max(LIST_MIN_PX, Math.floor(side === 'below' ? below : above))
  const inset = side === 'above' ? 'top' : input.bottomCover > 0 ? null : 'bottom'
  return { side, room, inset }
}
