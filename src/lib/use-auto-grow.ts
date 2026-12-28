import { useCallback, useLayoutEffect, useRef, type RefCallback } from 'react'

/**
 * A text box as tall as its text, so it never scrolls inside a page that
 * scrolls (design audit F43: the appeal letter was a fixed 16 rows with its
 * own scroll bar, a scroll inside a scroll on a phone). Pass the box's text
 * and give the box the ref this returns. The box is fitted to its text when
 * it comes on the page, after every change of `value`, when its width
 * changes (a phone turned, a wider window) and once the web fonts have
 * loaded, since each can move where its lines break. Its `rows` stay the
 * shortest it gets.
 *
 * The box should hide its overflow and take no resize handle: it is never
 * shorter than its text, and dragging it would undo the fit.
 */
export function useAutoGrow(value: string): RefCallback<HTMLTextAreaElement> {
  const boxRef = useRef<HTMLTextAreaElement | null>(null)
  useLayoutEffect(() => {
    if (boxRef.current) fitToText(boxRef.current)
  }, [value])
  return useCallback((box: HTMLTextAreaElement | null) => {
    boxRef.current = box
    if (!box) return
    fitToText(box)
    let gone = false
    let width = box.clientWidth
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (box.clientWidth === width) return
            width = box.clientWidth
            fitToText(box)
          })
    observer?.observe(box)
    void document.fonts?.ready.then(() => {
      if (!gone) fitToText(box)
    })
    return () => {
      gone = true
      observer?.disconnect()
      if (boxRef.current === box) boxRef.current = null
    }
  }, [])
}

/**
 * Sets the box's height to its text's. The box shrinks to its rows first,
 * so a shorter text gives a shorter box. The page doesn't move meanwhile: a
 * box that shrinks for a moment would shorten the page under a driver who
 * has scrolled to its end, so the scroll is put back where it was.
 */
export function fitToText(box: HTMLTextAreaElement): void {
  const scrollY = window.scrollY
  box.style.height = 'auto'
  // scrollHeight is the text and the padding, and the box is border-box
  // (Tailwind's base styles), so its height takes the border too.
  const border = box.offsetHeight - box.clientHeight
  box.style.height = `${box.scrollHeight + Math.max(0, border)}px`
  if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY, left: window.scrollX, behavior: 'instant' })
}
