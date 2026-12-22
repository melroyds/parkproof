import type { MouseEvent } from 'react'

/**
 * Whether a press landed outside a sheet's card, on the backdrop around it.
 * For the sheet's onMouseDown: `if (takeBackdropPress(e)) close()`.
 *
 * It also keeps the browser from moving focus for that press. The sheet
 * closes in this handler and gives focus back to the button that opened it
 * (lib/use-modal-focus.ts). The browser moves focus once the handler is
 * done, and a backdrop can't take it, so focus went on to the page. A sheet
 * that ignores the press because it is busy keeps focus where it was.
 */
export function takeBackdropPress(e: MouseEvent): boolean {
  if (e.target !== e.currentTarget) return false
  e.preventDefault()
  return true
}
