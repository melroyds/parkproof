// @vitest-environment happy-dom
//
// Focus follows the screen (lib/use-focus-after-change.ts, accessibility).
// The tap that opens another screen takes its own button off the page, and
// a back press takes whatever had focus. Focus then goes to the title of the
// screen that comes, instead of dropping to the page, so a screen reader
// says where the driver is now and reads on from there.
//
// SCREENS has a way into every view App can show: a new view doesn't compile
// without one. The screens are the real ones. Only the network, the models,
// signing, sync and the PDF code are faked. Each tap focuses its button
// first, as a tap does in Chrome on Android.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { saveSession } from './lib/storage'
import type { AppealDraft, NoticeFields, ParkingRules, ParkingSession } from './types'
import App, { type View } from './App'

const mocks = vi.hoisted(() => {
  const setPerTest = async (): Promise<never> => {
    throw new Error('set per test')
  }
  return {
    translateSign: vi.fn<() => Promise<ParkingRules>>(setPerTest),
    readNotice: vi.fn<() => Promise<NoticeFields>>(setPerTest),
    draftAppeal: vi.fn<() => Promise<AppealDraft>>(setPerTest),
    handleCallback: vi.fn(async () => false),
  }
})

vi.mock('./lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/features')>()),
  isWorkdayEnabled: () => true,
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
  handleCallback: mocks.handleCallback,
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
}))
vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  installPushRegistrationRefresh: () => () => {},
}))
vi.mock('./lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/auth')>()),
  signUp: vi.fn(async () => {}),
  forgotPassword: vi.fn(async () => {}),
  confirmForgotPassword: vi.fn(async () => {}),
}))
vi.mock('./lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/claude')>()),
  translateSign: mocks.translateSign,
  readNotice: mocks.readNotice,
  draftAppeal: mocks.draftAppeal,
}))
vi.mock('./lib/geocode', () => ({
  reverseGeocode: async () => null,
  reverseGeocodeDetails: async () => null,
  forwardGeocode: async () => null,
}))
// No canvas to resize or grade a photo with in happy-dom.
vi.mock('./lib/image', () => ({
  resizeImageFile: async () => ({ dataUrl: 'data:image/jpeg;base64,TQ==', mediaType: 'image/jpeg' }),
}))
// The record screen warms the PDF chunk on mount; keep jsPDF out of the test.
vi.mock('./lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadPdf: () => {} }))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('./lib/photo-quality', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/photo-quality')>()),
  analyseSignPhoto: async () => null,
}))

const SIGNED_OUT: AuthContextValue = { user: null, loading: false, configured: true, refresh: async () => {}, signOut: () => {} }
const SIGNED_IN: AuthContextValue = {
  ...SIGNED_OUT,
  user: { userId: 'user-1', email: 'driver@example.com' } as AuthContextValue['user'],
}

const READING: ParkingRules = {
  rules: '2P Mon-Fri 8am-6pm',
  observations: [],
  can_park_now: true,
  until: null,
  duration_minutes: 120,
  confidence: 'high',
  clarification: null,
}
const QUESTION = 'Which side of the pole are you on?'
const POSITIONS = ['Left of the pole', 'Right of the pole'].map((label) => ({ ...READING, label }))
const NOTICE: NoticeFields = {
  legibility: 'clear',
  notice_number: 'PIN 1',
  issuing_authority: 'City of Melbourne',
  offence_date_raw: null,
  offence_time_raw: null,
  offence_datetime_local: null,
  location_text: null,
  offence_code: null,
  offence_description: null,
  amount: null,
  due_date: null,
}
const APPEAL: AppealDraft = {
  ticket_summary: 'Overstayed',
  appeal_subject: 'Appeal',
  appeal_letter: 'Dear council',
  evidence_strength: 'moderate',
  notes: '',
}

