// @vitest-environment happy-dom
//
// The levels core of system back (back-nav.ts) against happy-dom's real
// history: one stamped entry per back step, pushed only on a fresh input
// (one per input), removed by the app's own go(-k), and consumed by
// presses that run the screen's step. The B scenarios are the critique's
// break cases (6 Dec 2026): each failed on the first design. The M1 and M2
// tests are round 2's (7 Dec 2026): back gestures, mouse back buttons and
// shortcuts never count as input, and a sheet that opens by itself asks
// canOpenLayerNow first.
//
// happy-dom dispatches popstate synchronously inside back(), forward() and
// go(), so a press has fully run when history.back() returns. Real
// browsers dispatch it later; the tests that matter for that hold the
// app's own go() and release it when the scenario says (asyncAppGo).
// A push needs a tap or typing, so taps are modelled: a click on window.
// The back inputs are modelled as Chromium shows them to the page (design
// 12.1): a swipe is a touch the system cancels, then the press.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Nav = typeof import('./back-nav')

let nav: Nav
const cleanups: Array<() => void> = []

/** A fresh copy of the module per test: its state is module-level. */
beforeEach(async () => {
  vi.resetModules()
  nav = await import('./back-nav')
  window.history.replaceState({}, '', '/app/')
})

afterEach(() => {
  for (const c of cleanups.splice(0)) c()
  delete (navigator as { userActivation?: unknown }).userActivation
  vi.restoreAllMocks()
})

function install(options?: Parameters<Nav['installBackNav']>[0]): () => void {
  const off = nav.installBackNav(options)
  cleanups.push(off)
  return off
}

/** Runs every microtask queued so far, and the ones they queue. */
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const level = (): number => nav.levelOf(window.history.state)

