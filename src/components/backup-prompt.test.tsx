// @vitest-environment happy-dom
//
// The one-time backup prompt (build spec T2, item 12): after the first
// signed photo, once, add to Home Screen or sign in to back up, with the
// reason for the driver's browser (design audit F37). Never for a driver
// who is signed in or uses the Home Screen app, never before a photo is
// signed, and never twice. It counts as shown only once the driver closed
// it or acted on it (round 2, M2). Rendered on its own here, with no system
// back running, it opens at once; when it may open in the app is covered in
// lib/use-back-nav.test.tsx and the app-back-nav tests.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { BACKUP_PROMPT_KEY, backupPromptShown, shouldOfferBackup } from '../lib/backup-prompt'
import { saveSession, setArrivalSignature } from '../lib/storage'
import { clickOn } from '../lib/test-support/click-on'
import { listenForInstallOffer, resetInstallOfferForTests } from '../lib/install-offer'
import type { ParkingSession, SignatureBundle } from '../types'
import BackupPrompt from './BackupPrompt'
import Icon from './Icon'

function record(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-backup',
    arrived_at: '2026-11-08T01:00:00.000Z',
    location: null,
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: null,
    confidence: 'high',
    photos: [{ role: 'sign', sha256: 'a'.repeat(64), captured_at: '2026-11-08T01:00:00.000Z', source: 'camera_input' }],
    ...overrides,
  }
}

