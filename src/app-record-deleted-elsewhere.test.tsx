// @vitest-environment happy-dom
//
// A record deleted on another device goes from this one at the next sync,
// or when the server refuses its upload (lib/record-removal.ts; the owner's
// test step C11, XDEL-1). If it is on screen, App leaves it for History the
// way it does after a delete here: its record screen, an appeal letter for
// it, the reminder screen after saving it. A sheet open for it (I've left,
// Share) closes. Any other screen stays, and so does another record's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { removeRecordDeletedElsewhere } from './lib/record-removal'
import { getSession, saveSession } from './lib/storage'
import type { ParkingSession } from './types'
import en from './locales/en.json'
import App from './App'

const mocks = vi.hoisted(() => ({
  cancelPushReminders: vi.fn(async () => ({ ok: true as const, deleted: 0 })),
  cancelInTabReminders: vi.fn(() => 0),
}))

vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  signNewRecord: vi.fn(),
  scheduleDepartureCatchUp: vi.fn(() => () => {}),
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: mocks.cancelPushReminders,
}))
vi.mock('./lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/notifications')>()),
  cancelInTabReminders: mocks.cancelInTabReminders,
}))
// The record screen warms the PDF chunk on mount; keep jsPDF out of the test.
vi.mock('./lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadPdf: () => {} }))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('./components/LandingFeatures', () => ({
  default: ({ onScanCta }: { onScanCta: () => void }) => <button onClick={onScanCta}>Fake start scan</button>,
}))
vi.mock('./components/AppealFlow', () => ({ default: () => <p>Fake appeal</p> }))
// The no-sign path to the reminder screen: "No sign here", then Save.
vi.mock('./components/SignScanner', () => ({
  default: (p: { onNoSignScan: (coords: { lat: number; lng: number } | null, photo: null, meta: null) => void }) => (
    <button onClick={() => p.onNoSignScan({ lat: -37.81, lng: 144.96 }, null, null)}>Fake no sign</button>
  ),
}))
vi.mock('./components/SessionLogger', () => ({
  default: (p: { onComplete: (s: ParkingSession) => void }) => (
    <button
      onClick={() =>
        p.onComplete({
          id: 'saved-1',
          arrived_at: new Date().toISOString(),
          location: { lat: -37.81, lng: 144.96, address: '1 Test St' },
          sign_photo: null,
          car_photo: null,
          rules: '',
          observations: [],
          expires_at: null,
          confidence: 'low',
          no_sign: true,
        })
      }
    >
      Fake save
    </button>
  ),
}))
vi.mock('./components/ReminderOptions', () => ({ default: () => <p>Fake reminders</p> }))

const AUTH: AuthContextValue = {
  user: null,
  loading: false,
  configured: false,
  refresh: async () => {},
  signOut: () => {},
}

function renderApp() {
  return render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
}

function record(id: string, over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id,
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: new Date(Date.now() + 90 * 60_000).toISOString(),
    confidence: 'high',
    ...over,
  }
}

const historyHeading = () => screen.queryByRole('heading', { name: en.history.header })

/** What a sync does when the server says the record was deleted on another device. */
function deletedElsewhere(id: string) {
  act(() => {
    expect(removeRecordDeletedElsewhere(id)).toBe(true)
  })
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  for (const m of Object.values(mocks)) m.mockClear()
})

afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
})

describe('a record deleted on another device, on screen here', () => {
  it('its record screen leaves for History, as after a delete here', () => {
    saveSession(record('rec-1'))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp()
    expect(screen.getByRole('button', { name: en.session.deleteSession })).toBeTruthy()

    deletedElsewhere('rec-1')

    expect(getSession('rec-1')).toBeUndefined()
    expect(historyHeading()).toBeTruthy()
    expect(screen.queryByRole('button', { name: en.session.deleteSession })).toBeNull()
  })

  it("another record's screen stays where it is", () => {
    saveSession(record('rec-1'))
    saveSession(record('rec-2'))
    window.history.replaceState({}, '', '/app/?session=rec-2')
    renderApp()

    deletedElsewhere('rec-1')

    expect(historyHeading()).toBeNull()
    expect(screen.getByRole('button', { name: en.session.deleteSession })).toBeTruthy()
    expect(getSession('rec-2')).toBeDefined()
  })

  it('an appeal letter drafted from it leaves for History', () => {
    saveSession(record('rec-1'))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: en.session.draftAppeal }))
    expect(screen.getByText('Fake appeal')).toBeTruthy()

    deletedElsewhere('rec-1')

    expect(screen.queryByText('Fake appeal')).toBeNull()
    expect(historyHeading()).toBeTruthy()
  })

  it('the reminder screen after saving it leaves for History', async () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake no sign' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    // The save prepares the record (chain key, photo hashes) first.
    expect(await screen.findByText('Fake reminders')).toBeTruthy()

    deletedElsewhere('saved-1')

    expect(screen.queryByText('Fake reminders')).toBeNull()
    expect(historyHeading()).toBeTruthy()
  })

  it("the I've left sheet over Home's card closes, and the card goes", () => {
    saveSession(record('rec-1'))
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    deletedElsewhere('rec-1')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(en.active.currentlyParked)).toBeNull()
    // Home stays Home.
    expect(historyHeading()).toBeNull()
  })

  it("the Share sheet over Home's card closes", () => {
    saveSession(record('rec-1'))
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: en.share.action }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    deletedElsewhere('rec-1')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(historyHeading()).toBeNull()
  })

  it('a sheet open for another record stays open', () => {
    saveSession(record('rec-1'))
    saveSession(record('rec-2', { expires_at: new Date(Date.now() - 24 * 3600_000).toISOString() }))
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))

    deletedElsewhere('rec-2')

    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})