/** A tap: a click event on window (capture and bubble listeners both run). */
function tap(): void {
  window.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

/** The driver presses back. happy-dom runs the popstate inside the call. */
function press(): void {
  window.history.back()
}

/**
 * A fake screen chain: `depth` back steps from Home, and a step that lowers
 * it by one (as an on-screen Back does, App's effect reporting the new
 * depth), unless `blocked` (a save running).
 */
function fakeApp(startDepth: number) {
  const state = { depth: startDepth, steps: 0, blocked: false }
  const report = (): void =>
    nav.setScreen(state.depth, () => {
      state.steps++
      if (state.blocked) return
      state.depth--
      report()
    })
  report()
  return {
    state,
    /** The app moves itself (a tap on a row, Done, a Back button). */
    go(depth: number) {
      state.depth = depth
      report()
    },
  }
}

/** Counts pushState calls (the spy keeps the real behaviour). */
function countPushes() {
  return vi.spyOn(window.history, 'pushState')
}

/** Defines navigator.userActivation, as browsers since 2023 have it. */
function stubActivation(isActive: boolean): { isActive: boolean } {
  const ua = { isActive }
  Object.defineProperty(navigator, 'userActivation', { value: ua, configurable: true })
  return ua
}

/**
 * The app's own go() waits, as in a real browser (popstate comes later);
 * the driver's presses (history.back()) still go straight through.
 */
function asyncAppGo() {
  const realGo = window.history.go.bind(window.history)
  const held: number[] = []
  vi.spyOn(window.history, 'go').mockImplementation((delta?: number) => {
    held.push(delta ?? 0)
  })
  return {
    held,
    release() {
      while (held.length) realGo(held.shift())
    },
  }
}

// Back inputs as the page sees them before the popstate (round 2, M1;
// checked in Chromium with CDP: design 12.1). Each awaits between the
// input and the press, as the two come in different tasks in a browser.
const fire = (e: Event): void => {
  window.dispatchEvent(e)
}
const pointer = (type: string, init: PointerEventInit = {}) =>
  new PointerEvent(type, { bubbles: true, pointerType: 'touch', ...init })

/** Android's back swipe: a touch the system cancels, then the press. */
async function swipe(): Promise<void> {
  fire(pointer('pointerdown'))
  fire(new Event('touchstart', { bubbles: true }))
  fire(pointer('pointercancel'))
  fire(new Event('touchcancel', { bubbles: true }))
  await settle()
  press()
}

/** A mouse's back button: button 3 down and up, its auxclick, then the browser goes back. */
async function mouseBack(): Promise<void> {
  fire(pointer('pointerdown', { pointerType: 'mouse', button: 3 }))
  fire(new MouseEvent('mousedown', { bubbles: true, button: 3 }))
  await settle()
  fire(new MouseEvent('mouseup', { bubbles: true, button: 3 }))
  fire(pointer('pointerup', { pointerType: 'mouse', button: 3 }))
  fire(new MouseEvent('auxclick', { bubbles: true, button: 3 }))
  await settle()
  press()
}

/** Alt+Left: the keydowns with Alt held, then the browser goes back. */
async function altLeft(): Promise<void> {
  fire(new KeyboardEvent('keydown', { bubbles: true, key: 'Alt', altKey: true }))
  fire(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', altKey: true }))
  await settle()
  press()
}

/** A keyboard's own back key (BrowserBack), then the browser goes back. */
async function browserBackKey(): Promise<void> {
  fire(new KeyboardEvent('keydown', { bubbles: true, key: 'BrowserBack' }))
  await settle()
  press()
}

/** A scroll or drag on a touch screen: no tap, no press. */
async function scrollTouch(): Promise<void> {
  fire(pointer('pointerdown'))
  fire(pointer('pointercancel'))
  fire(new Event('touchend', { bubbles: true }))
  await settle()
}

/** A back swipe the driver lets go of: the touch is cancelled and nothing else comes. */
async function abandonedSwipe(): Promise<void> {
  fire(pointer('pointerdown'))
  fire(new Event('touchstart', { bubbles: true }))
  fire(pointer('pointercancel'))
  fire(new Event('touchcancel', { bubbles: true }))
  await settle()
}

/** A click the app made itself (input.click() for a photo picker): untrusted. */
async function scriptClick(): Promise<void> {
  const e = new MouseEvent('click', { bubbles: true })
  Object.defineProperty(e, 'isTrusted', { value: false })
  fire(e)
  await settle()
}

describe('install', () => {
  it('Home wants nothing: no entry is added, and the current entry is stamped 0 with its URL and state kept', async () => {
    window.history.replaceState({ other: 'kept' }, '', '/app/?lng=vi#section')
    const length = window.history.length
    install()
    fakeApp(0)
    await settle()
    expect(window.history.length).toBe(length)
    expect(window.history.state).toEqual({ other: 'kept', parkproofBack: 0 })
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/app/?lng=vi#section')
  })

  it('sets scrollRestoration to manual, so neither presses nor the app move the page', () => {
    window.history.scrollRestoration = 'auto'
    install()
    expect(window.history.scrollRestoration).toBe('manual')
  })

  it('install, uninstall, install adds nothing twice, and uninstall leaves history alone', async () => {
    const off = install()
    tap()
    nav.setScreen(1, () => {})
    await settle()
    expect(level()).toBe(1)
    const length = window.history.length
    off()
    expect(window.history.length).toBe(length)
    expect(level()).toBe(1)
    install()
    tap()
    nav.setScreen(1, () => {})
    await settle()
    expect(window.history.length).toBe(length)
    expect(level()).toBe(1)
  })

  it('a second install while installed is a no-op, and its cleanup leaves the first install running', async () => {
    install()
    const second = nav.installBackNav()
    second()
    tap()
    nav.setScreen(1, () => {})
    await settle()
    expect(level()).toBe(1)
  })

  it('after uninstall no listener is left: presses, taps and stale microtasks do nothing', async () => {
    const off = install()
    tap()
    const app = fakeApp(1)
    await settle()
    tap()
    app.go(2)
    // Uninstalled before the reconcile queued by go(2) runs.
    off()
    await settle()
    expect(level()).toBe(1)
    press()
    expect(app.state.steps).toBe(0)
    expect(level()).toBe(0)
  })

  it('a reload away from Home walks down to the first entry with one go(), running no step', async () => {
    window.history.replaceState({ parkproofBack: 0 }, '', '/app/')
    window.history.pushState({ parkproofBack: 1 }, '', '/app/')
    window.history.pushState({ parkproofBack: 2 }, '', '/app/')
    const go = vi.spyOn(window.history, 'go')
    install()
    const app = fakeApp(0)
    await settle()
    expect(go.mock.calls).toEqual([[-2]])
    expect(level()).toBe(0)
    expect(app.state.steps).toBe(0)
  })
})

describe('pushing', () => {
  it('a tap that goes one level deeper pushes one entry with the same URL; the same depth again adds nothing', async () => {
    window.history.replaceState(null, '', '/app/?lng=vi')
    install()
    const app = fakeApp(0)
    await settle()
    const length = window.history.length
    tap()
    app.go(1)
    await settle()
    expect(window.history.length).toBe(length + 1)
    expect(level()).toBe(1)
    expect(window.location.search).toBe('?lng=vi')
    tap()
    app.go(1)
    await settle()
    expect(window.history.length).toBe(length + 1)
  })

  it('going deeper with no tap pushes nothing: the level is owed until the next tap', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    const pushes = countPushes()
    app.go(1)
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    expect(level()).toBe(0)
    tap()
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(level()).toBe(1)
  })

  it('[A3, B3] one tap two levels deep pushes one entry; the next tap pushes the second', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    const pushes = countPushes()
    tap()
    app.go(2)
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(level()).toBe(1)
    // Another reconcile under the same activation (in a browser: the
    // window's bubble listener after React's commit) adds nothing.
    app.go(2)
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
    tap()
    await settle()
    expect(pushes).toHaveBeenCalledTimes(2)
    expect(level()).toBe(2)
  })

  it('[B3b] a press before that second tap still lands one screen up, then Home', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)
    press()
    await settle()
    expect(app.state.depth).toBe(0)
    expect(level()).toBe(0)
    expect(app.state.steps).toBe(2)
  })

  it('[A4] the catch-up runs after the tap\'s own handler: a tap that goes up adds nothing, one that lands deeper adds one', async () => {
    install()
    const app = fakeApp(1)
    await settle()
    // Owed: a deep link to a screen one level deep, and no tap yet.
    expect(level()).toBe(0)
    const pushes = countPushes()
    const go = vi.spyOn(window.history, 'go')
    // The tap is that screen's Back (the handler sits on an element, as
    // React's root listener does, so it runs before window's bubble phase).
    document.body.addEventListener('click', () => app.go(0), { once: true })
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
    expect(level()).toBe(0)

    // A deep link two levels down (a record): its Back goes to History, one entry.
    app.go(2)
    await settle()
    document.body.addEventListener('click', () => app.go(1), { once: true })
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(go).not.toHaveBeenCalled()
    expect(level()).toBe(1)
  })

  it('with navigator.userActivation inactive nothing is pushed, even after a tap; an active tap pushes one', async () => {
    const ua = stubActivation(false)
    install()
    const app = fakeApp(0)
    await settle()
    const pushes = countPushes()
    tap()
    app.go(1)
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    ua.isActive = true
    tap()
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(level()).toBe(1)
  })

  it('an Escape keydown, a middle click and a right click are no input; another key is', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    app.go(1)
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(level()).toBe(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }))
    await settle()
    expect(level()).toBe(0)
    // A middle click is an auxclick (button 1); a click event with another button is no tap either.
    window.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 1 }))
    window.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 2 }))
    await settle()
    expect(level()).toBe(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(level()).toBe(1)
  })

  it('a push waits while the app\'s own traversal is in flight', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(2)
    await settle()
    tap()
    await settle()
    expect(level()).toBe(2)
    const appGo = asyncAppGo()
    tap()
    app.go(0)
    await settle()
    expect(appGo.held).toEqual([-2])
    const pushes = countPushes()
    tap()
    app.go(1)
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    appGo.release()
    await settle()
    // Landed on 0 where it was aimed, keeping the tap: the owed level is pushed now.
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(level()).toBe(1)
  })
})

