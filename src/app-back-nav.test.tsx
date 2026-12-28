// @vitest-environment happy-dom
//
// System back in the real App (lib/back-nav.ts, Android field test of
// 28 Nov 2026: the phone's back left ParkProof from every screen). The
// screens here are real; only the network, signing, sync and the share
// link's receive view are faked. A press is history.back(): happy-dom runs
// its popstate inside the call, the step runs under flushSync, so the
// screen it lands on is on the page when act() returns. A push needs a tap
// (fireEvent counts as one) and happens in a microtask: `settle()` after
// taps before reading history.
//
// One window lives for the whole file: each test starts on its own first
// entry (beforeEach replaceState) and never presses below it.
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { getSession, notifyRecordsChanged, saveSession, setArrivalSignature } from './lib/storage'
import { levelOf } from './lib/back-nav'
import { backupPromptShown } from './lib/backup-prompt'
import ErrorBoundary from './components/ErrorBoundary'
import BackButton from './components/ui/BackButton'
import type { ParkingSession, SignatureBundle } from './types'
import App from './App'

const mocks = vi.hoisted(() => ({
  cancelPushReminders: vi.fn(async () => ({ ok: true as const, deleted: 0 })),
  cancelInTabReminders: vi.fn(() => 0),
  deleteAccount: vi.fn(async (): Promise<void> => {}),
  submitUserFeedback: vi.fn(async (): Promise<void> => {}),
  signIn: vi.fn(async (): Promise<void> => {}),
  handleCallback: vi.fn(async () => false),
  sharedTokens: [] as string[],
  crash: { on: false },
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
  handleCallback: mocks.handleCallback,
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
  deleteCloudSession: vi.fn(async () => {}),
  deleteAccount: mocks.deleteAccount,
}))
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: mocks.cancelPushReminders,
}))
vi.mock('./lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/notifications')>()),
  cancelInTabReminders: mocks.cancelInTabReminders,
}))
vi.mock('./lib/user-feedback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/user-feedback')>()),
  submitUserFeedback: mocks.submitUserFeedback,
}))
vi.mock('./lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/auth')>()),
  signIn: mocks.signIn,
}))
vi.mock('./lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  pdfPhotoRoles: () => ['sign', 'car'],
  downloadPdf: () => {},
}))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
// The receive view itself is covered in components/share.test.tsx. This one
// keeps the real Back, as the real view has.
vi.mock('./components/SharedLinkView', () => ({
  default: (p: { token: string; onDone: () => void }) => {
    mocks.sharedTokens.push(p.token)
    return (
      <div>
        <BackButton onClick={p.onDone}>Fake shared back</BackButton>
        <h2>Fake shared {p.token}</h2>
      </div>
    )
  },
}))
// The signed parts panel, with a switch that makes it crash (ErrorBoundary).
vi.mock('./components/ChainPanel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./components/ChainPanel')>()
  const Real = actual.default
  return {
    ...actual,
    default: (props: Parameters<typeof Real>[0]) => {
      if (mocks.crash.on) throw new Error('boom: a render crash')
      return <Real {...props} />
    },
  }
})

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)

function auth(over: Partial<AuthContextValue> = {}): AuthContextValue {
  return { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {}, ...over }
}
const SIGNED_IN = auth({ user: { userId: 'user-1', email: 'driver@example.com' } as AuthContextValue['user'], configured: true })

function renderApp(value: AuthContextValue = auth(), { strict = false, boundary = false } = {}) {
  let tree = <App />
  if (boundary) tree = <ErrorBoundary>{tree}</ErrorBoundary>
  tree = <AuthContext.Provider value={value}>{tree}</AuthContext.Provider>
  if (strict) tree = <StrictMode>{tree}</StrictMode>
  return render(tree)
}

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
/** A record that has ended: History lists it, Home shows no card for it. */
const ended = (over: Partial<ParkingSession> = {}) =>
  record({ ended_at: new Date(Date.now() - 5 * 60_000).toISOString(), ...over })

