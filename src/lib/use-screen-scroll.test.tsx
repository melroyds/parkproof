// @vitest-environment happy-dom
//
// The scroll hook App uses (round 2, M4), under StrictMode: a new screen
// starts at the top, going back puts a screen where it was, and the same
// screen re-rendering never moves the page. happy-dom moves scrollY on
// scrollTo but sends no scroll event, so a driver's scroll here is
// scrollTo plus a scroll event the test sends.
import { StrictMode } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScreenScroll } from './use-screen-scroll'

interface Place {
  screen: string
  depth: number
  /** Anything else that re-renders the same screen (a sheet, a records change). */
  tick?: number
}

function App({ screen, depth, tick = 0 }: Place) {
  useScreenScroll(screen, depth)
  return (
    <main>
      {screen} {tick}
    </main>
  )
}

/** Renders App at `first`, and returns a move to another place (StrictMode on unless told). */
function start(first: Place, strict = true) {
  const tree = (p: Place) => (strict ? <StrictMode><App {...p} /></StrictMode> : <App {...p} />)
  const r = render(tree(first))
  return {
    move: (p: Place) => act(() => r.rerender(tree(p))),
    unmount: r.unmount,
  }
}

/** The driver scrolls the page. */
function driverScrolls(y: number): void {
  act(() => {
    window.scrollTo(0, y)
    window.dispatchEvent(new Event('scroll'))
  })
}

beforeEach(() => {
  window.scrollTo(0, 0)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useScreenScroll', () => {
  it('a new screen starts at the top; back puts each screen where it was', () => {
    const app = start({ screen: 'home', depth: 0 })
    driverScrolls(375)
    app.move({ screen: 'settings', depth: 1 })
    expect(window.scrollY).toBe(0)
    driverScrolls(200)
    app.move({ screen: 'privacy', depth: 2 })
    expect(window.scrollY).toBe(0)
    app.move({ screen: 'settings', depth: 1 })
    expect(window.scrollY).toBe(200)
    app.move({ screen: 'home', depth: 0 })
    expect(window.scrollY).toBe(375)
  })

  it('the same screen re-rendering (a sheet, a records change) never moves the page', () => {
    const app = start({ screen: 'home', depth: 0 })
    driverScrolls(420)
    const scrollTo = vi.spyOn(window, 'scrollTo')
    app.move({ screen: 'home', depth: 0, tick: 1 })
    app.move({ screen: 'home', depth: 0, tick: 2 })
    expect(scrollTo).not.toHaveBeenCalled()
    expect(window.scrollY).toBe(420)
  })

  it('moves the page instantly, whatever CSS says, and once per change of screen', () => {
    const app = start({ screen: 'home', depth: 0 })
    const scrollTo = vi.spyOn(window, 'scrollTo')
    app.move({ screen: 'history', depth: 1 })
    expect(scrollTo.mock.calls).toEqual([[{ top: 0, left: 0, behavior: 'instant' }]])
  })

  it('takes the position from the last scroll event, not from the page after the screens swapped', () => {
    const app = start({ screen: 'home', depth: 0 }, false)
    driverScrolls(900)
    // The browser clamps the page to the new, shorter screen before App's
    // layout effect runs, with no scroll event yet.
    window.scrollTo(0, 0)
    app.move({ screen: 'session:a', depth: 1 })
    app.move({ screen: 'home', depth: 0 })
    expect(window.scrollY).toBe(900)
  })

  it('stops listening when it unmounts', () => {
    const remove = vi.spyOn(window, 'removeEventListener')
    const app = start({ screen: 'home', depth: 0 }, false)
    app.unmount()
    expect(remove.mock.calls.map((call) => String(call[0]))).toContain('scroll')
  })
})