describe('presses', () => {
  it('runs the top layer, else the newest screen back, else the screen default, exactly once', async () => {
    install()
    const calls: string[] = []
    let depth = 1
    const report = (): void =>
      nav.setScreen(depth, () => {
        calls.push('screen')
        depth--
        report()
      })
    report()
    tap()
    await settle()
    const offBack = nav.registerScreenBack(() => {
      calls.push('back button')
      depth--
      report()
    })
    let offLayer = (): void => {}
    tap()
    offLayer = nav.registerLayer(() => {
      calls.push('layer')
      offLayer()
    })
    await settle()
    expect(level()).toBe(2)
    press()
    expect(calls).toEqual(['layer'])
    press()
    expect(calls).toEqual(['layer', 'back button'])
    offBack()
    expect(level()).toBe(0)
    // Back at depth 1 with no BackButton: the screen default.
    tap()
    depth = 1
    report()
    await settle()
    press()
    expect(calls).toEqual(['layer', 'back button', 'screen'])
    expect(level()).toBe(0)
  })

  it('two layers: the newer one closes first', async () => {
    install()
    fakeApp(0)
    await settle()
    const closed: string[] = []
    let offFirst = (): void => {}
    let offSecond = (): void => {}
    tap()
    offFirst = nav.registerLayer(() => {
      closed.push('first')
      offFirst()
    })
    await settle()
    tap()
    offSecond = nav.registerLayer(() => {
      closed.push('second')
      offSecond()
    })
    await settle()
    expect(level()).toBe(2)
    press()
    expect(closed).toEqual(['second'])
    press()
    expect(closed).toEqual(['second', 'first'])
    expect(level()).toBe(0)
  })

  it('a refused step (a save running) walks forward onto the entry just left, adding no entry', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    const length = window.history.length
    const pushes = countPushes()
    app.state.blocked = true
    press()
    await settle()
    expect(app.state.steps).toBe(1)
    expect(app.state.depth).toBe(2)
    expect(level()).toBe(2)
    expect(window.history.length).toBe(length)
    expect(pushes).not.toHaveBeenCalled()
    app.state.blocked = false
    press()
    await settle()
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)
  })

  it('a step that throws is logged and the press stands: no walk forward, and no push until the next tap', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    install()
    tap()
    nav.setScreen(1, () => {
      throw new Error('boom')
    })
    await settle()
    expect(level()).toBe(1)
    const pushes = countPushes()
    press()
    await settle()
    expect(warn).toHaveBeenCalledWith('[back] a back step failed:', expect.any(Error))
    expect(level()).toBe(0)
    expect(pushes).not.toHaveBeenCalled()
    tap()
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
  })

  it('the app going up by its own button is one go(-k), and its popstate runs no step', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    for (let d = 1; d <= 3; d++) {
      tap()
      app.go(d)
      await settle()
    }
    expect(level()).toBe(3)
    const go = vi.spyOn(window.history, 'go')
    tap()
    app.go(0)
    await settle()
    expect(go.mock.calls).toEqual([[-3]])
    expect(level()).toBe(0)
    expect(app.state.steps).toBe(0)
  })

  it('forward onto a level the app has left runs no step and is walked back down', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(0)
    await settle()
    expect(level()).toBe(0)
    window.history.forward()
    await settle()
    expect(level()).toBe(0)
    expect(app.state.steps).toBe(0)
  })

  it('crossing two levels in one popstate runs two steps, and stops at a refusal', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    for (let d = 1; d <= 3; d++) {
      tap()
      app.go(d)
      await settle()
    }
    window.history.go(-2)
    await settle()
    expect(app.state.steps).toBe(2)
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)

    tap()
    app.go(3)
    await settle()
    tap()
    await settle()
    expect(level()).toBe(3)
    // The second step refuses (a save started on the screen the first step showed).
    let steps = 0
    const report = (depth: number): void =>
      nav.setScreen(depth, () => {
        steps++
        if (depth === 2) return
        report(depth - 1)
      })
    report(3)
    window.history.go(-2)
    await settle()
    expect(steps).toBe(2)
    expect(level()).toBe(2)
  })

  it('[A5, M1] presses one and two walk forward, the third stands; a tap neither resets the count nor puts the level back; a press that gets through resets it', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    app.state.blocked = true
    press()
    await settle()
    expect(level()).toBe(2)
    press()
    await settle()
    expect(level()).toBe(2)
    press()
    await settle()
    // The third stands: the browser is one level lower, the screen still busy.
    expect(level()).toBe(1)
    expect(app.state.depth).toBe(2)
    expect(app.state.steps).toBe(3)
    // A tap on the busy screen changes nothing: the level stays owed.
    tap()
    await settle()
    expect(level()).toBe(1)
    // The save lands: a press gets through, and the count starts again.
    app.state.blocked = false
    press()
    await settle()
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(2)
    app.state.blocked = true
    press()
    await settle()
    expect(level()).toBe(2)
  })

  it('[B4] five presses on a screen that never stops refusing get out, never below the first entry', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    for (let d = 1; d <= 3; d++) {
      tap()
      app.go(d)
      await settle()
    }
    expect(level()).toBe(3)
    app.state.blocked = true
    const levels: number[] = []
    for (let i = 0; i < 5; i++) {
      press()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([3, 3, 2, 1, 0])
    expect(app.state.steps).toBe(5)
  })
})