const level = () => levelOf(window.history.state)
/** Runs the reconcile a tap or a commit queued (pushes and the app's own go()). */
const settle = () => act(async () => {})
/** The driver presses back (the Android key or gesture). */
const press = () =>
  act(() => {
    window.history.back()
  })
/** A tap somewhere that changes nothing (pays an owed level, as any tap does). */
const tapPage = () => fireEvent.click(document.body)
/**
 * Android's back swipe as the page sees it (round 2, M1): a touch the
 * system cancels, then, in a later task, the press.
 */
async function swipe() {
  act(() => {
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }))
    window.dispatchEvent(new Event('touchcancel', { bubbles: true }))
  })
  await settle()
  press()
  await settle()
}
/** The mouse's back button: button 3 down and up and its auxclick, then the browser goes back. */
async function mouseBack() {
  act(() => {
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 3 }))
    window.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 3 }))
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 3 }))
    window.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 3 }))
  })
  await settle()
  press()
  await settle()
}

/** Which screen is showing, by its heading. */
function where(): string {
  if (document.getElementById('home-scan')) return 'home'
  const headings: Array<[string, string]> = [
    ['history', t('history.header')],
    ['record', t('session.header')],
    ['settings', t('prefs.header')],
    ['account', t('settings.header')],
    ['privacy', t('privacy.header')],
    ['about', t('about.title')],
    ['recurring', t('recurring.title')],
    ['recurring editor', t('recurring.editTitleNew')],
    ['notice', t('notice.title')],
    ['appeal', t('appeal.captureHeader')],
    ['signin', t('auth.signInHeader')],
    ['scan', t('scanner.header')],
    ['actives', t('active.allActiveHeader')],
  ]
  // Screen titles only (h1 and h2): cards on a screen have h3s of their own.
  const isTitle = (name: string) =>
    screen.queryAllByRole('heading', { name, level: 1 }).length + screen.queryAllByRole('heading', { name, level: 2 }).length > 0
  const found = headings.filter(([, name]) => isTitle(name)).map(([k]) => k)
  return found.join(' + ') || 'unknown'
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const openHistory = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
const openSettings = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.settings')}`) }))
const openRecordRow = () => fireEvent.click(screen.getByRole('button', { name: /12 King St/ }))
const openCard = () => fireEvent.click(screen.getByRole('button', { name: /^Active parking record at / }))

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  mocks.sharedTokens.length = 0
  mocks.crash.on = false
  for (const m of [mocks.cancelPushReminders, mocks.cancelInTabReminders, mocks.deleteAccount, mocks.submitUserFeedback, mocks.signIn]) {
    m.mockClear()
  }
  mocks.handleCallback.mockReset()
  mocks.handleCallback.mockImplementation(async () => false)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true, writable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  delete (navigator as { userActivation?: unknown }).userActivation
  vi.restoreAllMocks()
})

