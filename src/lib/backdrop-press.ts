import { useRef, type MouseEvent } from 'react'

/**
 * Whether a press landed outside a sheet's card, on the backdrop around it.
 * useBackdropClose calls it on every press; a sheet doesn't call it itself.
 *
 * It also keeps the browser from moving focus for that press. The sheet
 * closes on the click that follows and gives focus back to the button that
 * opened it (lib/use-modal-focus.ts). The browser moves focus once a
 * mousedown is handled, and a backdrop can't take it, so without this,
 * focus would go to the page. A sheet that ignores the press (busy, or
 * holding what the driver would lose) keeps focus where it was.
 */
export function takeBackdropPress(e: MouseEvent): boolean {
  if (e.target !== e.currentTarget) return false
  e.preventDefault()
  return true
}

export interface BackdropCloseOptions {
  /**
   * True while a tap outside must leave the sheet open: it is busy, or it
   * holds photos or typed text that closing would throw away. Read at the
   * click. Cancel, Escape and system back still close it.
   */
  blocked?: () => boolean
}

/** Spread on the sheet's backdrop, the element with role="dialog" around its card. */
export interface BackdropCloseHandlers {
  onMouseDown: (e: MouseEvent) => void
  onMouseUp: (e: MouseEvent) => void
  onClick: (e: MouseEvent) => void
}

/**
 * A tap outside a sheet's card closes it (audit A11Y-08), but only a
 * completed click: pressed and released on the backdrop. A press that
 * ends on the card, or one that starts on the card and ends outside it,
 * closes nothing (WCAG 2.5.2: a press alone never acts, and sliding off
 * cancels). It used to close on the press itself, so one stray touch on
 * the dimmed area threw away the condition photos just taken.
 *
 * Both checks are needed. A browser sends the click to the nearest element
 * that holds both the press and the release, which is the backdrop when
 * either one was on it, so the click alone can't tell. A touch tap comes
 * as a press, a release and a click in one go, so touch works the same.
 *
 * Use: `const backdrop = useBackdropClose(cancel, { blocked: () => busy })`,
 * then `<div role="dialog" {...backdrop} ...>`. Every dialog that closes on
 * a tap outside goes through here (backdrop-press.test.ts checks).
 */
export function useBackdropClose(onClose: () => void, options: BackdropCloseOptions = {}): BackdropCloseHandlers {
  // Set by a press on the backdrop, cleared by a release anywhere else and
  // by every click. Only events touch it, never a render.
  const pressedOnBackdrop = useRef(false)
  const { blocked } = options
  return {
    onMouseDown: (e) => {
      pressedOnBackdrop.current = takeBackdropPress(e)
    },
    onMouseUp: (e) => {
      if (e.target !== e.currentTarget) pressedOnBackdrop.current = false
    },
    onClick: (e) => {
      const completed = pressedOnBackdrop.current && e.target === e.currentTarget
      pressedOnBackdrop.current = false
      if (completed && !blocked?.()) onClose()
    },
  }
}
