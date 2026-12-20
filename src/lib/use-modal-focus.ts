import { useEffect, useRef, type RefObject } from 'react'
import { useBackLayer } from './use-back-nav'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface ModalFocusOptions {
  /** Where focus starts (else the first focusable element). */
  initialFocus?: RefObject<HTMLElement | null>
  onEscape?: () => void
  /**
   * Where focus goes on close when the element that opened the dialog is no
   * longer on the page (the dialog's action removed it). Without it, or when
   * it returns null, focus would drop to <body>.
   */
  returnFocus?: () => HTMLElement | null
}

/**
 * Focus handling for a modal dialog, the FeedbackModal pattern as a hook:
 * moves focus into the dialog when it mounts (to `initialFocus`, else the
 * first focusable element), keeps Tab and Shift+Tab inside it, calls
 * `onEscape` on Escape, and gives focus back to whatever had it before the
 * dialog opened when it unmounts, or to `returnFocus()` when that element
 * has gone, without scrolling the page.
 *
 * With `onEscape`, the dialog is also a back layer (lib/back-nav.ts): the
 * system back (the Android back key and gesture, the browser's back
 * button) runs the same action as Escape, so the two always agree, and the
 * sheet closes before the screen behind it moves.
 */
export function useModalFocus(dialogRef: RefObject<HTMLElement | null>, options: ModalFocusOptions = {}): void {
  // The latest handlers, so a new callback doesn't re-run the effect (which
  // would move focus back to the start).
  const onEscape = useRef(options.onEscape)
  const returnFocus = useRef(options.returnFocus)
  useEffect(() => {
    onEscape.current = options.onEscape
    returnFocus.current = options.returnFocus
  })
  const initialFocus = options.initialFocus
  useBackLayer(Boolean(options.onEscape), () => options.onEscape?.())

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const focusables = (): HTMLElement[] =>
      dialogRef.current ? Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)) : []

    // A plain focus() on the way in: the target is inside the sheet, which
    // is fixed over the page, so it can only scroll the sheet's own box.
    const first = initialFocus?.current ?? focusables()[0] ?? null
    first?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onEscape.current?.()
        return
      }
      if (e.key !== 'Tab') return
      const els = focusables()
      if (els.length === 0) return
      const head = els[0]
      const tail = els[els.length - 1]
      const active = document.activeElement as HTMLElement | null
      const inside = !!active && !!dialogRef.current?.contains(active)
      if (e.shiftKey) {
        if (!inside || active === head || !els.includes(active as HTMLElement)) {
          e.preventDefault()
          tail.focus()
        }
      } else if (!inside || active === tail || !els.includes(active as HTMLElement)) {
        e.preventDefault()
        head.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      // preventScroll: the focus given back never moves the page
      // (lib/use-screen-scroll.ts). A plain focus() scrolls its target into
      // view: after "Confirm I've left" at the bottom of a record, focus on
      // the status near its top pulled the page up. Where the page goes after
      // a sheet's action is the screen's call (App takes a record to its top
      // after that Confirm), never the focus's.
      if (!opener || opener.isConnected) {
        opener?.focus?.({ preventScroll: true })
        return
      }
      // The opener was removed while the dialog was open.
      try {
        returnFocus.current?.()?.focus?.({ preventScroll: true })
      } catch {
        /* nowhere better to go: focus stays where the browser put it */
      }
    }
  }, [dialogRef, initialFocus])
}