describe('presses walk the screens the on-screen Backs walk', () => {
  it('Home, History, a record: back goes to History, then Home, and the first entry is left (a real press now leaves)', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    expect(level()).toBe(0)
    openHistory()
    await settle()
    expect(where()).toBe('history')
    expect(level()).toBe(1)
    openRecordRow()
    await settle()
    expect(where()).toBe('record')
    expect(level()).toBe(2)
    press()
    expect(where()).toBe('history')
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('the on-screen Backs still work, and round trips leave no stray entry', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    const start = window.history.length
    openHistory()
    await settle()
    openRecordRow()
    await settle()
    expect(window.history.length).toBe(start + 2)
    click(t('common.backToHistory'))
    await settle()
    expect(where()).toBe('history')
    expect(level()).toBe(1)
    click(t('common.backToHome'))
    await settle()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
    // Again: the entries are reused, never stacked.
    for (let i = 0; i < 2; i++) {
      openHistory()
      await settle()
      openRecordRow()
      await settle()
      click(t('common.backToHistory'))
      await settle()
      click(t('common.backToHome'))
      await settle()
    }
    expect(window.history.length).toBe(start + 2)
    expect(level()).toBe(0)
  })

  // The parity table: for each route, one render taps the screen's own
  // Back and another presses back. Both must land on the same screen.
  const routes: Array<{
    name: string
    auth?: AuthContextValue
    records?: ParkingSession[]
    open: () => unknown
    at: string
    back: string | RegExp
    lands: string
  }> = [
    { name: 'Home to History', open: openHistory, at: 'history', back: t('common.backToHome'), lands: 'home' },
    {
      name: 'History to a record',
      open: async () => {
        openHistory()
        await settle()
        openRecordRow()
      },
      at: 'record',
      back: t('common.backToHistory'),
      lands: 'history',
    },
    // [M5] A record goes back where it was opened from, and its Back says so.
    {
      name: 'the Home card to its record',
      records: [record()],
      open: openCard,
      at: 'record',
      back: t('common.backToHome'),
      lands: 'home',
    },
    {
      name: 'the actives list to a record',
      records: [record(), record({ id: 'rec-2', location: { lat: -37.81, lng: 144.96, address: '9 Queen St' } })],
      open: async () => {
        click(t('active.morePillAria', { count: 1 }))
        await settle()
        fireEvent.click(screen.getAllByRole('button', { name: /9 Queen St/ })[0])
      },
      at: 'record',
      back: t('common.back'),
      lands: 'actives',
    },
    { name: 'Home to Settings', open: openSettings, at: 'settings', back: t('common.back'), lands: 'home' },
    {
      name: 'Settings to Account',
      auth: SIGNED_IN,
      open: async () => {
        openSettings()
        await settle()
        click(t('prefs.openAccount'))
      },
      at: 'account',
      back: t('common.back'),
      lands: 'settings',
    },
    {
      name: 'Account to Privacy',
      auth: SIGNED_IN,
      open: async () => {
        openSettings()
        await settle()
        click(t('prefs.openAccount'))
        await settle()
        click(t('settings.privacyCta'))
      },
      at: 'privacy',
      back: t('common.back'),
      lands: 'account',
    },
    {
      name: 'Settings to Privacy',
      open: async () => {
        openSettings()
        await settle()
        click(t('prefs.privacyCta'))
      },
      at: 'privacy',
      back: t('common.back'),
      lands: 'settings',
    },
    { name: 'Home to Privacy', open: () => click(t('common.privacy')), at: 'privacy', back: t('common.back'), lands: 'home' },
    { name: 'Home to About', open: () => click(t('common.about')), at: 'about', back: t('common.back'), lands: 'home' },
    {
      name: 'Home to weekly reminders',
      open: () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('recurring.homeRow')}`) })),
      at: 'recurring',
      back: t('common.backToHome'),
      lands: 'home',
    },
    { name: 'Home to the notice lookup', open: () => click(t('home.fineStart')), at: 'notice', back: t('common.backToHome'), lands: 'home' },
    {
      name: 'a record to the appeal letter',
      open: async () => {
        openHistory()
        await settle()
        openRecordRow()
        await settle()
        click(t('session.draftAppeal'))
      },
      at: 'appeal',
      back: t('common.backToSession'),
      lands: 'record',
    },
    {
      name: 'Home to sign in (from Settings)',
      auth: auth({ configured: true }),
      open: async () => {
        openSettings()
        await settle()
        click(t('prefs.signIn'))
      },
      at: 'signin',
      back: t('common.back'),
      lands: 'home',
    },
  ]

  /** Back presses from each landing screen to Home. */
  const LANDING_LEVEL: Record<string, number> = { home: 0, history: 1, actives: 1, settings: 1, account: 2, record: 2 }

  for (const route of routes) {
    it(`parity: ${route.name}`, async () => {
      const landings: string[] = []
      for (const how of ['tap', 'press'] as const) {
        localStorage.clear()
        window.history.replaceState({}, '', '/app/')
        for (const r of route.records ?? [ended()]) saveSession(r)
        renderApp(route.auth ?? auth())
        await settle()
        await route.open()
        await settle()
        expect(where(), `${how}: opened`).toBe(route.at)
        const before = level()
        if (how === 'tap') click(route.back)
        else press()
        await settle()
        landings.push(where())
        // The level the landing screen has, either way: nothing was pushed by the press.
        expect(level(), `${how}: level`).toBe(LANDING_LEVEL[route.lands])
        expect(level(), `${how}: level`).toBeLessThanOrEqual(before)
        cleanup()
      }
      expect(landings).toEqual([route.lands, route.lands])
    })
  }
})

describe('sheets and panels close first', () => {
  it('a record with the share sheet open: a press closes the sheet only, the next goes to History', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    openHistory()
    await settle()
    openRecordRow()
    await settle()
    click(t('share.action'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(level()).toBe(3)
    press()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(where()).toBe('record')
    expect(level()).toBe(2)
    press()
    expect(where()).toBe('history')
  })

  it("the Home card's I've left sheet: a press is Cancel, and nothing is recorded", async () => {
    saveSession(record())
    renderApp()
    await settle()
    click(t('active.iveLeftAria'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(where()).toBe('home')
    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
    expect(mocks.cancelInTabReminders).not.toHaveBeenCalled()
  })

  it('weekly reminders: a press closes the editor, the next goes home', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('recurring.homeRow')}`) }))
    await settle()
    click(t('recurring.add'))
    await settle()
    expect(where()).toBe('recurring editor')
    expect(level()).toBe(2)
    press()
    expect(where()).toBe('recurring')
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('the scanner\'s "No sign here" panel: a press closes it, the next goes home', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    fireEvent.click(document.getElementById('home-scan')!)
    await settle()
    expect(where()).toBe('scan')
    click(t('scanner.noSignHere'))
    await settle()
    expect(screen.getByText(t('scanner.noSignChooseHeader'))).toBeTruthy()
    expect(level()).toBe(2)
    press()
    expect(screen.queryByText(t('scanner.noSignChooseHeader'))).toBeNull()
    expect(where()).toBe('scan')
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
  })

  it('the language list on Home closes on a press, before back leaves Home', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    // The language pill is named by the language it shows (audit A11Y-07).
    click(`English ${t('language.title')}`)
    await settle()
    expect(screen.getByRole('list', { name: t('language.title') })).toBeTruthy()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByRole('list', { name: t('language.title') })).toBeNull()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })
})

