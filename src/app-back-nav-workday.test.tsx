// @vitest-environment happy-dom
//
// System back in workday mode (VITE_FEATURE_WORKDAY on; lib/back-nav.ts):
// a stop opened from the workday view goes back to that view, which goes
// back where it was opened from (History or Home), and the workday PDF
// picker closes first. With the flag off a workday view renders Home and
// counts as Home (covered by the depth table in App.tsx). Real screens;
// only signing, sync and the network are faked.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { saveSession, startWorkday } from './lib/storage'
import { levelOf } from './lib/back-nav'
import type { ParkingSession } from './types'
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
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: vi.fn(async () => ({ ok: true as const, deleted: 0 })),
}))
vi.mock('./lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  pdfPhotoRoles: () => ['sign', 'car'],
  downloadPdf: () => {},
}))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const WORKDAY = 'aaaaaaaa-1111-4111-8111-111111111111'
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)

function leg(id: string, index: number, over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id,
    arrived_at: new Date(Date.now() - (60 - index * 20) * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: `${index + 1} Stop St, Melbourne VIC` },
    sign_photo: null,
    car_photo: null,
    rules: '2P 8am-6pm',
    observations: [],
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    confidence: 'high',
    workday_id: WORKDAY,
    leg_index: index,
    ...over,
  }
}

const level = () => levelOf(window.history.state)
const settle = () => act(async () => {})
const press = () =>
  act(() => {
    window.history.back()
  })
const title = (name: string) => screen.queryAllByRole('heading', { name }).length > 0
const openStop = (n: number) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`Stop ${n}`) }))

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
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe('workday views and system back', () => {
  it('History, a past workday, one of its stops: back goes to the workday, History, then Home', async () => {
    const ended = new Date(Date.now() - 5 * 60_000).toISOString()
    saveSession(leg('l0', 0, { ended_at: ended }))
    saveSession(leg('l1', 1, { ended_at: ended }))
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('workday.history.row', { count: 2 })) }))
    await settle()
    expect(title(t('workday.view.title'))).toBe(true)
    expect(level()).toBe(2)
    openStop(2)
    await settle()
    expect(title(t('session.header'))).toBe(true)
    expect(level()).toBe(3)
    press()
    expect(title(t('workday.view.title'))).toBe(true)
    expect(level()).toBe(2)
    press()
    expect(title(t('history.header'))).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(document.getElementById('home-scan')).toBeTruthy()
    expect(level()).toBe(0)
  })

  it('the workday card on Home, a stop: back goes to the workday, then Home', async () => {
    saveSession(leg('l0', 0))
    startWorkday({ jurisdiction: 'VIC', current_session_id: 'l0', id: WORKDAY })
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Open this workday/ }))
    await settle()
    expect(title(t('workday.view.title'))).toBe(true)
    expect(level()).toBe(1)
    openStop(1)
    await settle()
    expect(title(t('session.header'))).toBe(true)
    expect(level()).toBe(2)
    press()
    expect(title(t('workday.view.title'))).toBe(true)
    press()
    expect(screen.getByRole('button', { name: /^Open this workday/ })).toBeTruthy()
    expect(level()).toBe(0)
  })

  it('[M5] a stop\'s Back reads ← Back (not "Back to history") and goes to the workday view, as a press does', async () => {
    const ended = new Date(Date.now() - 5 * 60_000).toISOString()
    saveSession(leg('l0', 0, { ended_at: ended }))
    saveSession(leg('l1', 1, { ended_at: ended }))
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('workday.history.row', { count: 2 })) }))
    await settle()
    openStop(2)
    await settle()
    expect(title(t('session.header'))).toBe(true)
    expect(screen.queryByRole('button', { name: t('common.backToHistory') })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('common.back') }))
    await settle()
    expect(title(t('workday.view.title'))).toBe(true)
    expect(level()).toBe(2)
  })

  it('the workday PDF picker closes on a press before the workday view moves', async () => {
    const ended = new Date(Date.now() - 5 * 60_000).toISOString()
    saveSession(leg('l0', 0, { ended_at: ended }))
    saveSession(leg('l1', 1, { ended_at: ended }))
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('workday.history.row', { count: 2 })) }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: t('workday.pdf.open') }))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(level()).toBe(3)
    press()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(title(t('workday.view.title'))).toBe(true)
    expect(level()).toBe(2)
  })
})
