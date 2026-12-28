// @vitest-environment happy-dom
//
// The error screen after a sign reading fails (design audit F13). An outage
// or a timeout isn't the driver's photo: Try again sends the same photo
// again, and says so, with no trip back to the camera. A photo that is the
// trouble (its sign unreadable, the file too big or the wrong kind) still
// needs a new one, so Try again opens the camera, as before. Offline, the
// screen stays "You're offline"; a tap there is one more try through the
// same path, and nothing waits to send itself once the connection is back.
// A retry the driver goes back from is dropped, like any reading (readSeq).
// The scanner and the result are stand-ins that expose App's callbacks, as
// in app-back-nav-scan.test.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { ApiError } from './lib/api'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { saveSession } from './lib/storage'
import BackButton from './components/ui/BackButton'
import type { ParkingRules, ParkingSession } from './types'
import App from './App'

const mocks = vi.hoisted(() => ({
  translateSign: vi.fn<(...args: unknown[]) => Promise<ParkingRules>>(async () => {
    throw new Error('set per test')
  }),
  refreshInterpretation: vi.fn<(...args: unknown[]) => Promise<ParkingRules>>(async () => {
    throw new Error('set per test')
  }),
  reuse: { session: null as ParkingSession | null },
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
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
}))
vi.mock('./lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/claude')>()),
  translateSign: mocks.translateSign,
  refreshInterpretation: mocks.refreshInterpretation,
}))
vi.mock('./lib/geocode', () => ({ reverseGeocode: async () => null, forwardGeocode: async () => null }))
vi.mock('./components/SignScanner', () => ({
  default: (p: {
    onCapture: (dataUrl: string, mediaType: string, coords: { lat: number; lng: number } | null, meta?: unknown) => void
    onReuseSession: (s: ParkingSession) => void
    onCancel: () => void
  }) => (
    <div>
      <BackButton onClick={p.onCancel}>Fake scanner back</BackButton>
      <h1>Fake scanner</h1>
      <button
        onClick={() =>
          p.onCapture(PHOTO, 'image/jpeg', COORDS, { captured_at: '2026-12-28T01:00:00.000Z', source: 'camera_input' })
        }
      >
        Fake capture
      </button>
      <button onClick={() => p.onReuseSession(mocks.reuse.session!)}>Fake re-check</button>
    </div>
  ),
}))
vi.mock('./components/ParkingResult', () => ({
  default: () => <h1>Fake result</h1>,
}))

const PHOTO = 'data:image/jpeg;base64,' + btoa('sign-bytes')
const COORDS = { lat: -37.81, lng: 144.96 }
const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const READING: ParkingRules = {
  rules: '2P Mon-Fri 8am-6pm',
  observations: [],
  can_park_now: true,
  until: null,
  duration_minutes: 120,
  confidence: 'high',
  clarification: null,
}

/** A returning driver's ended record, so Home has its scan button, and the record a re-check reads. */
const RECORD: ParkingSession = {
  id: 'old-1',
  arrived_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
  ended_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
  sign_photo: 'data:image/jpeg;base64,' + btoa('old-sign'),
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: null,
  confidence: 'high',
}

const t = (key: string) => i18n.t(key)
const settle = () => act(async () => {})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const showing = (heading: string) => screen.queryAllByRole('heading', { name: heading }).length > 0
const onHome = () => !!document.getElementById('home-scan')
let online = true

async function scanAndFail(err: unknown) {
  mocks.translateSign.mockRejectedValueOnce(err)
  render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
  await settle()
  fireEvent.click(document.getElementById('home-scan')!)
  await settle()
  click('Fake capture')
  await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''))
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  mocks.translateSign.mockReset()
  mocks.refreshInterpretation.mockReset()
  saveSession(RECORD)
  mocks.reuse.session = RECORD
  online = true
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

const OUTAGE = () => new ApiError(t('errors.signOutage'), 503, false)

