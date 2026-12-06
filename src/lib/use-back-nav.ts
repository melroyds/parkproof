import { useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { installBackNav, registerLayer, registerScreenBack, setScreen } from './back-nav'

/*
 * React glue for system back (back-nav.ts). Every hook keeps its latest
 * handler in a ref, so a re-render with a new arrow function never
 * re-registers (which would lift a screen's handler above a sheet opened
 * later). Layout effects, not passive ones: they run inside the commit, so
 * by the time any later task (a popstate) runs, the refs, the depth and
 * the layers match what is on screen, whatever the update's priority.
 */

/** App only: installs the levels and reports the screen's back depth and its default step. */
export function useBackNavigation(depth: number, step: () => void): void {
  const latest = useRef(step)
  useLayoutEffect(() => {
    latest.current = step
  })
  useLayoutEffect(() => installBackNav({ flush: (fn) => flushSync(fn) }), [])
  useLayoutEffect(() => {
    setScreen(depth, () => latest.current())
  }, [depth])
}

/**
 * A sheet, modal or inner panel that back closes first, while `active`.
 * Each one adds a back step (a history entry, pushed by the tap that
 * opened it) and `onBack` is what a press runs: its Escape or close action.
 */
export function useBackLayer(active: boolean, onBack: () => void): void {
  const latest = useRef(onBack)
  useLayoutEffect(() => {
    latest.current = onBack
  })
  useLayoutEffect(() => (active ? registerLayer(() => latest.current()) : undefined), [active])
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
}