const LINK0: SignatureBundle = {
  schema: 'parkproof-evidence-v2',
  signed_at: '2026-11-08T01:00:05.000Z',
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'alias/parkproof-evidence-signing',
  canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v2', sign_photo_sha256: 'a'.repeat(64) }),
  signature_base64: 'MEUCIQ',
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  localStorage.clear()
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    configurable: true,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('shouldOfferBackup', () => {
  const signed = record({ signature: LINK0 })
  it('only after a photo is inside a stored signature', () => {
    expect(shouldOfferBackup({ sessions: [record()], signedIn: false, standalone: false, shown: false })).toBe(false)
    expect(shouldOfferBackup({ sessions: [signed], signedIn: false, standalone: false, shown: false })).toBe(true)
  })
  it('never when signed in, opened from the Home Screen, or shown before', () => {
    expect(shouldOfferBackup({ sessions: [signed], signedIn: true, standalone: false, shown: false })).toBe(false)
    expect(shouldOfferBackup({ sessions: [signed], signedIn: false, standalone: true, shown: false })).toBe(false)
    expect(shouldOfferBackup({ sessions: [signed], signedIn: false, standalone: false, shown: true })).toBe(false)
  })
})

describe('BackupPrompt', () => {
  it('appears when the first photo gets signed, with the 7-day reason; it counts as shown only once Not now closes it', () => {
    saveSession(record())
    const onSignIn = vi.fn()
    const first = render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={onSignIn} />)
    expect(screen.queryByRole('dialog')).toBeNull()

    // Link 0 lands in the background: the prompt follows the records-changed event.
    act(() => {
      setArrivalSignature('rec-backup', LINK0)
    })
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByText(i18n.t('backupPrompt.title'))).toBeTruthy()
    // Not Safari here, so no Safari: the records are in this browser only (design audit F37).
    expect(screen.getByText(i18n.t('backupPrompt.bodyOther'))).toBeTruthy()
    expect(dialog.textContent).not.toMatch(/Safari/)
    // On screen is not seen yet: only the driver's own close counts.
    expect(backupPromptShown()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backupPromptShown()).toBe(true)
    expect(localStorage.getItem(BACKUP_PROMPT_KEY)).toBe('1')
    first.unmount()

    // Another screen, later: never again.
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={onSignIn} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['Sign in to back up', () => fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.signIn') }))],
    ['a tap outside, a second after it opened', () => clickOn(screen.getByRole('dialog'))],
  ])('%s closes it and counts it as shown', (_name, closeIt) => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    now.mockReturnValue(1_000_000 + 1500)
    closeIt()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backupPromptShown()).toBe(true)
  })

  it('closing it when what had focus as it opened has gone (a record ended in another tab took it) gives focus to returnFocus', () => {
    saveSession(record())
    const opener = document.createElement('button')
    const fallback = document.createElement('button')
    document.body.append(opener, fallback)
    opener.focus()
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} returnFocus={() => fallback} />)
    act(() => {
      setArrivalSignature('rec-backup', LINK0)
    })
    expect(screen.getByRole('dialog')).toBeTruthy()
    opener.remove()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(fallback)
    fallback.remove()
  })

  // How it usually opens: just after Done or a Back, whose button left with
  // its screen, so focus is on the page.
  it.each([
    ['Not now', () => fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ])('opened with focus on the page: %s gives focus to returnFocus, without scrolling the page', (_name, closeIt) => {
    saveSession(record({ signature: LINK0 }))
    const target = document.createElement('button')
    document.body.append(target)
    expect(document.activeElement).toBe(document.body)
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} returnFocus={() => target} />)
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    closeIt()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(target)
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    target.remove()
  })

  // A browser moves focus itself once a mousedown has been handled, to what
  // was pressed: the backdrop can't take it, so focus would go to the page,
  // and the prompt closing on the click would give it back from there.
  // happy-dom doesn't move it, so this checks that the prompt stops it
  // (fireEvent returns false when the default was prevented).
  it('a tap outside: focus goes to returnFocus, and the browser is stopped from taking it to the page', () => {
    saveSession(record({ signature: LINK0 }))
    const target = document.createElement('button')
    document.body.append(target)
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} returnFocus={() => target} />)
    // On the card itself nothing is stopped, and nothing closes.
    expect(clickOn(screen.getByText(i18n.t('backupPrompt.bodyOther')))).toBe(true)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(clickOn(screen.getByRole('dialog'))).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(target)
    target.remove()
  })

  it('opened over a control that is still there: closing it gives focus back to that control, not to returnFocus', () => {
    saveSession(record())
    const opener = document.createElement('button')
    const other = document.createElement('button')
    document.body.append(opener, other)
    opener.focus()
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} returnFocus={() => other} />)
    act(() => {
      setArrivalSignature('rec-backup', LINK0)
    })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    opener.remove()
    other.remove()
  })

  it('[R2-A58] a tap outside straight after it opened (meant for the screen below) closes it without counting it as shown', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    saveSession(record({ signature: LINK0 }))
    const first = render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    now.mockReturnValue(1_000_000 + 100)
    clickOn(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backupPromptShown()).toBe(false)
    first.unmount()
    // The next calm screen offers it again.
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('gone without the driver closing it (the screen changed under it): not counted as shown, so it comes back', () => {
    saveSession(record({ signature: LINK0 }))
    const first = render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    first.unmount()
    expect(backupPromptShown()).toBe(false)
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('"Sign in to back up" goes to sign-in; without sign-in set up, only the Home Screen advice shows', () => {
    saveSession(record({ signature: LINK0 }))
    const onSignIn = vi.fn()
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={onSignIn} />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.signIn') }))
    expect(onSignIn).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()

    localStorage.removeItem(BACKUP_PROMPT_KEY)
    render(<BackupPrompt enabled signedIn={false} canSignIn={false} onSignIn={onSignIn} />)
    expect(screen.queryByRole('button', { name: i18n.t('backupPrompt.signIn') })).toBeNull()
    expect(screen.getByText(i18n.t('backupPrompt.homeScreenOther'))).toBeTruthy()
  })

  it('Escape closes it; it waits while sign-in is resolving and never shows to a signed-in driver', () => {
    saveSession(record({ signature: LINK0 }))
    const { rerender } = render(<BackupPrompt enabled={false} signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backupPromptShown()).toBe(false)
    rerender(<BackupPrompt enabled signedIn canSignIn onSignIn={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backupPromptShown()).toBe(false)
    rerender(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('on an iPhone it explains Share, then Add to Home Screen', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    )
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByText(i18n.t('backupPrompt.homeScreenIos'))).toBeTruthy()
  })

  // The Home Screen line on Android (R2-A50, R2-A54): the install hint's own
  // text, so Home never gives two instructions for one action; none where
  // the install can't work.
  const ANDROID_CHROME =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36'
  const homeScreenLines = () =>
    [
      i18n.t('backupPrompt.homeScreenIos'),
      i18n.t('backupPrompt.homeScreenOther'),
      i18n.t('installPrompt.androidBody'),
    ].filter((text) => screen.queryByText(text) !== null)

  it.each([
    ['Chrome on Android', ANDROID_CHROME],
    ['Firefox on Android', 'Mozilla/5.0 (Android 16; Mobile; rv:155.0) Gecko/155.0 Firefox/155.0'],
  ])('%s: the install hint\'s own instruction', (_name, ua) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(homeScreenLines()).toEqual([i18n.t('installPrompt.androidBody')])
  })

  it.each([
    [
      'Samsung Internet (Play Protect blocks the install)',
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36',
    ],
    [
      "an app's own browser (it can't install)",
      'Mozilla/5.0 (Linux; Android 16; Pixel 7 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/148.0.0.0 Mobile Safari/537.36',
    ],
  ])('%s: no Home Screen line; the body, Sign in and Not now stay', (_name, ua) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(homeScreenLines()).toEqual([])
    expect(screen.getByText(i18n.t('backupPrompt.bodyOther'))).toBeTruthy()
    expect(screen.getByRole('dialog').textContent).not.toMatch(/Safari/)
    expect(screen.getByRole('button', { name: i18n.t('backupPrompt.signIn') })).toBeTruthy()
    expect(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') })).toBeTruthy()
  })

  it('on a desktop browser it keeps the general Home Screen line', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    )
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn onSignIn={() => {}} />)
    expect(homeScreenLines()).toEqual([i18n.t('backupPrompt.homeScreenOther')])
  })
})