describe('fragment navigations (share links)', () => {
  /** A share link opened in the running app: a new entry with no state, then its popstate. */
  function fragmentNavigation(hash: string): void {
    window.history.pushState(null, '', `/app/${hash}`)
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
  }

  it('an unstamped landing runs no step, is stamped one level up, and keeps #share= for the hashchange handler', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    const go = vi.spyOn(window.history, 'go')
    fragmentNavigation('#share=1.x')
    expect(app.state.steps).toBe(0)
    expect(level()).toBe(3)
    expect(window.location.hash).toBe('#share=1.x')
    expect(go).not.toHaveBeenCalled()
    await settle()
    expect(window.location.hash).toBe('#share=1.x')
    // The link waits (the app stays at depth 2): the next press runs exactly one step.
    press()
    await settle()
    expect(app.state.steps).toBe(1)
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)
  })

  it('[A1, B1] a link that lands on Home before anything was pushed: back from the shared view runs its step', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    fragmentNavigation('#share=1.x')
    // App's hashchange handler: clears the link (state kept) and opens the shared view.
    window.history.replaceState(window.history.state, '', '/app/')
    app.go(1)
    await settle()
    expect(level()).toBe(1)
    press()
    expect(app.state.steps).toBe(1)
    expect(app.state.depth).toBe(0)
    expect(level()).toBe(0)
  })
})

