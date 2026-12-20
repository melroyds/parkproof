import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createScrollMemory } from './screen-scroll'

/**
 * App only. A new screen starts at the top; going back up to a screen the
 * app still remembers (one in the current back chain) puts it where it
 * was. Sheets, re-renders and changes inside a screen keep the same key and
 * depth, so this never moves the page for them, and back-nav sets
 * history.scrollRestoration to 'manual', so neither presses nor the app's
 * own go() move it either. A screen's own focus() on mount, and the one
 * that gives focus back to the page as a sheet closes (useModalFocus,
 * FeedbackModal), must pass preventScroll, or they would undo this. One
 * sheet moves the page on purpose, outside this hook: Confirm I've left on
 * a record's screen takes the record to its top (App's confirmDeparture),
 * where its status says it ended, and on a screen too short to show that
 * line there, just far enough down to show it (App's layout effect after
 * this hook).
 */
export function useScreenScroll(key: string, depth: number): void {
  const [memory] = useState(createScrollMemory)
  const at = useRef({ key, depth, y: 0 })
  // The current screen's last position, from the last scroll event: by the
  // time App's layout effect runs, React has already swapped the screens and
  // the browser may have clamped the position to the new one. A press
  // doesn't move it (manual restoration), so on a change of screen this is
  // where the driver left it.
  useEffect(() => {
    const onScroll = () => {
      at.current.y = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  // Before paint, inside the tap's commit or the press's flushSync.
  useLayoutEffect(() => {
    const from = at.current
    if (from.key === key && from.depth === depth) return
    const y = memory.move(from, { key, depth }, from.y)
    at.current = { key, depth, y }
    // 'instant', whatever CSS says about scroll-behavior.
    window.scrollTo({ top: y, left: 0, behavior: 'instant' })
  }, [key, depth, memory])
}
