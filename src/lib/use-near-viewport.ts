import { useCallback, useState } from 'react'

/** How far beyond the screen an element counts as near: a few rows ahead of a scroll. */
export const NEAR_VIEWPORT_MARGIN = '300px 0px'

/**
 * Whether an element has come near the screen yet: false until an
 * IntersectionObserver sees it within NEAR_VIEWPORT_MARGIN of the viewport,
 * then true for good. Give the returned callback ref to the element. A
 * browser without IntersectionObserver says true at once, so nothing there
 * waits for ever.
 */
export function useNearViewport(): [boolean, (element: Element | null) => (() => void) | undefined] {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  const ref = useCallback(
    (element: Element | null) => {
      if (!element || near) return undefined
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          observer.disconnect()
          setNear(true)
        },
        { rootMargin: NEAR_VIEWPORT_MARGIN },
      )
      observer.observe(element)
      // React 19 calls this when the element goes, or the ref changes.
      return () => observer.disconnect()
    },
    [near],
  )
  return [near, ref]
}
