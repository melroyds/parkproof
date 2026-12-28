// @vitest-environment happy-dom
//
// Back to Settings from Privacy with push on, in the real App. The screen
// is put back where the driver left it (lib/use-screen-scroll.ts) as it
// mounts. Settings' push box used to mount short ("Enable push") until
// hasActiveSubscription answered, so the screen was put back while the box
// was short, and then the box grew under it: the driver landed a few lines
// higher than they left. The box now starts from what it last found
// (lib/push-status-memory.ts), so it is already at its real height when the
// screen is put back. happy-dom has no layout, so this checks what was on
// the page at the moment the scroll was put back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { forgetPushStatusForTests } from './lib/push-status-memory'
import { saveSession } from './lib/storage'
import type { ParkingSession } from './types'
import App from './App'

const push = vi.hoisted(() => ({
  /** What the next subscription check answers, and when: a check that never answers, unless set. */
  check: () => new Promise<boolean>(() => {}),
}))
vi.mock('./lib/push', async (original) => ({
  ...(await original<typeof import('./lib/push')>()),
  getPushPermissionState: () => 'granted',
  hasActiveSubscription: () => push.check(),
}))
vi.mock('./lib/signing', async (original) => ({
  ...(await original<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  scheduleDepartureCatchUp: vi.fn(() => () => {}),
}))
vi.mock('./lib/federated-auth', async (original) => ({
  ...(await original<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/sync', async (original) => ({
  ...(await original<typeof import('./lib/sync')>()),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
}))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const t = (key: string) => i18n.t(key)
const settle = () => act(async () => {})
/** The driver scrolls the page: happy-dom moves scrollY on scrollTo but sends no scroll event. */
const driverScrolls = (y: number) =>
  act(() => {
    window.scrollTo(0, y)
    window.dispatchEvent(new Event('scroll'))
  })
const turnOff = () => screen.queryByRole('button', { name: t('settings.pushDisable') })

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  forgetPushStatusForTests()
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

describe('back to Settings from Privacy, with push on', () => {
  it('the push box is already the subscribed one when Settings is put back where the driver left it', async () => {
    const parked: ParkingSession = {
      id: 'rec-1',
      arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
      location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
      sign_photo: null,
      car_photo: null,
      rules: '2P',
      observations: [],
      expires_at: null,
      confidence: 'high',
      ended_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    }
    saveSession(parked)
    render(
      <AuthContext.Provider value={AUTH}>
        <App />
      </AuthContext.Provider>,
    )
    await settle()

    // The first visit: the check finds push on.
    push.check = async () => true
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.settings')}`) }))
    await settle()
    expect(turnOff()).not.toBeNull()
    driverScrolls(600)

    fireEvent.click(screen.getByRole('button', { name: t('prefs.privacyCta') }))
    await settle()
    expect(screen.getByRole('heading', { name: t('privacy.header') })).toBeTruthy()

    // Back: this time the check takes its time. What is on the page at the
    // moment the screen is put back at 600?
    push.check = () => new Promise<boolean>(() => {})
    const original = window.scrollTo.bind(window)
    const atRestore: { subscribedBox: boolean }[] = []
    vi.spyOn(window, 'scrollTo').mockImplementation(((...args: unknown[]) => {
      const to = args[0] as ScrollToOptions | number
      if (typeof to === 'object' && to.top === 600) atRestore.push({ subscribedBox: turnOff() !== null })
      return (original as (...a: unknown[]) => void)(...args)
    }) as typeof window.scrollTo)
    fireEvent.click(screen.getByRole('button', { name: t('common.back') }))
    await settle()

    expect(screen.getByRole('heading', { name: t('prefs.header') })).toBeTruthy()
    expect(window.scrollY).toBe(600)
    expect(atRestore).toEqual([{ subscribedBox: true }])
  })
})