/** Parked now, on Home's card. */
function parked(over: Partial<ParkingSession> = {}): ParkingSession {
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
/** Left already, in History only. */
const ended = (over: Partial<ParkingSession> = {}) =>
  parked({ ended_at: new Date(Date.now() - 5 * 60_000).toISOString(), ...over })

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)
const startingWith = (words: string) => new RegExp('^' + words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
/** Lets a tap's work finish: its promises, and the back entry it queued. */
const settle = () => act(async () => {})
const press = async () => {
  act(() => {
    window.history.back()
  })
  await settle()
}

/** Taps each button in turn: a key of en.json (the button's text starts with it), or a pattern. */
async function tap(...buttons: (string | RegExp)[]) {
  for (const name of buttons) {
    const button = await screen.findByRole('button', { name: typeof name === 'string' ? startingWith(t(name)) : name })
    button.focus()
    fireEvent.click(button)
    await settle()
  }
}

/** The camera or the library hands over a photo: the nth hidden file input on the page. */
async function photo(nth: number) {
  const input = document.querySelectorAll('input[type="file"]')[nth]
  fireEvent.change(input, { target: { files: [new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })] } })
  await settle()
}

/** A photo of a sign, taken and sent to be read. */
async function readSign(answer: () => Promise<ParkingRules>) {
  mocks.translateSign.mockImplementationOnce(answer)
  await tap('home.scanCta', 'scanner.takePhoto')
  await photo(2)
  await tap('scanner.translate')
}

/** What the browser does when a share link lands in the open app: a new entry, popstate, then hashchange. */
async function shareLinkArrives() {
  act(() => {
    window.history.pushState(null, '', '/app/#share=1.abc')
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
  })
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  await settle()
}

/** Home's titles: the app's name, or the landing's headline on a first visit. */
const homeTitles = () => [HOME, 'Parking made simple.']

/**
 * Focus is on this title: a key of en.json, or its words. It is the
 * screen's one h1, in the page's one main landmark, and the page is named
 * after it: its words, then ParkProof, or ParkProof alone on Home (audit
 * A11Y-16).
 */
function expectFocusOnTitle(title: string) {
  const focused = document.activeElement as HTMLElement
  const words = i18n.exists(title) ? t(title) : title
  expect(focused === document.body ? 'the page' : focused.textContent).toBe(words)
  expect(focused.tagName).toBe('H1')
  expect([...document.querySelectorAll('h1')].filter((h) => !h.closest('[role="dialog"]'))).toEqual([focused])
  expect(document.querySelectorAll('main')).toHaveLength(1)
  expect(document.title).toBe(homeTitles().includes(words) ? 'ParkProof' : `${words} · ParkProof`)
  // Only a tabindex lets a browser focus a title (happy-dom focuses anything).
  expect(focused.getAttribute('tabindex')).toBe('-1')
}

