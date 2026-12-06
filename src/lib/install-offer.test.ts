// @vitest-environment happy-dom
//
// The Android install offer's state (install-offer.ts): the browser's
// `beforeinstallprompt` is caught whenever it comes (so Home can offer it
// later), the browser's own infobar is suppressed, and the offer goes for
// good once ParkProof is installed or the offer dismissed (for this visit
// when the browser can't store that), and for this visit once the dialog is
// declined, even when the browser offers again at once.
//
// And the Android menu hint for a visit with no offer: only on Android, in
// a browser tab, once the wait from startup is over, never with or after an
// offer this visit, and never again after Got it (for this visit when the
// browser can't store that), a closed offer or an install. The wait runs on
// fake timers, started before each listenForInstallOffer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANDROID_INSTALL_HINT_DISMISSED_KEY,
  INSTALL_DISMISSED_KEY,
  INSTALL_OFFER_WAIT_MS,
  androidInstallHintAvailable,
  dismissAndroidInstallHint,
  dismissInstallOffer,
  installOfferAvailable,
  listenForInstallOffer,
  promptInstall,
  resetInstallOfferForTests,
  subscribeInstallOffer,
} from './install-offer'

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0'
/** An app's own browser (here Facebook's): an Android WebView, "wv" in the user agent. */
const ANDROID_IN_APP =
  'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.40.109;]'
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const realUserAgent = navigator.userAgent

function useUserAgent(ua: string): void {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
}

/** The page runs as the installed app: `display-mode: standalone` matches. */
function runInstalled(): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === '(display-mode: standalone)',
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}

function installEvent(outcome: 'accepted' | 'dismissed' = 'accepted', prompt = vi.fn(async () => {})) {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  Object.assign(event, { platforms: ['web'], prompt, userChoice: Promise.resolve({ outcome }) })
  return { event, prompt }
}

/** Runs `fn` with a localStorage that refuses every write, as a full quota or blocked site data does. */
function withUnwritableStorage(fn: () => void): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!
  const unwritable = {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError')
    },
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  }
  Object.defineProperty(globalThis, 'localStorage', { value: unwritable, configurable: true, writable: true })
  try {
    fn()
  } finally {
    Object.defineProperty(globalThis, 'localStorage', original)
  }
}

let stop: () => void

beforeEach(() => {
  localStorage.clear()
  resetInstallOfferForTests()
  // Before listenForInstallOffer, which starts the wait for the browser's offer.
  vi.useFakeTimers()
  stop = listenForInstallOffer(window)
})

afterEach(() => {
  stop()
  resetInstallOfferForTests()
  vi.useRealTimers()
  useUserAgent(realUserAgent)
})

describe('install offer', () => {
  it('is caught whenever the browser offers, and stops the browser infobar', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeInstallOffer(listener)
    expect(installOfferAvailable()).toBe(false)
    const { event } = installEvent()
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(installOfferAvailable()).toBe(true)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('accepted: the browser installs it, and it is never offered again', async () => {
    const { event, prompt } = installEvent('accepted')
    window.dispatchEvent(event)
    await expect(promptInstall()).resolves.toBe('accepted')
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(installOfferAvailable()).toBe(false)
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1')
  })

  it('declined: gone for this visit, even when the browser offers again at once', async () => {
    window.dispatchEvent(installEvent('dismissed').event)
    await expect(promptInstall()).resolves.toBe('dismissed')
    expect(installOfferAvailable()).toBe(false)
    // The browser can fire a fresh event as soon as its dialog closes. It is
    // still caught (no infobar) but not offered on this visit. Nothing is
    // stored, so a later visit may offer it again.
    const again = installEvent().event
    window.dispatchEvent(again)
    expect(again.defaultPrevented).toBe(true)
    expect(installOfferAvailable()).toBe(false)
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBeNull()
  })

  it('a prompt that throws leaves the browser menu as the way in, and the offer goes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prompt = vi.fn(async () => {
      throw new Error('already used')
    })
    window.dispatchEvent(installEvent('accepted', prompt).event)
    await expect(promptInstall()).resolves.toBe('unavailable')
    expect(installOfferAvailable()).toBe(false)
  })

  it('without a caught prompt there is nothing to show', async () => {
    await expect(promptInstall()).resolves.toBe('unavailable')
  })

  it('dismissed: never offered again on this browser', () => {
    window.dispatchEvent(installEvent().event)
    dismissInstallOffer()
    expect(installOfferAvailable()).toBe(false)
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1')
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(false)
  })

  it("dismissed: gone for this visit even when the browser can't store that", () => {
    window.dispatchEvent(installEvent().event)
    withUnwritableStorage(() => {
      dismissInstallOffer()
      expect(installOfferAvailable()).toBe(false)
      window.dispatchEvent(installEvent().event)
      expect(installOfferAvailable()).toBe(false)
    })
  })

  it('installed some other way (the browser menu): the offer goes for good', () => {
    window.dispatchEvent(installEvent().event)
    window.dispatchEvent(new Event('appinstalled'))
    expect(installOfferAvailable()).toBe(false)
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1')
  })

  it('a page load (the test reset) offers it again after a decline, or a close that was not stored', async () => {
    window.dispatchEvent(installEvent('dismissed').event)
    await promptInstall()
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(false)
    resetInstallOfferForTests()
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(true)

    withUnwritableStorage(() => {
      dismissInstallOffer()
      window.dispatchEvent(installEvent().event)
      expect(installOfferAvailable()).toBe(false)
      resetInstallOfferForTests()
      window.dispatchEvent(installEvent().event)
      expect(installOfferAvailable()).toBe(true)
    })
  })
})