describe('activation rules (A2)', () => {
  it('[B2] a press that overtakes the app\'s walk-forward never causes a push, and the levels converge', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(2)
    const appGo = asyncAppGo()
    const pushes = countPushes()
    app.state.blocked = true
    // The logger is saving: the first press is refused and the app asks for go(+1), still held.
    press()
    expect(appGo.held).toEqual([1])
    // A second press gets in first.
    press()
    appGo.release()
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    // The save lands: the reminder screen, one level up.
    app.state.blocked = false
    app.go(1)
    await settle()
    vi.mocked(window.history.go).mockRestore()
    expect(pushes).not.toHaveBeenCalled()
    expect(level()).toBe(1)
  })

  it('[A2] a press that overtakes the walk-forward voids a tap made before it: no push from the press', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    const appGo = asyncAppGo()
    app.state.blocked = true
    // Refused: the app asks for go(+1), held.
    press()
    expect(appGo.held).toEqual([1])
    // A tap on the busy screen, then a second press that lands before the app's go().
    tap()
    const pushes = countPushes()
    press()
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    appGo.release()
    await settle()
    expect(pushes).not.toHaveBeenCalled()
  })

  it('[A2] a press clears the activation of a tap made before it that pushed nothing', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    // A tap that changes nothing: its activation is unused.
    tap()
    await settle()
    press()
    await settle()
    expect(app.state.depth).toBe(0)
    expect(level()).toBe(0)
    // Then a sheet appears on its own (the backup prompt): no tap since the press.
    const pushes = countPushes()
    nav.registerLayer(() => {})
    await settle()
    expect(pushes).not.toHaveBeenCalled()
  })

  it('[A2] an overtaking press releases the pending traversal: a later tap still pushes', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    app.state.blocked = true
    const appGo = asyncAppGo()
    // Refused: walk forward by one, held.
    press()
    expect(appGo.held).toEqual([1])
    expect(level()).toBe(0)
    // The driver's next traversal lands first (a forward, as Chrome's menu would).
    window.history.forward()
    appGo.held.length = 0
    vi.mocked(window.history.go).mockRestore()
    await settle()
    expect(level()).toBe(1)
    app.state.blocked = false
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(2)
  })

  it('[B6] a sheet that appears after a press, with no tap since, is not pushed on a stale activation', async () => {
    stubActivation(true)
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    press()
    await settle()
    const pushes = countPushes()
    // The backup prompt shows up on its own.
    nav.registerLayer(() => {})
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    tap()
    await settle()
    expect(pushes).toHaveBeenCalledTimes(1)
  })

  it('[B7] a sheet that shows right after the app went up by its own Done is pushed on that tap', async () => {
    stubActivation(true)
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    // Done: the app goes up with go(-1).
    tap()
    app.go(0)
    await settle()
    expect(level()).toBe(0)
    let closed = false
    const off = nav.registerLayer(() => {
      closed = true
      off()
    })
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(closed).toBe(true)
    expect(level()).toBe(0)
  })

  it('[B5] a deep link with no gesture: nothing at load; the first tap catches up one level; presses walk the chain', async () => {
    const ua = stubActivation(false)
    install()
    const app = fakeApp(2)
    await settle()
    expect(level()).toBe(0)
    ua.isActive = true
    tap()
    await settle()
    ua.isActive = false
    expect(level()).toBe(1)
    press()
    await settle()
    expect(app.state.depth).toBe(1)
    expect(level()).toBe(1)
    press()
    await settle()
    expect(app.state.depth).toBe(0)
    expect(level()).toBe(0)
  })

  it('a back-forward cache restore clears the activation', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    // happy-dom's PageTransitionEvent is a plain Event: give it `persisted`.
    const restored = new Event('pageshow')
    Object.defineProperty(restored, 'persisted', { value: true })
    window.dispatchEvent(restored)
    app.go(1)
    await settle()
    expect(level()).toBe(0)
    // A load that isn't a restore changes nothing.
    tap()
    const loaded = new Event('pageshow')
    Object.defineProperty(loaded, 'persisted', { value: false })
    window.dispatchEvent(loaded)
    await settle()
    expect(level()).toBe(1)
  })
})

