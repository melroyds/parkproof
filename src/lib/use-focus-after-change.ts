import { useEffect, useRef } from 'react'

/**
 * Focus follows what a tap puts on the page. A control that leaves takes
 * focus with it: the browser drops it to <body>, where a screen reader has
 * nothing to say and the next Tab starts from the top. So when `shown`
 * changes, focus goes to what `target` returns. `target` is given the value
 * before the change, and returning nothing leaves focus where it is. The
 * first value moves nothing.
 *
 * Focus that is still on something stays there: what the driver waited for
 * (a photo being read, an address looked up) can arrive after they moved on.
 * preventScroll: lib/use-screen-scroll.ts decides where the page is.
 */
export function useFocusAfterChange<T>(shown: T, target: (before: T) => HTMLElement | null | undefined): void {
  const last = useRef(shown)
  const latestTarget = useRef(target)
  useEffect(() => {
    latestTarget.current = target
  })
  useEffect(() => {
    const before = last.current
    if (Object.is(before, shown)) return
    last.current = shown
    const active = document.activeElement
    if (active && active !== document.body) return
    latestTarget.current(before)?.focus({ preventScroll: true })
  }, [shown])
}

/**
 * The same for a whole screen: App, and the screens that turn into another
 * one themselves (sign-in, the notice, the appeal letter). The new screen's
 * title takes focus, so a screen reader says where the driver is now. A
 * screen that focuses something of its own as it opens wins, because its
 * effect runs before App's.
 */
export function useScreenTitleFocus(screen: string): void {
  useFocusAfterChange(screen, screenTitle)
}

/** The first title on the page that isn't an open sheet's. */
function screenTitle(): HTMLElement | null {
  const titles = [...document.querySelectorAll<HTMLElement>('main h1, main h2')]
  const title = titles.find((heading) => !heading.closest('[role="dialog"]'))
  if (!title) return null
  // No browser focuses a title without a tabindex, and -1 keeps it out of the Tab order.
  if (!title.hasAttribute('tabindex')) title.tabIndex = -1
  return title
}