/** A new visit: the page loads again (the test reset), and the wait starts again. */
function reload(): void {
  stop()
  resetInstallOfferForTests()
  stop = listenForInstallOffer(window)
}

describe('the Android menu hint', () => {
  it('comes on Android once the wait from startup is over with no offer, and tells the subscribers', () => {
    useUserAgent(ANDROID_CHROME)
    const listener = vi.fn()
    const unsubscribe = subscribeInstallOffer(listener)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS - 1)
    expect(androidInstallHintAvailable()).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(androidInstallHintAvailable()).toBe(true)
    expect(listener).toHaveBeenCalled()
    expect(installOfferAvailable()).toBe(false)
    unsubscribe()
  })

  it('comes in Firefox too, which never offers', () => {
    useUserAgent(ANDROID_FIREFOX)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(true)
  })

  it.each([
    ['an iPhone (its own hint covers it)', IPHONE_SAFARI],
    ['a desktop browser', DESKTOP_CHROME],
    ["an app's own browser, which can't install", ANDROID_IN_APP],
  ])('never comes on %s', (_, ua) => {
    useUserAgent(ua)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('never comes in the installed app', () => {
    useUserAgent(ANDROID_CHROME)
    runInstalled()
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('an offer that comes later replaces it: the two are never there together', () => {
    useUserAgent(ANDROID_CHROME)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(true)
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(true)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('never comes after an offer this visit, even one that is gone', async () => {
    useUserAgent(ANDROID_CHROME)
    window.dispatchEvent(installEvent('dismissed').event)
    await promptInstall()
    expect(installOfferAvailable()).toBe(false)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('Got it: never again on this browser, and the browser can still offer', () => {
    useUserAgent(ANDROID_CHROME)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    const listener = vi.fn()
    const unsubscribe = subscribeInstallOffer(listener)
    dismissAndroidInstallHint()
    expect(listener).toHaveBeenCalled()
    expect(androidInstallHintAvailable()).toBe(false)
    expect(localStorage.getItem(ANDROID_INSTALL_HINT_DISMISSED_KEY)).toBe('1')
    unsubscribe()

    reload()
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(true)
  })

  it("Got it holds for this visit when the browser can't store it", () => {
    useUserAgent(ANDROID_CHROME)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    withUnwritableStorage(() => {
      dismissAndroidInstallHint()
      expect(androidInstallHintAvailable()).toBe(false)
      // Nothing was stored, so the next visit shows it again.
      reload()
      vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
      expect(androidInstallHintAvailable()).toBe(true)
    })
  })

  it('never comes once the offer was closed or ParkProof installed on this browser', () => {
    useUserAgent(ANDROID_CHROME)
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1')
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)

    localStorage.clear()
    expect(androidInstallHintAvailable()).toBe(true)
    // Installed from the browser's menu while the hint was up, on a browser
    // that can't store it.
    withUnwritableStorage(() => {
      window.dispatchEvent(new Event('appinstalled'))
      expect(androidInstallHintAvailable()).toBe(false)
    })
  })

  it('stopping the listener stops the wait', () => {
    useUserAgent(ANDROID_CHROME)
    stop()
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })
})
