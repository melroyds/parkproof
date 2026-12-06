import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  canOpenLayerNow,
  installBackNav,
  noteBackStepSettled,
  registerLayer,
  registerScreenBack,
  setScreen,
} from './back-nav'
import { isTypingTarget } from './typing-target'

/*
 * React glue for system back (back-nav.ts). Every hook keeps its latest
 * handler in a ref, so a re-render with a new arrow function never
 * re-registers (which would lift a screen's handler above a sheet opened
 * later). Layout effects, not passive ones: they run inside the commit, so
 * by the time any later task (a popstate) runs, the refs, the depth and
 * the layers match what is on screen, whatever the update's priority.
 */

/**
 * App only: installs the levels and reports the screen's back depth, its
 * default step and which screen it is (`screen`, App's screenKeyFor), again
 * whenever the depth or the screen changes.
 */
export function useBackNavigation(depth: number, step: () => void, screen: string): void {
  const latest = useRef(step)
  useLayoutEffect(() => {
    latest.current = step
  })
  useLayoutEffect(() => installBackNav({ flush: (fn) => flushSync(fn) }), [])
  useLayoutEffect(() => {
    setScreen(depth, () => latest.current(), screen)
  }, [depth, screen])
}

/**
 * Tells back-nav when a step that was refusing presses (`busy`: a send or
 * a delete running) takes them again, so a run of standing presses ends
 * when the request answers (noteBackStepSettled), never on input.
 */
function useBusySettles(busy: boolean): void {
  const was = useRef(busy)
  useLayoutEffect(() => {
    if (was.current && !busy) noteBackStepSettled()
    was.current = busy
  }, [busy])
}

/**
 * A sheet, modal or inner panel that back closes first, while `active`.
 * Each one adds a back step (a history entry, pushed by the tap that
 * opened it) and `onBack` is what a press runs: its Escape or close action.
 * `busy`: the layer refuses presses for now (FeedbackModal while sending).
 */
export function useBackLayer(active: boolean, onBack: () => void, busy = false): void {
  const latest = useRef(onBack)
  useLayoutEffect(() => {
    latest.current = onBack
  })
  useLayoutEffect(() => (active ? registerLayer(() => latest.current()) : undefined), [active])
  useBusySettles(busy)
}

/** BackButton only: system back does what a tap on it does, and nothing while it is disabled. */
export function useScreenBack(onBack: () => void, disabled: boolean): void {
  const latest = useRef({ onBack, disabled })
  useLayoutEffect(() => {
    latest.current = { onBack, disabled }
  })
  useLayoutEffect(
    () =>
      registerScreenBack(() => {
        if (!latest.current.disabled) latest.current.onBack()
      }),
    [],
  )
  useBusySettles(disabled)
}

/**
 * For a sheet that opens by itself, with no tap of the driver's (the
 * backup prompt): true once it may show. Asked when it is rendered and
 * when it becomes due, and true only when back can give it its own step
 * right then (canOpenLayerNow) and the driver isn't typing in a field.
 * Otherwise it waits until it is rendered again: App renders it afresh on
 * each calm screen and when a sheet over it closes, so it opens at the end
 * of a task the driver finished with a tap (Done, an on-screen Back, a
 * sheet closed), never on a tap that stays on the screen and starts
 * something else.
 */
export function useOpenWhenBackCanClose(due: boolean): boolean {
  const [granted, setGranted] = useState(false)
  // A new opening asks again (adjusted during render, not in an effect).
  if (!due && granted) setGranted(false)
  useEffect(() => {
    if (!due || granted) return
    if (!canOpenLayerNow() || isTypingTarget(document.activeElement)) return
    // A passive effect runs after App has reported the new screen's depth
    // (a layout effect) and before the reconcile that tap queued, so the
    // check sees the screen and the browser's entry as they are now.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- back-nav's history is an outside system
    setGranted(true)
  }, [due, granted])
  return due && granted
}
