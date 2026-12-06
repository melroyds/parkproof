// @vitest-environment happy-dom
//
// Where each screen starts (round 2, M4; lib/use-screen-scroll.ts), in the
// real App: a new screen at the top, so its Back is on screen; going back
// to a screen still in the back chain puts it where it was; a sheet opening
// or closing never moves the page. The live suite had found Settings and
// Privacy opening 375 px down on a Pixel 7, their Backs off screen.
//
// happy-dom moves scrollY on scrollTo but sends no scroll event, so the
// driver scrolling is scrollTo plus a scroll event the test sends. A press
// is history.back() (happy-dom runs popstate inside the call).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { notifyRecordsChanged, saveSession } from './lib/storage'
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
  mirrorSessionUpdateToCloud: vi.fn(),
}))
vi.mock('./lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  pdfPhotoRoles: () => ['sign', 'car'],
  downloadPdf: () => {},
}))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)

function record(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: new Date(Date.now() + 90 * 60_000).toISOString(),
    confidence: 'high',
    ...over,
  }
}
const ended = (over: Partial<ParkingSession> = {}) => record({ ended_at: new Date(Date.now() - 5 * 60_000).toISOString(), ...over })

const settle = () => act(async () => {})
const press = () =>
  act(() => {
    window.history.back()
  })
/** The driver scrolls the page. */
const driverScrolls = (y: number) =>
  act(() => {
    window.scrollTo(0, y)
    window.dispatchEvent(new Event('scroll'))
  })
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const openSettings = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.settings')}`) }))
const openHistory = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
const title = (name: string) => screen.queryAllByRole('heading', { name }).length > 0

function renderApp() {
  return render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  window.scrollTo(0, 0)
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe('[M4] a new screen starts at the top; back puts a screen where it was', () => {
  it('Home 375, Settings 200, Privacy: each opens at the top; presses put Settings and Home back where they were', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    driverScrolls(375)
    openSettings()
    await settle()
    expect(title(t('prefs.header'))).toBe(true)
    expect(window.scrollY).toBe(0)
    driverScrolls(200)
    click(t('prefs.privacyCta'))
    await settle()
    expect(title(t('privacy.header'))).toBe(true)
    expect(window.scrollY).toBe(0)
    press()
    expect(title(t('prefs.header'))).toBe(true)
    expect(window.scrollY).toBe(200)
    press()
    expect(document.getElementById('home-scan')).toBeTruthy()
    expect(window.scrollY).toBe(375)
  })

  it('the same through the on-screen Backs', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    driverScrolls(375)
    openSettings()
    await settle()
    driverScrolls(200)
    click(t('prefs.privacyCta'))
    await settle()
    expect(window.scrollY).toBe(0)
    click(t('common.back'))
    await settle()
    expect(title(t('prefs.header'))).toBe(true)
    expect(window.scrollY).toBe(200)
    click(t('common.back'))
    await settle()
    expect(window.scrollY).toBe(375)
  })

  it('History scrolled to an old record, the record, back: History where it was; Home, then History again: the top', async () => {
    for (let i = 0; i < 12; i++) {
      saveSession(ended({ id: `rec-${i}`, location: { lat: -37.81, lng: 144.96, address: `${i + 1} Queen St` } }))
    }
    renderApp()
    await settle()
    openHistory()
    await settle()
    expect(window.scrollY).toBe(0)
    driverScrolls(900)
    fireEvent.click(screen.getByRole('button', { name: /(?:^|\D)12 Queen St/ }))
    await settle()
    expect(title(t('session.header'))).toBe(true)
    expect(window.scrollY).toBe(0)
    press()
    expect(title(t('history.header'))).toBe(true)
    expect(window.scrollY).toBe(900)
    press()
    expect(document.getElementById('home-scan')).toBeTruthy()
    openHistory()
    await settle()
    expect(window.scrollY).toBe(0)
  })

  it('a record at 300: the share sheet opens and closes, by a press and by Escape, without moving the page', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    openHistory()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /12 King St/ }))
    await settle()
    driverScrolls(300)
    const scrollTo = vi.spyOn(window, 'scrollTo')
    click(t('share.action'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(window.scrollY).toBe(300)
    press()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.scrollY).toBe(300)
    click(t('share.action'))
    await settle()
    fireEvent.keyDown(window, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.scrollY).toBe(300)
    // A records change on the same screen moves nothing either.
    act(() => notifyRecordsChanged())
    await settle()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it("Home's hero illustration keeps its space while it decodes: its width and height are the PNG's own", async () => {
    // A remounted <img> is 0 px tall until it decodes, so without these the
    // page is shorter when App puts Home back where it was, and the browser
    // clamps the position (found in Chromium: Home 108 px down came back at 0).
    // Vitest runs from the project root; node:fs through a dynamic import, so the browser tsconfig needs no Node types.
    const fs = (await import('node:fs' as string)) as { readFileSync: (p: string) => Uint8Array }
    const png = fs.readFileSync('public/hero-illustration.png')
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
    const size = { width: view.getUint32(16), height: view.getUint32(20) }
    saveSession(ended())
    renderApp()
    await settle()
    const hero = document.querySelector<HTMLImageElement>('img[src$="hero-illustration.png"]')
    expect(hero).not.toBeNull()
    expect({ width: Number(hero!.getAttribute('width')), height: Number(hero!.getAttribute('height')) }).toEqual(size)
  })

  it('[M5] Home at 375, the card\'s record, a press: Home where it was', async () => {
    saveSession(record())
    renderApp()
    await settle()
    driverScrolls(375)
    fireEvent.click(screen.getByRole('button', { name: /^Active parking record at / }))
    await settle()
    expect(title(t('session.header'))).toBe(true)
    expect(window.scrollY).toBe(0)
    press()
    expect(document.getElementById('home-scan')).toBeTruthy()
    expect(window.scrollY).toBe(375)
  })
})