describe('[M1] back inputs never count as the driver\'s input', () => {
  /** A busy screen (a save running) two taps deep, at level 2. */
  async function busyAtTwo() {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(2)
    app.state.blocked = true
    return app
  }

  it.each([
    ['an Android back swipe', swipe],
    ['the mouse back button', mouseBack],
    ['Alt+Left', altLeft],
    ['the BrowserBack key', browserBackKey],
  ])('%s on a busy screen: the levels after four are 2 2 1 0, and the screen\'s step ran each time', async (_name, back) => {
    const app = await busyAtTwo()
    const levels: number[] = []
    for (let i = 0; i < 4; i++) {
      await back()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([2, 2, 1, 0])
    expect(app.state.steps).toBe(4)
    expect(app.state.depth).toBe(2)
  })

  it('a tap before each swipe, four times: still 2 2 1 0 (a tap neither resets the count nor puts a stood level back)', async () => {
    await busyAtTwo()
    const levels: number[] = []
    for (let i = 0; i < 4; i++) {
      tap()
      await settle()
      await swipe()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([2, 2, 1, 0])
  })

  it('the count belongs to one busy screen: two refused, the save lands, a new busy screen refuses three as 2 2 1', async () => {
    const app = await busyAtTwo()
    await swipe()
    await settle()
    await swipe()
    await settle()
    expect(level()).toBe(2)
    // The save lands: the app goes up by itself (the reminder screen).
    app.state.blocked = false
    app.go(1)
    await settle()
    expect(level()).toBe(1)
    // A new busy screen one tap deeper.
    tap()
    app.go(2)
    await settle()
    expect(level()).toBe(2)
    app.state.blocked = true
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([2, 2, 1])
  })

  // Review, round 2. A "No sign here" record's logger and the reminder
  // screen its Save lands on are both one press from Home, and the logger's
  // disabled Back unmounts without settling: only the new screen's key
  // tells back-nav that the busy screen is gone.
  /** Home, then a busy screen one tap deep (its step refuses) whose three presses stood. */
  async function threeStoodAtOne(key: string) {
    install()
    nav.setScreen(0, () => {}, 'home')
    await settle()
    tap()
    let steps = 0
    nav.setScreen(1, () => {
      steps++
    }, key)
    await settle()
    expect(level()).toBe(1)
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([1, 1, 0])
    expect(steps).toBe(3)
  }

  it('a new screen at the same depth ends the run: the next tap puts its level back, and a press goes Home', async () => {
    await threeStoodAtOne('logNoSign')
    // The save lands: the reminder screen, also one press from Home.
    let home = false
    nav.setScreen(1, () => {
      home = true
      nav.setScreen(0, () => {}, 'home')
    }, 'remind')
    await settle()
    // No tap since the presses: nothing is pushed yet.
    expect(level()).toBe(0)
    tap()
    await settle()
    expect(level()).toBe(1)
    press()
    expect(home).toBe(true)
    expect(level()).toBe(0)
  })

  it('the same screen reported again (same depth, same key) keeps the run: a tap puts nothing back', async () => {
    await threeStoodAtOne('logNoSign')
    nav.setScreen(1, () => {}, 'logNoSign')
    await settle()
    tap()
    await settle()
    expect(level()).toBe(0)
  })

  // Gate, round 2. A start deeper than Home with no tap yet (a reminder
  // tap's record, a share link) owes a level: the driver's next tap or
  // typing pays it. A back input that comes first must pay nothing, or the
  // press right after it would stay in ParkProof instead of leaving.
  // Chromium counts these keydowns as user activation, so only back-nav's
  // own rule stops the push. happy-dom answers getModifierState('AltGraph')
  // with altKey, which would hide a lost altKey check: the Alt keydowns here
  // answer as Chromium does for the left Alt key (Alt held, AltGraph not).
  const leftAlt = (key: string): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, key, altKey: true })
    Object.defineProperty(e, 'getModifierState', { value: (k: string) => k === 'Alt' })
    return e
  }
  it.each<[string, number, () => void]>([
    [
      'Alt+Left',
      0,
      () => {
        fire(leftAlt('Alt'))
        fire(leftAlt('ArrowLeft'))
      },
    ],
    ['Alt+Right', 0, () => fire(leftAlt('ArrowRight'))],
    ['the BrowserBack key', 0, () => fire(new KeyboardEvent('keydown', { bubbles: true, key: 'BrowserBack' }))],
    ['the BrowserForward key', 0, () => fire(new KeyboardEvent('keydown', { bubbles: true, key: 'BrowserForward' }))],
    [
      "a swipe's touch",
      0,
      () => {
        fire(pointer('pointerdown'))
        fire(new Event('touchstart', { bubbles: true }))
        fire(pointer('pointercancel'))
        fire(new Event('touchcancel', { bubbles: true }))
      },
    ],
    [
      'the mouse back button',
      0,
      () => {
        fire(pointer('pointerdown', { pointerType: 'mouse', button: 3 }))
        fire(new MouseEvent('mousedown', { bubbles: true, button: 3 }))
        fire(new MouseEvent('mouseup', { bubbles: true, button: 3 }))
        fire(pointer('pointerup', { pointerType: 'mouse', button: 3 }))
        fire(new MouseEvent('auxclick', { bubbles: true, button: 3 }))
      },
    ],
    ['a tap (the control)', 1, () => tap()],
    ['typing a letter (the control)', 1, () => fire(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }))],
  ])('a start that owes a level, then %s: level %i', async (_name, paid, input) => {
    stubActivation(true)
    install()
    fakeApp(1)
    await settle()
    expect(level()).toBe(0)
    input()
    await settle()
    expect(level()).toBe(paid)
  })

  it('a busy sheet that closes by itself after three presses stood (its send worked, nothing settled): the next sheet a tap opens gets its own entry', async () => {
    install()
    fakeApp(0)
    await settle()
    tap()
    // Its step refuses every press: the send is running.
    const closeSending = nav.registerLayer(() => {})
    await settle()
    expect(level()).toBe(1)
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      await settle()
      levels.push(level())
    }
    expect(levels).toEqual([1, 1, 0])
    // The thank-you closes the sheet. It was busy until it closed, so
    // noteBackStepSettled never ran: the sheet closing ends the run.
    closeSending()
    await settle()
    expect(level()).toBe(0)
    tap()
    nav.registerLayer(() => {})
    await settle()
    expect(level()).toBe(1)
  })

  it.each([
    ['a scroll', scrollTouch],
    ['an abandoned swipe', abandonedSwipe],
    ['a click the app made itself', scriptClick],
    [
      'Ctrl+A',
      async () => {
        fire(new KeyboardEvent('keydown', { bubbles: true, key: 'a', ctrlKey: true }))
        await settle()
      },
    ],
    [
      'Escape',
      async () => {
        fire(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
        await settle()
      },
    ],
  ])('after a press, %s leaves a sheet that opens by itself unpushed', async (_name, input) => {
    stubActivation(true)
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    press()
    await settle()
    expect(level()).toBe(1)
    await input()
    const pushes = countPushes()
    nav.registerLayer(() => {})
    await settle()
    expect(pushes).not.toHaveBeenCalled()
    expect(level()).toBe(1)
  })

  it.each([
    ['a tap', async () => tap()],
    [
      'typing a letter',
      async () => {
        fire(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }))
      },
    ],
  ])('after a press, %s does push that sheet', async (_name, input) => {
    stubActivation(true)
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    press()
    await settle()
    expect(level()).toBe(0)
    await input()
    nav.registerLayer(() => {})
    await settle()
    expect(level()).toBe(1)
  })

  it('canary: happy-dom leaves isTrusted unset on a click made in a test, so the App tests\' fireEvent taps count', async () => {
    // If this fails, happy-dom started marking test events untrusted, and
    // back-nav needs a test seam before any App test can tap.
    expect(new MouseEvent('click', { bubbles: true }).isTrusted).not.toBe(false)
    install()
    const app = fakeApp(0)
    await settle()
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    app.go(1)
    await settle()
    expect(level()).toBe(1)
  })
})