describe('busy screens hold back (at most two presses in a row)', () => {
  it('feedback (?feedback=open): a press closes it; while it is sending a press leaves it open', async () => {
    saveSession(ended())
    window.history.replaceState({}, '', '/app/?feedback=open')
    renderApp()
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    // Opened by the link, with no tap yet: its level is owed until one.
    expect(level()).toBe(0)
    fireEvent.click(screen.getByLabelText(new RegExp(t('feedback.messageLabel'))))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(level()).toBe(0)

    let finish: () => void = () => {}
    mocks.submitUserFeedback.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    click(t('common.sendFeedback'))
    await settle()
    fireEvent.change(screen.getByLabelText(new RegExp(t('feedback.messageLabel'))), { target: { value: 'The sign reader is great' } })
    click(t('feedback.send'))
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(level()).toBe(1)
    await act(async () => finish())
    expect(screen.getByText(t('feedback.successTitle'))).toBeTruthy()
  })

  it('[A5] a send that never settles: three presses leave the modal open and back at the first entry', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    mocks.submitUserFeedback.mockImplementationOnce(() => new Promise<void>(() => {}))
    click(t('common.sendFeedback'))
    await settle()
    expect(level()).toBe(1)
    fireEvent.change(screen.getByLabelText(new RegExp(t('feedback.messageLabel'))), { target: { value: 'Hello' } })
    click(t('feedback.send'))
    await settle()
    press()
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    // The third press stands: the modal is still sending, and a fourth press would leave.
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(t('feedback.sending'))).toBeTruthy()
    expect(level()).toBe(0)
  })

  /** Home, Send feedback, a message, Send: the send never answers unless the test settles it. */
  async function feedbackSending(): Promise<{ fail: () => void }> {
    let fail: () => void = () => {}
    mocks.submitUserFeedback.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('API 500')))))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    click(t('common.sendFeedback'))
    await settle()
    expect(level()).toBe(1)
    fireEvent.change(screen.getByLabelText(new RegExp(t('feedback.messageLabel'))), { target: { value: 'Hello' } })
    click(t('feedback.send'))
    await settle()
    expect(screen.getByText(t('feedback.sending'))).toBeTruthy()
    return { fail: () => fail() }
  }
  const tapModalTitle = () => fireEvent.click(screen.getByRole('heading', { name: t('feedback.title') }))

  it('[M1] a send that never settles, by back swipes: the modal stays at 1, 1, then the third stands; the same with a tap on the modal before each swipe', async () => {
    for (const tapFirst of [false, true]) {
      localStorage.clear()
      window.history.replaceState({}, '', '/app/')
      saveSession(ended())
      renderApp()
      await settle()
      await feedbackSending()
      const levels: number[] = []
      for (let i = 0; i < 3; i++) {
        if (tapFirst) {
          tapModalTitle()
          await settle()
        }
        await swipe()
        levels.push(level())
      }
      expect(levels, tapFirst ? 'taps between' : 'swipes only').toEqual([1, 1, 0])
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByText(t('feedback.sending'))).toBeTruthy()
      cleanup()
    }
  })

  it('[R2-A2] the send fails after three swipes stood: a tap on the modal puts its level back, so a swipe closes it and Home stays', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    const send = await feedbackSending()
    for (let i = 0; i < 3; i++) await swipe()
    expect(level()).toBe(0)
    await act(async () => send.fail())
    // The form is kept, with the error, and takes presses again.
    expect(screen.getByText(t('feedback.error.generic'))).toBeTruthy()
    tapModalTitle()
    await settle()
    expect(level()).toBe(1)
    await swipe()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('[M1] Account while Delete forever never settles, by the mouse back button: 2, 2, then the third stands; one delete', async () => {
    saveSession(ended())
    renderApp(SIGNED_IN)
    await settle()
    openSettings()
    await settle()
    click(t('prefs.openAccount'))
    await settle()
    expect(level()).toBe(2)
    mocks.deleteAccount.mockImplementationOnce(() => new Promise<void>(() => {}))
    click(t('settings.deleteStart'))
    fireEvent.change(screen.getByLabelText(t('settings.deleteConfirmLabel', { word: t('settings.deleteConfirmWord') })), { target: { value: 'DELETE' } })
    click(t('settings.deleteForever'))
    await settle()
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await mouseBack()
      levels.push(level())
    }
    expect(levels).toEqual([2, 2, 1])
    expect(where()).toBe('account')
    expect(mocks.deleteAccount).toHaveBeenCalledTimes(1)
  })

  it('[R2-A2] Delete forever fails after three presses stood: a tap puts the level back, and back goes to Settings', async () => {
    saveSession(ended())
    renderApp(SIGNED_IN)
    await settle()
    openSettings()
    await settle()
    click(t('prefs.openAccount'))
    await settle()
    let fail: (err: Error) => void = () => {}
    mocks.deleteAccount.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    click(t('settings.deleteStart'))
    fireEvent.change(screen.getByLabelText(t('settings.deleteConfirmLabel', { word: t('settings.deleteConfirmWord') })), { target: { value: 'DELETE' } })
    click(t('settings.deleteForever'))
    await settle()
    for (let i = 0; i < 3; i++) await swipe()
    expect(level()).toBe(1)
    await act(async () => fail(new Error('API 500')))
    expect(screen.getByText(t('errors.deleteAccountFailed'))).toBeTruthy()
    tapPage()
    await settle()
    expect(level()).toBe(2)
    await swipe()
    expect(where()).toBe('settings')
    expect(level()).toBe(1)
  })

  it('Account while Delete forever runs: a press changes nothing; the failure then shows on Account', async () => {
    saveSession(ended())
    renderApp(SIGNED_IN)
    await settle()
    openSettings()
    await settle()
    click(t('prefs.openAccount'))
    await settle()
    expect(where()).toBe('account')
    expect(level()).toBe(2)
    let fail: (err: Error) => void = () => {}
    mocks.deleteAccount.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    click(t('settings.deleteStart'))
    fireEvent.change(screen.getByLabelText(t('settings.deleteConfirmLabel', { word: t('settings.deleteConfirmWord') })), { target: { value: 'DELETE' } })
    click(t('settings.deleteForever'))
    await settle()
    expect(screen.getByRole('button', { name: t('settings.deleting') })).toBeTruthy()
    press()
    await settle()
    expect(where()).toBe('account')
    expect(level()).toBe(2)
    await act(async () => fail(new Error('API 500')))
    expect(where()).toBe('account')
    expect(screen.getByText(t('errors.deleteAccountFailed'))).toBeTruthy()
    // Not busy any more: back works again.
    press()
    expect(where()).toBe('settings')
  })
})

