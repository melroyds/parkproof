// @vitest-environment happy-dom
//
// The evidence file check in the real App (design audit F31). /verify's
// button opens /app/?check=open: a first-time reader, a council officer say,
// lands straight on the check, with no welcome screen, no records and no
// sign-in in the way, and system back follows the deep-link rules
// (lib/back-nav.ts): nothing is pushed at load, so a press before the first
// tap goes back to /verify; after a tap, back goes to ParkProof's Home. From
// About, the check's Back goes back to About.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { levelOf } from './lib/back-nav'
import { fileCheckLink } from './lib/deep-link'
import { LANDING_SCAN_ID } from './lib/focus-targets'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { saveSession } from './lib/storage'
import type { ParkingSession } from './types'
import App from './App'

vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  scheduleDepartureCatchUp: vi.fn(() => () => {}),
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
}))
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  installPushRegistrationRefresh: () => () => {},
}))

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)
const SIGNED_OUT: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

function renderApp() {
  return render(
    <AuthContext.Provider value={SIGNED_OUT}>
      <App />
    </AuthContext.Provider>,
  )
}

const settle = () => act(async () => {})
const press = () =>
  act(() => {
    window.history.back()
  })
const tapPage = () => fireEvent.click(document.body)
const level = () => levelOf(window.history.state)
const onCheck = () => screen.queryByRole('heading', { level: 1, name: t('fileCheck.title') }) !== null
/** The first-visit landing's headline (landing.heroTitle, its last word in an accent span). */
const LANDING_HEADLINE = 'Parking made simple.'

function record(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 60 * 60_000).toISOString(),
    ended_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: null,
    confidence: 'high',
    ...over,
  }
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
  delete (navigator as { userActivation?: unknown }).userActivation
  vi.restoreAllMocks()
})

describe("/verify's button: /app/?check=open", () => {
  it('is the link the app makes, and opens nothing else', () => {
    expect(fileCheckLink()).toBe(`${import.meta.env.BASE_URL}?check=open`)
  })

  it('a first visit opens straight on the check: no welcome screen, nothing pushed, the address cleaned, focus left alone', async () => {
    const ua = { isActive: false }
    Object.defineProperty(navigator, 'userActivation', { value: ua, configurable: true })
    window.history.replaceState({}, '', '/app/?check=open')
    const start = window.history.length
    renderApp()
    await settle()
    expect(onCheck()).toBe(true)
    // Not the first-visit landing.
    expect(document.getElementById(LANDING_SCAN_ID)).toBeNull()
    expect(screen.queryByRole('heading', { name: LANDING_HEADLINE })).toBeNull()
    expect(window.location.search).toBe('')
    expect(window.history.length).toBe(start)
    expect(window.history.state).toEqual({ parkproofBack: 0 })
    // A page load leaves focus to the browser: a screen reader starts at the top.
    expect(document.activeElement).toBe(document.body)
    expect(screen.getByRole('button', { name: t('common.backToHome') })).toBeTruthy()
    // The first tap pays the level the link owed; then a press goes to ParkProof's Home.
    ua.isActive = true
    tapPage()
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(onCheck()).toBe(false)
    expect(level()).toBe(0)
    expect(document.getElementById(LANDING_SCAN_ID)).not.toBeNull()
    expect(screen.getByRole('heading', { name: LANDING_HEADLINE })).toBeTruthy()
  })

  it('a driver with records lands on the check too, and its Back goes Home', async () => {
    saveSession(record())
    window.history.replaceState({}, '', '/app/?check=open')
    renderApp()
    await settle()
    expect(onCheck()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: t('common.backToHome') }))
    await settle()
    expect(onCheck()).toBe(false)
    expect(document.getElementById('home-scan')).not.toBeNull()
  })

  it('a file that is not an evidence file says so in the app, as it does on its own', async () => {
    window.history.replaceState({}, '', '/app/?check=open')
    renderApp()
    await settle()
    const input = screen.getByTestId('evidence-file-input')
    fireEvent.change(input, { target: { files: [new File(['{"not": "a record"}'], 'other.json', { type: 'application/json' })] } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('fileCheck.unreadable')))
  })
})

describe('from About', () => {
  it('About leads to the check; its Back and a press go back to About, then Home', async () => {
    saveSession(record())
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: t('common.about') }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: t('fileCheck.title') }))
    await settle()
    expect(onCheck()).toBe(true)
    expect(level()).toBe(2)
    expect(screen.getByRole('button', { name: t('common.back') })).toBeTruthy()
    press()
    await settle()
    expect(screen.getByRole('heading', { name: t('about.title') })).toBeTruthy()
    expect(level()).toBe(1)
    // The same through the on-screen Back.
    fireEvent.click(screen.getByRole('button', { name: t('fileCheck.title') }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: t('common.back') }))
    await settle()
    expect(screen.getByRole('heading', { name: t('about.title') })).toBeTruthy()
    press()
    await settle()
    expect(document.getElementById('home-scan')).not.toBeNull()
    expect(level()).toBe(0)
  })
})