describe('[M2] canOpenLayerNow: can a sheet that opens by itself have its own back step now?', () => {
  it('yes when back-nav is not running (a component rendered on its own)', () => {
    expect(nav.canOpenLayerNow()).toBe(true)
  })

  it('only with an unused tap, and the browser at or above every level wanted', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    // No tap yet (a start, a deep link, sign-in resolving).
    expect(nav.canOpenLayerNow()).toBe(false)
    // A tap that changes nothing: its input is unused, before and after its reconcile.
    tap()
    expect(nav.canOpenLayerNow()).toBe(true)
    await settle()
    expect(nav.canOpenLayerNow()).toBe(true)
    // In the commit of a tap that goes deeper, before its reconcile: the screen takes that tap.
    tap()
    app.go(1)
    expect(nav.canOpenLayerNow()).toBe(false)
    await settle()
    expect(level()).toBe(1)
    // The push used the tap.
    expect(nav.canOpenLayerNow()).toBe(false)
    // A press voids any tap made before it.
    tap()
    await settle()
    expect(nav.canOpenLayerNow()).toBe(true)
    press()
    expect(app.state.depth).toBe(0)
    expect(nav.canOpenLayerNow()).toBe(false)
  })

  it('yes on Done: the app went up and the browser is still on the entry above', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    expect(level()).toBe(1)
    // Done: the tap's commit, before the app's own go(-1).
    tap()
    app.go(0)
    expect(nav.canOpenLayerNow()).toBe(true)
    await settle()
    expect(level()).toBe(0)
    // Its go(-1) landed where it was aimed: the tap is still unused.
    expect(nav.canOpenLayerNow()).toBe(true)
  })

  it('no while navigator.userActivation is inactive, even after a tap', async () => {
    const ua = stubActivation(false)
    install()
    fakeApp(0)
    await settle()
    tap()
    expect(nav.canOpenLayerNow()).toBe(false)
    ua.isActive = true
    expect(nav.canOpenLayerNow()).toBe(true)
  })

  it('[R2-A5] no on a tap more than 4 s old, so the push a render later still finds the activation live', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000)
    install()
    fakeApp(0)
    await settle()
    tap()
    clock.mockReturnValue(10_000 + 3_900)
    expect(nav.canOpenLayerNow()).toBe(true)
    clock.mockReturnValue(10_000 + 4_900)
    expect(nav.canOpenLayerNow()).toBe(false)
    // A new tap is a new window.
    tap()
    expect(nav.canOpenLayerNow()).toBe(true)
  })

  it('no while another sheet the driver opened still owes its level', async () => {
    install()
    fakeApp(0)
    await settle()
    // A sheet opened in the commit of this tap, before its reconcile.
    tap()
    nav.registerLayer(() => {})
    expect(nav.canOpenLayerNow()).toBe(false)
  })
})