describe('[M2] the backup prompt opens only where back can close it', () => {
  /** Link 0 with a photo inside it: the backup prompt becomes due (lib/backup-prompt.ts). */
  const SIGNED_LINK0: SignatureBundle = {
    schema: 'parkproof-evidence-v1',
    signed_at: new Date(Date.now() - 60 * 60_000).toISOString(),
    algorithm: 'ECDSA_SHA_256',
    key_alias: 'alias/parkproof-evidence-signing',
    canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
    signature_base64: 'MEUCIQ',
  }
  const prompt = () => screen.queryByRole('dialog', { name: t('backupPrompt.title') }) !== null
  const appWith = (value: AuthContextValue) => (
    <AuthContext.Provider value={value}>
      <App />
    </AuthContext.Provider>
  )

  it('sign-in resolves at startup with a signed photo: no prompt, not even on a tap that stays on Home; back up to Home by a tap, it opens with its own entry, a press closes it, and only then is it marked shown', async () => {
    saveSession(ended({ signature: SIGNED_LINK0 }))
    const { rerender } = render(appWith(auth({ loading: true })))
    await settle()
    rerender(appWith(auth()))
    await settle()
    expect(where()).toBe('home')
    expect(prompt()).toBe(false)
    tapPage()
    await settle()
    expect(prompt()).toBe(false)
    openHistory()
    await settle()
    expect(where()).toBe('history')
    expect(prompt()).toBe(false)
    click(t('common.backToHome'))
    await settle()
    expect(where()).toBe('home')
    expect(prompt()).toBe(true)
    expect(level()).toBe(1)
    expect(backupPromptShown()).toBe(false)
    press()
    expect(prompt()).toBe(false)
    expect(where()).toBe('home')
    expect(level()).toBe(0)
    expect(backupPromptShown()).toBe(true)
  })

  it('signed in the background on History reached by a press: nothing, nor after a tap that stays; back up to History by its Back, it opens', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    openHistory()
    await settle()
    openRecordRow()
    await settle()
    press()
    expect(where()).toBe('history')
    expect(level()).toBe(1)
    act(() => {
      setArrivalSignature('rec-1', SIGNED_LINK0)
    })
    await settle()
    expect(prompt()).toBe(false)
    tapPage()
    await settle()
    expect(prompt()).toBe(false)
    openRecordRow()
    await settle()
    expect(where()).toBe('record')
    expect(prompt()).toBe(false)
    click(t('common.backToHistory'))
    await settle()
    expect(where()).toBe('history')
    expect(prompt()).toBe(true)
    expect(level()).toBe(2)
    press()
    expect(prompt()).toBe(false)
    expect(where()).toBe('history')
    expect(level()).toBe(1)
  })

  it('[R2-A52] waiting on a record reached by a tap that went deeper: Add note keeps the keyboard, and no dialog opens over the note', async () => {
    saveSession(ended({ signature: SIGNED_LINK0 }))
    renderApp()
    await settle()
    openHistory()
    await settle()
    openRecordRow()
    await settle()
    expect(where()).toBe('record')
    expect(level()).toBe(2)
    // Back could close it now: only the rule that a tap staying on the screen never opens it keeps it away.
    expect(prompt()).toBe(false)
    fireEvent.click(screen.getAllByRole('button', { name: t('session.addNote') })[0])
    await settle()
    const note = screen.getByPlaceholderText(t('session.notePlaceholder'))
    expect(document.activeElement).toBe(note)
    expect(prompt()).toBe(false)
  })
})