describe('the error screen after a failed reading', () => {
  it('an outage says it is not the photo, and Try again reads the same photo again, with no new photo', async () => {
    await scanAndFail(OUTAGE())
    expect(screen.getByText(t('errors.signOutage'))).toBeTruthy()
    mocks.translateSign.mockResolvedValueOnce(READING)
    click(t('errors.tryAgainSamePhoto'))
    await waitFor(() => expect(showing('Fake result')).toBe(true))
    // The same photo, type and place, read once more; the camera never opened.
    expect(mocks.translateSign).toHaveBeenCalledTimes(2)
    expect(mocks.translateSign.mock.calls[1].slice(0, 3)).toEqual([btoa('sign-bytes'), 'image/jpeg', COORDS])
    expect(mocks.translateSign.mock.calls[1]).toEqual(mocks.translateSign.mock.calls[0])
    expect(showing('Fake scanner')).toBe(false)
  })

  it('a timeout, a busy server or any error that names no photo trouble: the same photo again', async () => {
    for (const err of [
      new ApiError(t('errors.heavyLoad'), 504, true),
      new ApiError(t('errors.genericRetry'), 500, false, 'ERR_INTERNAL'),
      new Error('Unexpected end of JSON input'),
    ]) {
      await scanAndFail(err)
      expect(screen.getByRole('button', { name: t('errors.tryAgainSamePhoto') })).toBeTruthy()
      expect(screen.queryByRole('button', { name: t('errors.tryAgain') })).toBeNull()
      cleanup()
      mocks.translateSign.mockReset()
      window.history.replaceState({}, '', '/app/')
    }
  })

  it.each(['ERR_SIGN_UNREADABLE', 'ERR_IMAGE_TOO_LARGE', 'ERR_IMAGE_TYPE'])(
    '%s: the photo is the trouble, so Try again opens the camera and sends nothing',
    async (code) => {
      await scanAndFail(new ApiError(t('errors.signUnreadable'), 400, false, code))
      expect(screen.queryByRole('button', { name: t('errors.tryAgainSamePhoto') })).toBeNull()
      click(t('errors.tryAgain'))
      await settle()
      expect(showing('Fake scanner')).toBe(true)
      expect(mocks.translateSign).toHaveBeenCalledTimes(1)
    },
  )

  it('offline: "You\'re offline" stays, a tap is one more try, and nothing sends itself once the connection is back', async () => {
    online = false
    await scanAndFail(new ApiError(t('errors.genericRetry'), 0, false))
    expect(showing(t('errors.offlineTitle'))).toBe(true)
    expect(screen.getByText(t('errors.offlineBody'))).toBeTruthy()
    mocks.translateSign.mockRejectedValueOnce(new ApiError(t('errors.genericRetry'), 0, false))
    click(t('errors.tryAgainSamePhoto'))
    await waitFor(() => expect(mocks.translateSign).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(showing(t('errors.offlineTitle'))).toBe(true))
    // The connection comes back: nothing was kept to send.
    online = true
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await settle()
    expect(mocks.translateSign).toHaveBeenCalledTimes(2)
    expect(showing(t('errors.offlineTitle'))).toBe(true)
  })

  it('Try again, then back while it reads: its late answer is dropped, and the driver stays home', async () => {
    await scanAndFail(OUTAGE())
    let answer!: (reading: ParkingRules) => void
    mocks.translateSign.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    click(t('errors.tryAgainSamePhoto'))
    await settle()
    expect(screen.getByText(t('loading.step1'))).toBeTruthy()
    act(() => {
      window.history.back()
    })
    await settle()
    expect(onHome()).toBe(true)
    await act(async () => answer(READING))
    expect(onHome()).toBe(true)
    expect(showing('Fake result')).toBe(false)
  })

  it('a re-check that fails: Try again runs the same re-check, with no new photo', async () => {
    mocks.refreshInterpretation.mockRejectedValueOnce(OUTAGE())
    render(
      <AuthContext.Provider value={AUTH}>
        <App />
      </AuthContext.Provider>,
    )
    await settle()
    fireEvent.click(document.getElementById('home-scan')!)
    await settle()
    click('Fake re-check')
    await waitFor(() => expect(screen.getByText(t('errors.signOutage'))).toBeTruthy())
    mocks.refreshInterpretation.mockResolvedValueOnce({ ...READING, is_refresh: true })
    click(t('errors.tryAgain'))
    await waitFor(() => expect(showing('Fake result')).toBe(true))
    expect(mocks.refreshInterpretation).toHaveBeenCalledTimes(2)
    expect(mocks.translateSign).not.toHaveBeenCalled()
  })
})
