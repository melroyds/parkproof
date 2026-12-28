// @vitest-environment happy-dom
//
// The Android menu hint on Home (InstallPromptBanner). In an Android
// browser that makes no install offer of its own (Firefox never fires
// `beforeinstallprompt`, and Edge, Opera and DuckDuckGo are reported not
// to), a card points at the browser's menu a few seconds after startup.
// The browser's own offer wins: one that comes within the wait shows
// instead, and one that comes later replaces the hint, so the two never
// show together. Never in Chrome (it offers on a first visit, so no offer
// there means an incognito tab, whose menu has no install item), on Samsung
// Internet (no offer either: Play Protect blocks the apps it installs), on
// an iPhone (the iPhone hint covers it), on a desktop, in an app's own
// browser, in the installed app, after Got it, or after an offer this
// visit. The wait runs on fake timers, started before each
// listenForInstallOffer, as main.tsx starts it before the first render.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import {
  ANDROID_INSTALL_HINT_DISMISSED_KEY,
  INSTALL_OFFER_WAIT_MS,
  listenForInstallOffer,
  resetInstallOfferForTests,
} from '../lib/install-offer'
import InstallPromptBanner from './InstallPromptBanner'

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 16; Mobile; rv:155.0) Gecko/155.0 Firefox/155.0'
const ANDROID_EDGE = `${ANDROID_CHROME} EdgA/131.0.0.0`
const ANDROID_OPERA = `${ANDROID_CHROME} OPR/86.0.0.0`
const ANDROID_DUCKDUCKGO =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile DuckDuckGo/5 Safari/537.36'
const ANDROID_SAMSUNG =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36'
/** An app's own browser (here Facebook's): an Android WebView. */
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

const hint = () => screen.queryByText(i18n.t('installPrompt.androidBody'))
const installButton = () => screen.queryByRole('button', { name: i18n.t('installPrompt.install') })

/** Time passes since startup. */
function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

/** The browser offers the install. */
function offerInstall(): void {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  Object.assign(event, {
    platforms: ['web'],
    prompt: vi.fn(async () => {}),
    userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
  })
  act(() => {
    window.dispatchEvent(event)
  })
}

let stop: () => void

/** A new visit: the page loads again (the test reset), and the wait starts again. */
function reload(): void {
  act(() => {
    stop()
    resetInstallOfferForTests()
    stop = listenForInstallOffer(window)
  })
}

beforeEach(() => {
  localStorage.clear()
  resetInstallOfferForTests()
  vi.useFakeTimers()
  stop = listenForInstallOffer(window)
  // Edge: it can show the hint, and (being Chromium) could still offer.
  useUserAgent(ANDROID_EDGE)
})

afterEach(() => {
  cleanup()
  stop()
  resetInstallOfferForTests()
  vi.useRealTimers()
  useUserAgent(realUserAgent)
})