async function openApp(auth: AuthContextValue = SIGNED_OUT) {
  render(
    <AuthContext.Provider value={auth}>
      <App />
    </AuthContext.Provider>,
  )
  await settle()
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
  Object.defineProperty(navigator, 'permissions', { value: { query: async () => ({ state: 'prompt' }) }, configurable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

const HOME = 'ParkProof'

interface Way {
  auth?: AuthContextValue
  /** What is saved before the app opens: one record that has ended, unless given. */
  records?: ParkingSession[]
  /** The taps that lead there from Home. */
  open: () => Promise<void>
  /** Its title: a key of en.json, or its words. */
  title: string
  /** The title of the screen a back press leads to: Home's, unless given. */
  back?: string
}

const WORKDAY = { workday_id: 'aaaaaaaa-1111-4111-8111-111111111111' }

const SCREENS: Record<View['name'], Way> = {
  home: {
    open: async () => {
      await tap('home.history')
      await tap('common.backToHome')
    },
    title: HOME,
  },
  scan: { open: () => tap('home.scanCta'), title: 'scanner.header' },
  loading: { open: () => readSign(() => new Promise(() => {})), title: 'loading.step1' },
  clarify: {
    open: () => readSign(async () => ({ ...READING, clarification: { question: QUESTION, options: POSITIONS } })),
    title: QUESTION,
  },
  result: { open: () => readSign(async () => READING), title: 'result.canPark' },
  logging: {
    open: async () => {
      await readSign(async () => READING)
      await tap('result.logCta')
    },
    title: 'logger.header',
    back: 'result.canPark',
  },
  noReadableSign: {
    open: () => readSign(async () => ({ ...READING, sign_status: 'missing', rules: '', can_park_now: false })),
    title: 'unclearSign.noSignTitle',
  },
  error: { open: () => readSign(() => Promise.reject(new Error('no answer'))), title: 'errors.somethingWrong' },
  logNoSign: {
    open: () => tap('home.scanCta', 'scanner.noSignHere', 'scanner.noSignSkip'),
    title: 'logger.noSignHeader',
  },
  remind: {
    open: () => tap('home.scanCta', 'scanner.noSignHere', 'scanner.noSignSkip', 'logger.saveSession'),
    title: 'reminders.header',
  },
  history: { open: () => tap('home.history'), title: 'history.header' },
  session: { open: () => tap('home.history', /12 King St/), title: 'session.header', back: 'history.header' },
  appeal: {
    open: () => tap('home.history', /12 King St/, 'session.draftAppeal'),
    title: 'appeal.captureHeader',
    back: 'session.header',
  },
  actives: {
    records: [parked(), parked({ id: 'rec-2' })],
    open: () => tap(startingWith(i18n.t('active.morePillAria', { count: 1, lng: 'en' }))),
    title: 'active.allActiveHeader',
  },
  notice: { open: () => tap('home.fineStart'), title: 'notice.title' },
  signin: { open: () => tap('home.settings', 'prefs.signIn'), title: 'auth.signInHeader' },
  settings: { open: () => tap('home.settings'), title: 'prefs.header' },
  account: {
    auth: SIGNED_IN,
    open: () => tap('home.settings', 'prefs.openAccount'),
    title: 'settings.header',
    back: 'prefs.header',
  },
  privacy: { open: () => tap('common.privacy'), title: 'privacy.header' },
  about: { open: () => tap('common.about'), title: 'about.title' },
  // /verify's button opens it at startup (app-file-check.test.tsx); inside the app, About leads there.
  check: { open: () => tap('common.about', 'fileCheck.title'), title: 'fileCheck.title', back: 'about.title' },
  recurring: { open: () => tap('recurring.homeRow'), title: 'recurring.title' },
  shared: { open: shareLinkArrives, title: 'share.receivedTitle' },
  workdayStart: { open: () => tap('home.startWorkday'), title: 'workday.start.title' },
  workday: {
    records: [ended({ ...WORKDAY, leg_index: 0 }), ended({ ...WORKDAY, id: 'rec-2', leg_index: 1 })],
    open: () => tap('home.history', new RegExp(i18n.t('workday.history.row', { count: 2, lng: 'en' }))),
    title: 'workday.view.title',
    back: 'history.header',
  },
}

describe('A new screen takes focus to its title', () => {
  it.each(Object.entries(SCREENS))('%s, and the screen a back press leads to', async (name, way) => {
    for (const record of way.records ?? [ended()]) saveSession(record)
    await openApp(way.auth)
    // Opening the app moves nothing.
    expect(document.activeElement).toBe(document.body)
    await way.open()
    await waitFor(() => expectFocusOnTitle(way.title))
    // From Home, back leaves the app.
    if (name === 'home') return
    await press()
    expectFocusOnTitle(way.back ?? HOME)
  })

  it("the page title follows the app's language, and Home is ParkProof alone in any language", async () => {
    saveSession(ended())
    await openApp()
    expect(document.title).toBe('ParkProof')
    await tap('home.history')
    expect(document.title).toBe(`${t('history.header')} · ParkProof`)
    try {
      await act(async () => {
        await i18n.changeLanguage('el')
      })
      expect(document.title).toBe(`${i18n.t('history.header', { lng: 'el' })} · ParkProof`)
      expect(document.title).not.toBe(`${i18n.t('history.header', { lng: 'en' })} · ParkProof`)
      await press()
      expect(document.title).toBe('ParkProof')
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })

  it('a first visit: Home is the landing, and its headline is the title', async () => {
    await openApp()
    await tap('common.about')
    expectFocusOnTitle('about.title')
    await press()
    expectFocusOnTitle('Parking made simple.')
  })

  it("coming back from Apple's or Google's sign-in: Home's title, once the splash has gone", async () => {
    saveSession(ended())
    window.history.replaceState({}, '', '/app/?code=abc&state=xyz')
    let signedIn!: (handled: boolean) => void
    mocks.handleCallback.mockReturnValueOnce(new Promise((resolve) => (signedIn = resolve)))
    await openApp(SIGNED_IN)
    expect(screen.getByRole('heading', { name: t('auth.signingIn') })).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
    await act(async () => signedIn(true))
    expectFocusOnTitle(HOME)
  })
})

describe('A screen that turns into another inside one view does the same', () => {
  /** The driver fills the form in and sends it: its button leaves, or its field, with the form. */
  async function send(button: string, fields: Record<string, string>) {
    for (const [label, value] of Object.entries(fields)) {
      fireEvent.change(screen.getByLabelText(startingWith(t(label))), { target: { value } })
    }
    const submit = screen.getByRole('button', { name: t(button) })
    submit.focus()
    fireEvent.submit(submit.closest('form')!)
    await settle()
  }
  const EMAIL = { 'auth.email': 'driver@example.com' }

  it('sign-in: creating an account, a forgotten password, and each way back', async () => {
    saveSession(ended())
    await openApp()
    await tap('home.settings', 'prefs.signIn')
    await tap('auth.noAccount')
    expectFocusOnTitle('auth.signUpHeader')
    await tap('auth.haveAccount')
    expectFocusOnTitle('auth.signInHeader')
    await tap('auth.noAccount')
    await send('auth.createAccountBtn', { ...EMAIL, 'auth.password': 'correct horse' })
    expectFocusOnTitle('auth.verifyHeader')
    await tap('auth.backToSignIn', 'auth.forgotPasswordLink')
    expectFocusOnTitle('auth.forgotHeader')
    await send('auth.sendResetCode', EMAIL)
    expectFocusOnTitle('auth.resetHeader')
    await send('auth.resetPasswordBtn', { 'auth.codeFromEmail': '123456', 'auth.newPassword': 'correct horse' })
    expectFocusOnTitle('auth.signInHeader')
  })

  it('a notice: while it is read, once it is read, and when it could not be', async () => {
    saveSession(ended())
    let answer!: (fields: NoticeFields) => void
    mocks.readNotice.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await openApp()
    await tap('home.fineStart', 'scanner.takePhoto')
    await photo(0)
    expectFocusOnTitle('notice.reading.step1')
    await act(async () => answer(NOTICE))
    await waitFor(() => expect(screen.getByText('City of Melbourne')).toBeTruthy())
    expectFocusOnTitle('notice.title')

    await tap('appeal.tryDifferentPhoto')
    expectFocusOnTitle('notice.title')
    mocks.readNotice.mockRejectedValueOnce(new Error('no answer'))
    await tap('scanner.fromLibrary')
    await photo(1)
    await waitFor(() => expectFocusOnTitle('notice.errorHeader'))
    await tap('appeal.tryDifferentPhoto')
    expectFocusOnTitle('notice.title')
  })

  it('an appeal letter: while it is drafted, once it is drafted, and when it could not be', async () => {
    saveSession(ended())
    mocks.draftAppeal.mockRejectedValueOnce(new Error('no answer'))
    await openApp()
    await tap('home.history', /12 King St/, 'session.draftAppeal', 'scanner.takePhoto')
    await photo(0)
    await waitFor(() => expectFocusOnTitle('appeal.errorHeader'))
    await tap('appeal.tryDifferentPhoto')
    expectFocusOnTitle('appeal.captureHeader')

    let answer!: (draft: AppealDraft) => void
    mocks.draftAppeal.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await tap('scanner.takePhoto')
    await photo(0)
    expectFocusOnTitle('appeal.draftingHeader')
    await act(async () => answer(APPEAL))
    expectFocusOnTitle('appeal.reviewHeader')
  })
})