describe('links and starts', () => {
  it('[M5] ?session= (a reminder tap) with no gesture yet: nothing pushed at load, the URL cleaned; its Back reads ← Home, and after the first tap a press goes Home', async () => {
    const ua = { isActive: false }
    Object.defineProperty(navigator, 'userActivation', { value: ua, configurable: true })
    saveSession(ended())
    window.history.replaceState({}, '', '/app/?session=rec-1')
    const start = window.history.length
    renderApp()
    await settle()
    expect(where()).toBe('record')
    expect(window.location.search).toBe('')
    expect(window.history.length).toBe(start)
    expect(window.history.state).toEqual({ parkproofBack: 0 })
    expect(screen.getByRole('button', { name: t('common.backToHome') })).toBeTruthy()
    ua.isActive = true
    tapPage()
    await settle()
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('[M5] the Home card to its record: one entry for the tap, its Back reads ← Home, and a press goes Home', async () => {
    saveSession(record())
    renderApp()
    await settle()
    const pushes = vi.spyOn(window.history, 'pushState')
    openCard()
    await settle()
    expect(where()).toBe('record')
    expect(pushes).toHaveBeenCalledTimes(1)
    expect(level()).toBe(1)
    expect(screen.getByRole('button', { name: t('common.backToHome') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('common.backToHistory') })).toBeNull()
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('[M5] the active records list to a record and back: the list at level 1, then Home', async () => {
    saveSession(record())
    saveSession(record({ id: 'rec-2', location: { lat: -37.81, lng: 144.96, address: '9 Queen St' } }))
    renderApp()
    await settle()
    click(t('active.morePillAria', { count: 1 }))
    await settle()
    expect(where()).toBe('actives')
    fireEvent.click(screen.getAllByRole('button', { name: /9 Queen St/ })[0])
    await settle()
    expect(where()).toBe('record')
    expect(level()).toBe(2)
    expect(screen.getByRole('button', { name: t('common.back') })).toBeTruthy()
    press()
    expect(where()).toBe('actives')
    expect(level()).toBe(1)
    // The same through the on-screen Backs.
    fireEvent.click(screen.getAllByRole('button', { name: /9 Queen St/ })[0])
    await settle()
    click(t('common.back'))
    await settle()
    expect(where()).toBe('actives')
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('[M5] a record from the Home card, its appeal letter, back, back: the record with its own ← Home, then Home', async () => {
    saveSession(record())
    renderApp()
    await settle()
    openCard()
    await settle()
    click(t('session.draftAppeal'))
    await settle()
    expect(where()).toBe('appeal')
    expect(level()).toBe(2)
    press()
    expect(where()).toBe('record')
    expect(level()).toBe(1)
    expect(screen.getByRole('button', { name: t('common.backToHome') })).toBeTruthy()
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('the OAuth callback adds no entry, ends on /app/ and stamps the entry 0', async () => {
    window.history.replaceState({}, '', '/app/?code=abc&state=xyz')
    mocks.handleCallback.mockImplementation(async () => true)
    const start = window.history.length
    renderApp()
    await settle()
    await settle()
    expect(window.location.pathname + window.location.search).toBe('/app/')
    expect(window.history.state).toEqual({ parkproofBack: 0 })
    expect(window.history.length).toBe(start)
  })

  it('a reload away from Home starts on Home and walks down to the first entry, running no step', async () => {
    saveSession(ended())
    window.history.pushState({ parkproofBack: 1 }, '', '/app/')
    window.history.pushState({ parkproofBack: 2 }, '', '/app/')
    renderApp()
    await settle()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('under StrictMode, Home to History adds exactly one entry, and a press returns home', async () => {
    saveSession(ended())
    renderApp(auth(), { strict: true })
    await settle()
    const start = window.history.length
    openHistory()
    await settle()
    expect(window.history.length).toBe(start + 1)
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })
})

describe('share links opened in the running app (fragment navigations)', () => {
  /** What the browser does when a share link lands in an open tab: a new entry, popstate, then hashchange. */
  function shareLinkArrives(token: string) {
    act(() => {
      window.history.pushState(null, '', `/app/#share=${token}`)
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    })
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
  }

  it('[A1] on Home before any tap: the shared view opens, and a press goes back home to the first entry', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    shareLinkArrives('1.home')
    await settle()
    expect(screen.getByText('Fake shared 1.home')).toBeTruthy()
    expect(window.location.hash).toBe('')
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })

  it('mid-flow on Settings: no step runs, the link waits, and back from Settings opens it, as the on-screen Back does', async () => {
    saveSession(ended())
    renderApp()
    await settle()
    openSettings()
    await settle()
    expect(level()).toBe(1)
    shareLinkArrives('1.later')
    await settle()
    expect(where()).toBe('settings')
    expect(mocks.sharedTokens).toEqual([])
    press()
    expect(screen.getByText('Fake shared 1.later')).toBeTruthy()
    expect(level()).toBe(1)
    press()
    expect(where()).toBe('home')
    expect(level()).toBe(0)
  })
})

describe('late answers and crashes', () => {
  it('[A8] a sign-in that finishes after back signs in where the driver is, never pulls them home', async () => {
    saveSession(ended())
    let finish: () => void = () => {}
    mocks.signIn.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    renderApp(auth({ configured: true }))
    await settle()
    openSettings()
    await settle()
    click(t('prefs.signIn'))
    await settle()
    expect(where()).toBe('signin')
    fireEvent.change(screen.getByLabelText(t('auth.email')), { target: { value: 'driver@example.com' } })
    fireEvent.change(screen.getByLabelText(t('auth.password')), { target: { value: 'a-long-password' } })
    click(t('auth.signInBtn'))
    await settle()
    expect(mocks.signIn).toHaveBeenCalledTimes(1)
    press()
    expect(where()).toBe('home')
    openHistory()
    await settle()
    await act(async () => finish())
    expect(where()).toBe('history')
  })

  it('[A9] a crash on a record: the fallback shows, and the app\'s entries are dropped so one press leaves', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    saveSession(ended())
    renderApp(auth(), { boundary: true })
    await settle()
    openHistory()
    await settle()
    openRecordRow()
    await settle()
    expect(level()).toBe(2)
    mocks.crash.on = true
    act(() => notifyRecordsChanged())
    await settle()
    expect(screen.getByText(t('errors.boundaryTitle'))).toBeTruthy()
    expect(level()).toBe(0)
  })
})
