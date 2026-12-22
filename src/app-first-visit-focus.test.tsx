// @vitest-environment happy-dom
//
// Home's sheets give focus to the landing's scan button when closing them
// leaves a first visit behind (accessibility). With no record saved, Home
// shows the landing (LandingFeatures) instead of its own scan button. A
// sheet over Home can close onto it: the only record was deleted in another
// tab while the sheet was open, or a workday that never had a stop ended.
// The control that opened the sheet has gone by then, and focus goes to
// "Check a parking sign" instead of dropping to the page. The landing is
// the real one here; the other App tests stub it. Each tap focuses its
// button first, as a tap does in Chrome on Android.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { HOME_SCAN_ID, LANDING_SCAN_ID } from './lib/focus-targets'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { getActiveWorkday, saveSession, startWorkday } from './lib/storage'
import type { ParkingSession, SignatureBundle } from './types'
import App from './App'

vi.mock('./lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/features')>()),
  isWorkdayEnabled: () => true,
}))
vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  installPushRegistrationRefresh: () => () => {},
}))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const SESSIONS_KEY = 'parkproof.sessions.v1'
const t = (key: string) => i18n.t(key)

/** The driver's only record, parked now. */
function onlyRecord(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: null,
    car_photo: null,
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    expires_at: new Date(Date.now() + 90 * 60_000).toISOString(),
    confidence: 'high',
    ...over,
  }
}

/** Link 0 with a photo inside it: the backup prompt becomes due (lib/backup-prompt.ts). */
const SIGNED_LINK0: SignatureBundle = {
  schema: 'parkproof-evidence-v1',
  signed_at: new Date(Date.now() - 25 * 60_000).toISOString(),
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'alias/parkproof-evidence-signing',
  canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
  signature_base64: 'MEUCIQ',
}

const settle = () => act(async () => {})
/** A tap, focusing the button first as Chrome on Android does. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

async function renderHome() {
  render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
  await settle()
  expect(document.getElementById(LANDING_SCAN_ID)).toBeNull()
}

/** Another tab deletes the only record: this tab hears it as a storage event, and Home turns into the landing. */
function deletedInAnotherTab() {
  act(() => {
    localStorage.setItem(SESSIONS_KEY, '[]')
    window.dispatchEvent(new StorageEvent('storage', { key: SESSIONS_KEY }))
  })
}

/** No sheet is open, Home shows the landing, and focus is on its scan button. */
function expectFocusOnLandingScan() {
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.getElementById(HOME_SCAN_ID)).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t('landing.cta') }))
  expect(document.activeElement?.id).toBe(LANDING_SCAN_ID)
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe("Home's sheets close onto the landing's scan button on a first visit", () => {
  it('the share sheet: the only record deleted in another tab, then Cancel', async () => {
    saveSession(onlyRecord())
    await renderHome()
    tap(screen.getByRole('button', { name: t('share.action') }))
    const sheet = screen.getByRole('dialog', { name: t('share.action') })
    deletedInAnotherTab()
    expect(screen.queryByRole('button', { name: t('active.iveLeftAria') })).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: t('common.cancel') }))
    expectFocusOnLandingScan()
  })

  it("I've left on the card: the only record deleted in another tab, then Cancel", async () => {
    saveSession(onlyRecord())
    await renderHome()
    tap(screen.getByRole('button', { name: t('active.iveLeftAria') }))
    expect(screen.getByRole('dialog').textContent).toContain(t('departure.confirm'))
    deletedInAnotherTab()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('common.cancel') }))
    expectFocusOnLandingScan()
  })

  it('the backup prompt: the only record deleted in another tab closes it', async () => {
    saveSession(onlyRecord({ signature: SIGNED_LINK0 }))
    await renderHome()
    // The prompt opens at the end of a tap that comes back to Home.
    tap(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
    await settle()
    tap(screen.getByRole('button', { name: t('common.backToHome') }))
    await settle()
    expect(screen.getByRole('dialog', { name: t('backupPrompt.title') })).toBeTruthy()
    deletedInAnotherTab()
    await settle()
    expectFocusOnLandingScan()
  })

  it('End workday on the card, for a workday with no stop yet: ending it', async () => {
    startWorkday({ jurisdiction: 'VIC' })
    await renderHome()
    tap(screen.getByRole('button', { name: t('workday.card.end') }))
    const dialog = screen.getByRole('dialog', { name: t('workday.end.title') })
    fireEvent.click(within(dialog).getByRole('button', { name: t('workday.card.end') }))
    expect(getActiveWorkday()).toBeNull()
    expectFocusOnLandingScan()
  })
})
