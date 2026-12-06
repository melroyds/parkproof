// @vitest-environment happy-dom
//
// The Android install offer's state (install-offer.ts): the browser's
// `beforeinstallprompt` is caught whenever it comes (so Home can offer it
// later), the browser's own infobar is suppressed, and the offer goes for
// good once ParkProof is installed or the offer dismissed (for this visit
// when the browser can't store that), and for this visit once the dialog is
// declined, even when the browser offers again at once.
//
// And the Android menu hint for a visit with no offer: only in a tab of an
// Android browser that makes no offer of its own (Firefox, Edge, Opera,
// DuckDuckGo), once the wait from startup is over, never with or after an
// offer this visit, and never again after Got it (for this visit when the
// browser can't store that), a closed offer or an install. Never in Chrome:
// it offers on a first visit, so no offer there means an incognito tab,
// whose menu has no install item. The wait runs on fake timers, started
// before each listenForInstallOffer.
//
// Samsung Internet gets neither: Play Protect blocks the apps it installs on
// Android 14 and later. Its event is still caught, like every browser's.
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
const ANDROID_EDGE = `${ANDROID_CHROME} EdgA/131.0.0.0`
const ANDROID_OPERA = `${ANDROID_CHROME} OPR/86.0.0.0`
const ANDROID_DUCKDUCKGO =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile DuckDuckGo/5 Safari/537.36'
/** Samsung Internet, reduced user agent: it also says Chrome. */
const ANDROID_SAMSUNG =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Mobile Safari/537.36'
/** Samsung Internet asking for the desktop site: no "Android", still the SamsungBrowser token. */
const SAMSUNG_DESKTOP_MODE =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Safari/537.36'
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

  it.each([
    ['Samsung Internet', ANDROID_SAMSUNG],
    ["Samsung Internet's desktop mode", SAMSUNG_DESKTOP_MODE],
  ])('%s: the event is caught (no browser prompt), but never offered', (_, ua) => {
    useUserAgent(ua)
    const { event } = installEvent()
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(installOfferAvailable()).toBe(false)
    // An offer later in the visit is caught the same way.
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    const later = installEvent().event
    window.dispatchEvent(later)
    expect(later.defaultPrevented).toBe(true)
    expect(installOfferAvailable()).toBe(false)
    expect(androidInstallHintAvailable()).toBe(false)
    // The same event in Chrome would be offered: only the browser differs.
    useUserAgent(ANDROID_CHROME)
    expect(installOfferAvailable()).toBe(true)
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
  it('comes in Firefox once the wait from startup is over with no offer, and tells the subscribers', () => {
    useUserAgent(ANDROID_FIREFOX)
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

  it.each([
    ['Firefox, which never offers', ANDROID_FIREFOX],
    ['Edge', ANDROID_EDGE],
    ['Opera', ANDROID_OPERA],
    ['DuckDuckGo', ANDROID_DUCKDUCKGO],
  ])('comes in %s too, when no offer came', (_, ua) => {
    useUserAgent(ua)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(true)
  })

  it.each([
    ['an iPhone (its own hint covers it)', IPHONE_SAFARI],
    ['a desktop browser', DESKTOP_CHROME],
    ["an app's own browser, which can't install", ANDROID_IN_APP],
    ["an app's own browser that names a listed browser", ANDROID_IN_APP.replace('[FB_IAB', 'OPR/86.0.0.0 [FB_IAB')],
    ['Samsung Internet, whose installs Play Protect blocks', ANDROID_SAMSUNG],
    ["Samsung Internet's desktop mode", SAMSUNG_DESKTOP_MODE],
  ])('never comes on %s', (_, ua) => {
    useUserAgent(ua)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  // Review, round 2. Chrome offers on a first visit, so a Chrome tab with no
  // offer is an incognito tab (no event, and Chrome's menu hides its install
  // item there) or a phone with ParkProof installed: the hint would send the
  // driver looking for an item that isn't there.
  it('never comes in a Chrome tab with no offer, however long it waits; an offer there is still offered', () => {
    useUserAgent(ANDROID_CHROME)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS * 4)
    expect(androidInstallHintAvailable()).toBe(false)
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(true)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('never comes in the installed app', () => {
    useUserAgent(ANDROID_FIREFOX)
    runInstalled()
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('an offer that comes later replaces it: the two are never there together', () => {
    useUserAgent(ANDROID_EDGE)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(true)
    window.dispatchEvent(installEvent().event)
    expect(installOfferAvailable()).toBe(true)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('never comes after an offer this visit, even one that is gone', async () => {
    useUserAgent(ANDROID_EDGE)
    window.dispatchEvent(installEvent('dismissed').event)
    await promptInstall()
    expect(installOfferAvailable()).toBe(false)
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })

  it('Got it: never again on this browser, and the browser can still offer', () => {
    useUserAgent(ANDROID_EDGE)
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
    useUserAgent(ANDROID_FIREFOX)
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
    useUserAgent(ANDROID_EDGE)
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
    useUserAgent(ANDROID_FIREFOX)
    stop()
    vi.advanceTimersByTime(INSTALL_OFFER_WAIT_MS)
    expect(androidInstallHintAvailable()).toBe(false)
  })
})