describe('[R2-A2] a busy step that settles ends the run of standing presses', () => {
  /** A sheet on Home that refuses presses while `busy` (FeedbackModal while sending), opened by a tap. */
  async function busySheetOnHome() {
    install()
    fakeApp(0)
    await settle()
    const sheet = { busy: true, closed: false }
    tap()
    const off = nav.registerLayer(() => {
      if (sheet.busy) return
      sheet.closed = true
      off()
    })
    await settle()
    expect(level()).toBe(1)
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      await settle()
      levels.push(level())
    }
    // The third stood: the sheet is open with nothing below it.
    expect(levels).toEqual([1, 1, 0])
    return sheet
  }

  it('the send fails after three presses stood: the next tap puts its level back, so a press closes it and Home stays', async () => {
    const sheet = await busySheetOnHome()
    // The send fails: the sheet takes presses again. Nothing is pushed
    // without a tap since the presses.
    sheet.busy = false
    nav.noteBackStepSettled()
    await settle()
    expect(level()).toBe(0)
    tap()
    await settle()
    expect(level()).toBe(1)
    press()
    expect(sheet.closed).toBe(true)
    expect(level()).toBe(0)
  })

  it('a tap while it is still busy puts nothing back; once it settles, that tap (unused, still live) does', async () => {
    const sheet = await busySheetOnHome()
    tap()
    await settle()
    expect(level()).toBe(0)
    sheet.busy = false
    nav.noteBackStepSettled()
    await settle()
    expect(level()).toBe(1)
    press()
    expect(sheet.closed).toBe(true)
    expect(level()).toBe(0)
  })

  it('without it, the tap after the failure leaves the sheet with nothing below it', async () => {
    const sheet = await busySheetOnHome()
    sheet.busy = false
    tap()
    await settle()
    expect(level()).toBe(0)
  })

  it('does nothing when back-nav is not running', () => {
    expect(() => nav.noteBackStepSettled()).not.toThrow()
  })
})

describe('dropLevels (the crash fallback)', () => {
  it('uninstalls, then goes down to the first entry with one go(), running no step', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    tap()
    app.go(2)
    await settle()
    const go = vi.spyOn(window.history, 'go')
    nav.dropLevels()
    expect(go.mock.calls).toEqual([[-2]])
    expect(level()).toBe(0)
    expect(app.state.steps).toBe(0)
    // Uninstalled: a tap pushes nothing any more.
    tap()
    app.go(1)
    await settle()
    expect(level()).toBe(0)
  })

  it('on the first entry it does nothing', () => {
    install()
    const go = vi.spyOn(window.history, 'go')
    nav.dropLevels()
    expect(go).not.toHaveBeenCalled()
  })
})

describe('levelOf', () => {
  it('reads only a small whole-number stamp', () => {
    expect(nav.levelOf({ parkproofBack: 3 })).toBe(3)
    expect(nav.levelOf({ parkproofBack: '3' })).toBe(0)
    expect(nav.levelOf({ parkproofBack: 1.5 })).toBe(0)
    expect(nav.levelOf({ parkproofBack: -1 })).toBe(0)
    expect(nav.levelOf({ parkproofBack: 1e9 })).toBe(0)
    expect(nav.levelOf(null)).toBe(0)
    expect(nav.levelOf('x')).toBe(0)
  })
})
