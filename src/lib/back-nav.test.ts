// @vitest-environment happy-dom
//
// The levels core of system back (back-nav.ts) against happy-dom's real
// history: one stamped entry per back step, pushed only on a fresh
// activation (one per activation), removed by the app's own go(-k), and
// consumed by presses that run the screen's step. The B scenarios are the
// critique's break cases (6 Dec 2026): each failed on the first design.
//
// happy-dom dispatches popstate synchronously inside back(), forward() and
// go(), so a press has fully run when history.back() returns. Real
// browsers dispatch it later; the tests that matter for that hold the
// app's own go() and release it when the scenario says (asyncAppGo).
// A push needs an activation, so taps are modelled: a click on window.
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

  it('an Escape keydown is no activation; another key is', async () => {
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

  it('[A5, B4] a refusal that never ends: presses one and two walk forward, the third stands; a tap resets the count', async () => {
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
    // A tap starts the count again (and pays the owed level).
    tap()
    await settle()
    expect(level()).toBe(2)
    press()
    await settle()
    expect(level()).toBe(2)
  })

  it('[B4] five presses on a screen that never stops refusing get out', async () => {
    install()
    const app = fakeApp(0)
    await settle()
    tap()
    app.go(1)
    await settle()
    app.state.blocked = true
    for (let i = 0; i < 5; i++) {
      press()
      await settle()
    }
    expect(level()).toBe(0)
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