// Design audit F37: the prompt warned about Safari on Android and computers
// too, under a warning sign, and its only button was Sign in, for what
// adding ParkProof to the Home Screen solves.
describe('BackupPrompt for the driver\'s browser', () => {
  const IPHONE_SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const IPHONE_CHROME =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/148.0.0.0 Mobile/15E148 Safari/604.1'
  const ANDROID =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36'
  const DESKTOP =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36'

  function open(ua: string, canSignIn = true) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
    saveSession(record({ signature: LINK0 }))
    render(<BackupPrompt enabled signedIn={false} canSignIn={canSignIn} onSignIn={() => {}} />)
    return screen.getByRole('dialog')
  }

  it('Safari on an iPhone: Safari can clear the records if ParkProof is not opened for a while, with no number of days', () => {
    const dialog = open(IPHONE_SAFARI)
    expect(screen.getByText(i18n.t('backupPrompt.bodySafari'))).toBeTruthy()
    expect(i18n.t('backupPrompt.bodySafari')).toMatch(/Safari/)
    expect(dialog.textContent).not.toMatch(/7 days/)
    // Its two ways: the Home Screen, and signing in.
    expect(screen.getByText(i18n.t('backupPrompt.homeScreenIos'))).toBeTruthy()
    expect(screen.getByRole('button', { name: i18n.t('backupPrompt.signIn') })).toBeTruthy()
    expect(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') })).toBeTruthy()
  })

  it.each([
    ['Chrome on an iPhone', IPHONE_CHROME],
    ['Chrome on Android', ANDROID],
    ['a computer', DESKTOP],
  ])('%s: no Safari in what it says', (_name, ua) => {
    const dialog = open(ua)
    expect(screen.getByText(i18n.t('backupPrompt.bodyOther'))).toBeTruthy()
    expect(screen.queryByText(i18n.t('backupPrompt.bodySafari'))).toBeNull()
    // The body is the one line that gives the reason: it names no Safari.
    expect(document.getElementById('backup-body')?.textContent).not.toMatch(/Safari/)
    if (ua !== IPHONE_CHROME) expect(dialog.textContent).not.toMatch(/Safari/)
  })

  it('carries a photo, not a warning sign', () => {
    const dialog = open(ANDROID)
    const drawn = (name: Parameters<typeof Icon>[0]['name']) => {
      const holder = document.createElement('div')
      const view = render(<Icon name={name} className="w-5 h-5" />, { container: holder })
      const svg = holder.querySelector('svg')!.innerHTML
      view.unmount()
      return svg
    }
    const icon = dialog.querySelector('svg')!.innerHTML
    expect(icon).toBe(drawn('gallery'))
    expect(icon).not.toBe(drawn('warning'))
  })

  describe('where the browser offers the install (Chrome on Android)', () => {
    let stop: () => void
    let outcome: 'accepted' | 'dismissed'
    let prompt: ReturnType<typeof vi.fn>
    beforeEach(() => {
      resetInstallOfferForTests()
      stop = listenForInstallOffer(window)
      outcome = 'dismissed'
      prompt = vi.fn(async () => {})
    })
    afterEach(() => {
      stop()
      resetInstallOfferForTests()
    })
    function offerInstall() {
      const event = new Event('beforeinstallprompt', { cancelable: true })
      // userChoice is read when the driver answers, so each test sets its outcome first.
      Object.assign(event, { platforms: ['web'], prompt })
      Object.defineProperty(event, 'userChoice', { get: () => Promise.resolve({ outcome }) })
      act(() => {
        window.dispatchEvent(event)
      })
    }

    it('adding to the Home Screen is a button that opens the browser\'s own dialog, in place of the menu line', async () => {
      offerInstall()
      open(ANDROID)
      expect(screen.queryByText(i18n.t('installPrompt.androidBody'))).toBeNull()
      outcome = 'accepted'
      fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.addToHomeScreen') }))
      expect(prompt).toHaveBeenCalledTimes(1)
      // Installed: the prompt has done its job, and counts as seen.
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(backupPromptShown()).toBe(true)
    })

    it('declined: the prompt stays, the menu line comes back, and focus goes to Sign in', async () => {
      offerInstall()
      open(ANDROID)
      const add = screen.getByRole('button', { name: i18n.t('backupPrompt.addToHomeScreen') })
      add.focus()
      fireEvent.click(add)
      await waitFor(() => expect(screen.queryByRole('button', { name: i18n.t('backupPrompt.addToHomeScreen') })).toBeNull())
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByText(i18n.t('installPrompt.androidBody'))).toBeTruthy()
      expect(backupPromptShown()).toBe(false)
      expect(document.activeElement).toBe(screen.getByRole('button', { name: i18n.t('backupPrompt.signIn') }))
    })

    it('a second tap while the browser\'s dialog is open asks it nothing more, and the button keeps focus', async () => {
      let answer!: () => void
      prompt = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
      offerInstall()
      open(ANDROID)
      const add = screen.getByRole('button', { name: i18n.t('backupPrompt.addToHomeScreen') }) as HTMLButtonElement
      add.focus()
      fireEvent.click(add)
      fireEvent.click(add)
      expect(prompt).toHaveBeenCalledTimes(1)
      expect(add.disabled).toBe(false)
      expect(add.getAttribute('aria-disabled')).toBe('true')
      expect(document.activeElement).toBe(add)
      await act(async () => answer())
    })
  })
})
