// @vitest-environment happy-dom
//
// The Android menu hint on Home (InstallPromptBanner). When an Android
// browser gives no install offer (Chrome holds `beforeinstallprompt` back
// until it judges the site used enough), a card points at the browser's
// menu a few seconds after startup. The browser's own offer wins: one that
// comes within the wait shows instead, and one that comes later replaces
// the hint, so the two never show together. Never on an iPhone (the iPhone
// hint covers it), on a desktop, in the installed app, after Got it, or
// after an offer this visit. The wait runs on fake timers, started before
// each listenForInstallOffer, as main.tsx starts it before the first render.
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
  useUserAgent(ANDROID_CHROME)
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
    ['an iPhone (its own hint covers it)', IPHONE_SAFARI],
    ['a desktop browser', DESKTOP_CHROME],
  ])('never shows on %s', (_, ua) => {
    useUserAgent(ua)
    const { container } = render(<InstallPromptBanner />)
    wait(INSTALL_OFFER_WAIT_MS)
    expect(container.innerHTML).toBe('')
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