describe('the Android menu hint', () => {
  it('shows once the wait is over with no offer, and Got it, a 44 px button, closes it for good', () => {
    render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS - 1)
    expect(hint()).toBeNull()
    wait(1)
    expect(screen.getByText(i18n.t('installPrompt.androidTitle'))).toBeTruthy()
    expect(hint()).toBeTruthy()
    expect(installButton()).toBeNull()
    const gotIt = screen.getByRole('button', { name: i18n.t('installPrompt.androidDismiss') })
    expect(gotIt.className).toContain('min-h-[44px]')
    expect(gotIt.className).toContain('min-w-[44px]')

    fireEvent.click(gotIt)
    expect(hint()).toBeNull()
    expect(localStorage.getItem(ANDROID_INSTALL_HINT_DISMISSED_KEY)).toBe('1')

    // Home comes back during this visit, then a later visit.
    cleanup()
    render(<InstallPromptBanner />)
    expect(hint()).toBeNull()
    reload()
    wait(INSTALL_OFFER_WAIT_MS)
    expect(hint()).toBeNull()
  })

  it('an offer that comes later replaces the hint with the Install card', () => {
    render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(hint()).toBeTruthy()
    offerInstall()
    expect(installButton()).toBeTruthy()
    expect(hint()).toBeNull()
  })

  it('Install keeps focus while the browser asks, and ignores another tap (audit A11Y-05)', () => {
    render(<InstallPromptBanner />)
    const prompt = vi.fn(() => new Promise<void>(() => {}))
    const event = new Event('beforeinstallprompt', { cancelable: true })
    Object.assign(event, { platforms: ['web'], prompt, userChoice: new Promise(() => {}) })
    act(() => {
      window.dispatchEvent(event)
    })
    const install = installButton() as HTMLButtonElement
    install.focus()
    fireEvent.click(install)
    expect(install.textContent).toBe(i18n.t('installPrompt.installing'))
    // aria-disabled, not disabled: a disabled button loses focus.
    expect(install.getAttribute('aria-disabled')).toBe('true')
    expect(install.disabled).toBe(false)
    expect(document.activeElement).toBe(install)
    fireEvent.click(install)
    expect(prompt).toHaveBeenCalledTimes(1)
  })

  it('an offer within the wait wins, and closing it brings no hint instead', () => {
    render(<InstallPromptBanner />)
    wait(1000)
    offerInstall()
    wait(INSTALL_OFFER_WAIT_MS)
    expect(installButton()).toBeTruthy()
    expect(hint()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.close') }))
    expect(installButton()).toBeNull()
    expect(hint()).toBeNull()
  })

  it('the wait runs from startup, not from Home: a Home that opens later shows the hint at once', () => {
    wait(INSTALL_OFFER_WAIT_MS)
    render(<InstallPromptBanner />)
    expect(hint()).toBeTruthy()
  })

  it.each([
    ['Firefox, which never offers', ANDROID_FIREFOX],
    ['Edge', ANDROID_EDGE],
    ['Opera', ANDROID_OPERA],
    ['DuckDuckGo', ANDROID_DUCKDUCKGO],
  ])('shows in %s when no offer came, with the same body for every browser', (_, ua) => {
    useUserAgent(ua)
    render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(hint()).toBeTruthy()
    expect(screen.getByText(i18n.t('installPrompt.androidTitle'))).toBeTruthy()
  })

  it('Chrome: nothing when no offer came (an incognito tab, whose menu has no install item), and the Install card when one comes', () => {
    useUserAgent(ANDROID_CHROME)
    const { container } = render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS * 4)
    expect(container.innerHTML).toBe('')
    offerInstall()
    expect(installButton()).toBeTruthy()
    expect(hint()).toBeNull()
  })

  it.each([
    ['Samsung Internet, whose installs Play Protect blocks', ANDROID_SAMSUNG],
    ["an app's own browser, which can't install", ANDROID_IN_APP],
    ['an iPhone (its own hint covers it)', IPHONE_SAFARI],
    ['a desktop browser', DESKTOP_CHROME],
  ])('never shows on %s', (_, ua) => {
    useUserAgent(ua)
    const { container } = render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(container.innerHTML).toBe('')
  })

  it('Samsung Internet: nothing after the wait, and nothing when it offers either', () => {
    useUserAgent(ANDROID_SAMSUNG)
    const { container } = render(<InstallPromptBanner />)
    wait(1000)
    offerInstall()
    expect(container.innerHTML).toBe('')
    wait(INSTALL_OFFER_WAIT_MS)
    expect(container.innerHTML).toBe('')
    // An offer after the wait: still nothing.
    offerInstall()
    expect(container.innerHTML).toBe('')
    expect(installButton()).toBeNull()
  })

  it('never shows in the installed app', () => {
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
    const { container } = render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(container.innerHTML).toBe('')
  })

  it('never shows after Got it on an earlier visit', () => {
    localStorage.setItem(ANDROID_INSTALL_HINT_DISMISSED_KEY, '1')
    const { container } = render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(container.innerHTML).toBe('')
  })
})
