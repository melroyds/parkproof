// @vitest-environment happy-dom
//
// App.handleEndSession is the ONE end-session path (T0a): whichever screen
// the driver taps "I've left" on, App stamps ended_at, mirrors to the cloud
// when signed in, and cancels both push and in-tab reminders, exactly once.
// Since T1a the tap opens App's departure sheet first: its GPS fix starts at
// once, "Confirm I've left" ends the record and closes the sheet, and the
// departure (location, distance) is saved and queued for signing after.
//
// Also the save path (T0b1): the LogDraft made for a scan travels through
// clarify, result and logging (and a logging cancel) to the save, the
// record is prepared (chain key, v1_hashes) before it is stored, and the
// same draft reaches signNewRecord after the save. The result screen's gate
// acknowledgements ride on that draft to the record (T2).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { STORAGE_RECOVERED_EVENT, appendAddendum, getSession, saveSession, setArrivalSignature } from './lib/storage'
import { loadStorageNotice } from './lib/storage-notice'
import { ORPHAN_PHOTO_AGE_MS, createMemoryPhotoBackend, putPhoto, setPhotoBackendForTests } from './lib/photo-store'
import { endedStatusTime } from './lib/record-status'
import { SYNC_ON_RETURN_INTERVAL_MS } from './lib/sync'
import { pendingDeletes } from './lib/pending-deletes'
import { isEndedOnThisDevice, markEndedOnThisDevice } from './lib/signing'
import { clickOn } from './lib/test-support/click-on'
import type { PushCancelResult } from './lib/push'
import { buildArrivalContext } from './lib/evidence-chain'
import type { AddendumKind, GateAcks, LogDraft, ParkingRules, ParkingSession, SignatureBundle, SignedAddendum } from './types'
import { TOAST_RING_ROOM_PX, TOAST_SPACE_VAR } from './components/Toast'
import App from './App'

const mocks = vi.hoisted(() => ({
  cancelPushReminders: vi.fn(async (): Promise<PushCancelResult> => ({ ok: true, deleted: 0 })),
  cancelInTabReminders: vi.fn(() => 0),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
  deleteCloudSession: vi.fn(async () => {}),
  refreshInterpretation: vi.fn(async (): Promise<ParkingRules> => {
    throw new Error('set per test')
  }),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
  runSigningSweep: vi.fn(),
  uninstallSigningTriggers: vi.fn(),
  installSigningTriggers: vi.fn(),
  setSignedRecordListener: vi.fn(),
  signNewRecord: vi.fn<(id: string, draft: LogDraft) => void>(),
  scheduleDepartureCatchUp: vi.fn(),
  // Stores the addendum (real appendAddendum) without starting a signing drain.
  queueAddendum: vi.fn(
    (id: string, kind: AddendumKind, data: unknown, options: { captured_at?: string; id?: string } = {}): SignedAddendum | null => {
      void id
      void kind
      void data
      void options
      return null
    },
  ),
  emptyLogDraft: vi.fn((): LogDraft => {
    throw new Error('replaced in beforeEach')
  }),
  translateSign: vi.fn(async (): Promise<ParkingRules> => {
    throw new Error('set per test')
  }),
}))

/** The bytes of the sign photo the fake scanner "captures". */
const { SIGN_BYTES } = vi.hoisted(() => ({ SIGN_BYTES: 'fake-sign-photo-bytes' }))
/** The props each render of the fake logger received (latest last). */
const { loggerProps } = vi.hoisted(() => ({ loggerProps: [] as Array<Record<string, unknown>> }))
/** The answer each render of the fake result screen received (latest last). */
const { resultProps } = vi.hoisted(() => ({ resultProps: [] as Array<{ result: unknown }> }))
/** The gate acknowledgements the fake result screen hands over on "Fake log" (null: none asked). */
const { resultAcks } = vi.hoisted(() => ({ resultAcks: { next: null as GateAcks | null } }))

vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: mocks.cancelPushReminders,
}))
vi.mock('./lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/notifications')>()),
  cancelInTabReminders: mocks.cancelInTabReminders,
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  mirrorSessionUpdateToCloud: mocks.mirrorSessionUpdateToCloud,
  mirrorSessionToCloud: mocks.mirrorSessionToCloud,
  performInitialSync: mocks.performInitialSync,
  deleteCloudSession: mocks.deleteCloudSession,
}))
// No network on mount: the signing sweep and the OAuth callback are inert.
// prepareNewRecord is the real one (chain key + photo hashes, no network).
vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: mocks.runSigningSweep,
  installSigningTriggers: mocks.installSigningTriggers,
  setSignedRecordListener: mocks.setSignedRecordListener,
  signNewRecord: mocks.signNewRecord,
  scheduleDepartureCatchUp: mocks.scheduleDepartureCatchUp,
  queueAddendum: mocks.queueAddendum,
}))
// emptyLogDraft is the real one behind a spy, so a test can tell which
// draft object reached the save.
vi.mock('./lib/evidence-chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/evidence-chain')>()),
  emptyLogDraft: mocks.emptyLogDraft,
}))
vi.mock('./lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/claude')>()),
  translateSign: mocks.translateSign,
  refreshInterpretation: mocks.refreshInterpretation,
}))
// Stand-ins for the scan-to-save screens: each exposes the callbacks App
// passes it as plain buttons.
vi.mock('./components/LandingFeatures', () => ({
  default: ({ onScanCta }: { onScanCta: () => void }) => <button onClick={onScanCta}>Fake start scan</button>,
}))
vi.mock('./components/SignScanner', () => ({
  default: (p: {
    onCapture: (
      dataUrl: string,
      mediaType: string,
      coords: { lat: number; lng: number } | null,
      meta?: { captured_at: string; source: 'camera_input' | 'library' },
    ) => void
    onNoSignScan: (
      coords: { lat: number; lng: number } | null,
      ambientPhoto: string | null,
      ambientMeta: { captured_at: string; source: 'camera_input' | 'library' } | null,
    ) => void
  }) => (
    <div>
      <button onClick={() => p.onCapture('data:image/jpeg;base64,' + btoa(SIGN_BYTES), 'image/jpeg', { lat: -37.81, lng: 144.96 })}>
        Fake capture
      </button>
      <button
        onClick={() =>
          p.onCapture('data:image/jpeg;base64,' + btoa(SIGN_BYTES), 'image/jpeg', null, {
            captured_at: '2026-10-20T00:58:00.000Z',
            source: 'camera_input',
          })
        }
      >
        Fake capture with meta
      </button>
      <button onClick={() => p.onNoSignScan({ lat: -37.81, lng: 144.96 }, null, null)}>Fake no sign</button>
    </div>
  ),
}))
vi.mock('./components/Clarify', () => ({
  default: (p: { clarification: { options: unknown[] }; onPick: (v: unknown) => void }) => (
    <button onClick={() => p.onPick(p.clarification.options[0])}>Fake pick</button>
  ),
}))
// Save hands App the result screen's answers (T4's ResultAnswers): the gate
// acknowledgements, and no permit (none is saved in these tests).
vi.mock('./components/ParkingResult', () => ({
  default: (p: { onLogSession: (answers: { gate_acks: GateAcks; permit_context: null }) => void; result: unknown }) => (
    <button
      ref={() => void resultProps.push({ result: p.result })}
      onClick={() =>
        p.onLogSession({
          gate_acks: resultAcks.next ?? { meter_ticket: null, permit_zone: null, accessible_permit: null },
          permit_context: null,
        })
      }
    >
      Fake log
    </button>
  ),
}))
vi.mock('./components/SessionLogger', () => ({
  default: (p: {
    signPhotoMeta?: unknown
    mode?: 'sign' | 'no-sign'
    rules: ParkingRules | null
    signPhoto: string | null
    draft?: LogDraft | null
    onComplete: (s: ParkingSession) => void
    onCancel: () => void
  }) => (
    <div ref={() => void loggerProps.push(p as unknown as Record<string, unknown>)}>
      <button
        onClick={() =>
          p.onComplete({
            id: p.mode === 'no-sign' ? 'new-no-sign' : 'new-1',
            arrived_at: new Date().toISOString(),
            location: { lat: -37.81, lng: 144.96, address: '1 Test St' },
            sign_photo: p.signPhoto,
            car_photo: null,
            rules: p.rules?.rules ?? '',
            observations: [],
            expires_at: null,
            confidence: p.rules?.confidence ?? 'low',
            ...(p.mode === 'no-sign' ? { no_sign: true } : {}),
            // As the real logger does: the draft's gate acknowledgements are saved on the record.
            ...(p.draft ? { gate_acks: { ...p.draft.gate_acks } } : {}),
          })
        }
      >
        Fake save
      </button>
      <button onClick={p.onCancel}>Fake cancel logging</button>
    </div>
  ),
}))
vi.mock('./components/ReminderOptions', () => ({
  default: () => <p>Fake reminders</p>,
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/pdf', () => ({
  // A cloud URL stays on the copy: as if the proxy couldn't fetch it.
  materializeRemotePhotos: async (s: ParkingSession) => s,
  pdfPhotoRoles: (s: ParkingSession) => [s.no_sign ? 'ambient' : 'sign', 'car'],
  downloadPdf: () => {},
}))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

function auth(signedIn: boolean): AuthContextValue {
  return {
    user: signedIn ? ({ userId: 'user-1', email: 'driver@example.com' } as AuthContextValue['user']) : null,
    loading: false,
    configured: signedIn,
    refresh: async () => {},
    signOut: () => {},
  }
}

const SIGNATURE: SignatureBundle = {
  schema: 'parkproof-evidence-v1',
  signed_at: '2026-05-21T08:00:03.000Z',
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'alias/parkproof-evidence-signing',
  canonical_payload: '{}',
  signature_base64: 'MEUCIQDexample',
}

function makeSession(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: 'data:image/jpeg;base64,SIGN',
    car_photo: null,
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    confidence: 'high',
    signature: SIGNATURE,
    ...overrides,
  }
}

function renderApp(signedIn = false) {
  return render(
    <AuthContext.Provider value={auth(signedIn)}>
      <App />
    </AuthContext.Provider>,
  )
}

let realEmptyLogDraft: () => LogDraft

beforeAll(async () => {
  await i18n.changeLanguage('en')
  realEmptyLogDraft = (await vi.importActual<typeof import('./lib/evidence-chain')>('./lib/evidence-chain')).emptyLogDraft
  mocks.emptyLogDraft.mockImplementation(() => realEmptyLogDraft())
})

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true, writable: true })
  for (const m of Object.values(mocks)) m.mockClear()
  loggerProps.length = 0
  resultProps.length = 0
  resultAcks.next = null
  mocks.installSigningTriggers.mockImplementation(() => mocks.uninstallSigningTriggers)
  mocks.scheduleDepartureCatchUp.mockImplementation(() => () => {})
  mocks.queueAddendum.mockImplementation((id, kind, data, options = {}) => appendAddendum(id, { kind, data, ...options }))
  // By default the phone refuses the location (the departure saves at once without one).
  geo.next = (_ok, fail) => fail({ code: 1 })
  geo.calls = 0
  Object.defineProperty(navigator, 'geolocation', { value: geo.api, configurable: true })
})

afterEach(() => {
  cleanup()
})

/**
 * The fake geolocation. `next` answers each high-accuracy request (the
 * departure fix); the home card's low-accuracy walk-back request is never
 * answered, so the card just shows no distance.
 */
type PositionAnswer = (
  ok: (pos: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
  fail: (err: { code: number }) => void,
) => void
const geo: {
  next: PositionAnswer
  calls: number
  api: { getCurrentPosition: (ok: never, fail: never, options?: PositionOptions) => void }
} = {
  next: () => {},
  calls: 0,
  api: {
    getCurrentPosition: (ok, fail, options) => {
      if (!options?.enableHighAccuracy) return
      geo.calls++
      geo.next(ok, fail)
    },
  },
}

/** "Confirm I've left" on the departure sheet. */
const confirmLeft = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('departure.confirm') }))

describe('App.handleEndSession — one end path', () => {
  it('from the home card: stamps ended_at and cancels push + in-tab reminders once', () => {
    saveSession(makeSession())
    renderApp(false)

    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    // The departure sheet asks first; nothing is stored yet.
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
    confirmLeft()

    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    // The sheet closes at once.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.cancelPushReminders).toHaveBeenCalledTimes(1)
    expect(mocks.cancelPushReminders).toHaveBeenCalledWith('rec-1')
    expect(mocks.cancelInTabReminders).toHaveBeenCalledTimes(1)
    expect(mocks.cancelInTabReminders).toHaveBeenCalledWith('rec-1')
    // The departure is signed once the grace period has passed.
    expect(mocks.scheduleDepartureCatchUp).toHaveBeenCalledTimes(1)
    expect(mocks.scheduleDepartureCatchUp).toHaveBeenCalledWith('rec-1')
    // Signed out: no cloud mirror.
    expect(mocks.mirrorSessionUpdateToCloud).not.toHaveBeenCalled()
    // The card leaves home straight away (records-changed re-derive).
    expect(screen.queryByRole('button', { name: i18n.t('active.iveLeftAria') })).toBeNull()
  })

  it('from the home card of an EXPIRED record that was never ended', () => {
    saveSession(makeSession({ expires_at: new Date(Date.now() - 30 * 60_000).toISOString() }))
    renderApp(false)

    expect(screen.getByText(/^Expired at /)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    // A late tap: the sheet names the phone time that will be recorded.
    expect(screen.getByRole('dialog').textContent).toMatch(/It will record .*won't show when the car actually left/)
    confirmLeft()

    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    expect(mocks.cancelPushReminders).toHaveBeenCalledTimes(1)
  })

  it('mirrors the end to the cloud when signed in, then the saved departure', async () => {
    saveSession(makeSession())
    renderApp(true)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    confirmLeft()
    expect(mocks.mirrorSessionUpdateToCloud).toHaveBeenCalledTimes(1)
    expect(mocks.mirrorSessionUpdateToCloud).toHaveBeenCalledWith('rec-1')
    await waitFor(() => expect(getSession('rec-1')?.departure).toBeDefined())
    expect(mocks.mirrorSessionUpdateToCloud).toHaveBeenCalledTimes(2)
  })

  it('after Confirm the opener is gone: focus goes to the home scan button, not <body>', () => {
    saveSession(makeSession())
    renderApp(false)
    const leave = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
    expect(leave.getAttribute('aria-haspopup')).toBe('dialog')
    leave.focus()
    fireEvent.click(leave)
    confirmLeft()
    expect(leave.isConnected).toBe(false)
    expect(document.activeElement?.id).toBe('home-scan')
  })

  describe('with a second record parked, the card moves on to it', () => {
    const SECOND_ADDRESS = '7 Test St, Melbourne VIC'
    /**
     * Two parked records: the card shows rec-1 and rec-2 is next. By default
     * both are within their limits and rec-1's ends first. With `expired`,
     * both are past their limits but still on Home (Home keeps a record for
     * 12 hours after its limit), and rec-1's limit passed more recently, so
     * the card shows it with the expired card's own I've left.
     */
    function twoParked({ expired = false } = {}) {
      const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString()
      saveSession(makeSession(expired ? { expires_at: inMinutes(-30) } : {}))
      saveSession(
        makeSession({
          id: 'rec-2',
          location: { lat: -37.8136, lng: 144.9631, address: SECOND_ADDRESS },
          ...(expired ? { arrived_at: inMinutes(-300), expires_at: inMinutes(-180) } : { expires_at: inMinutes(120) }),
        }),
      )
      renderApp(false)
      expect(screen.queryByText(SECOND_ADDRESS)).toBeNull()
    }
    /** A tap on the card's I've left: focused first, as a tap focuses a button in Chrome on Android (Safari, and Chrome on an iPhone, don't). */
    function tapIveLeft(): HTMLElement {
      const leave = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
      leave.focus()
      fireEvent.click(leave)
      return leave
    }
    /** Another tab ends rec-1: this tab hears it as a storage event, and the card moves on to rec-2. */
    function otherTabEndsRec1() {
      act(() => {
        const key = 'parkproof.sessions.v1'
        const records = (JSON.parse(localStorage.getItem(key) ?? '[]') as ParkingSession[]).map((s) =>
          s.id === 'rec-1' ? { ...s, ended_at: new Date().toISOString() } : s,
        )
        localStorage.setItem(key, JSON.stringify(records))
        window.dispatchEvent(new StorageEvent('storage', { key }))
      })
      expect(screen.getByText(SECOND_ADDRESS)).toBeTruthy()
    }
    /** The app must never move focus to the next record's I've left: its label doesn't say which record it ends. */
    function expectFocusOnHomeScan() {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByText(SECOND_ADDRESS)).toBeTruthy()
      const next = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
      expect(document.activeElement, "focus is on the next record's I've left").not.toBe(next)
      expect(document.activeElement?.id).toBe('home-scan')
    }

    it("Cancel gives focus back to the card's I've left, then Confirm sends it to the home scan button, as with one record", () => {
      twoParked()
      const leave = tapIveLeft()
      fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(leave)

      fireEvent.click(leave)
      confirmLeft()
      expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
      expect(getSession('rec-2')?.ended_at).toBeUndefined()
      expectFocusOnHomeScan()
      expect(leave.isConnected).toBe(false)
    })

    it("both past their limits: Confirm on the expired card's I've left sends focus to the home scan button", () => {
      twoParked({ expired: true })
      expect(screen.getByText(/^Expired at /)).toBeTruthy()
      tapIveLeft()
      confirmLeft()
      expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
      expect(getSession('rec-2')?.ended_at).toBeUndefined()
      expectFocusOnHomeScan()
    })

    it('rec-1 ended in another tab while the sheet was open: Cancel sends focus to the home scan button', () => {
      twoParked()
      tapIveLeft()
      otherTabEndsRec1()
      fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
      expect(getSession('rec-2')?.ended_at).toBeUndefined()
      expectFocusOnHomeScan()
    })

    it("rec-1 ended in another tab with no sheet open: focus drops to the page, never to rec-2's I've left", () => {
      twoParked()
      screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }).focus()
      otherTabEndsRec1()
      const next = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
      expect(document.activeElement, "focus is on the next record's I've left").not.toBe(next)
      // No sheet, so nothing gives focus back: it falls to the page, as it
      // does whenever a focused control is removed. Here, rec-1's limit
      // passing would move the card on in the same way, at App's next 30 s
      // tick.
      expect(document.activeElement).toBe(document.body)
    })
  })

  it('after Confirm on the record screen, focus goes to its status ("Ended")', () => {
    saveSession(makeSession())
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    const leave = screen.getByRole('button', { name: i18n.t('session.endSession') })
    expect(leave.getAttribute('aria-haspopup')).toBe('dialog')
    leave.focus()
    fireEvent.click(leave)
    confirmLeft()
    expect(document.activeElement?.id).toBe('record-status')
    // "Ended" with the tap time (fix list item 6).
    expect(document.activeElement?.textContent).toBe(
      i18n.t('session.endedAt', { when: endedStatusTime(getSession('rec-1')!, 'Australia/Melbourne') }),
    )
  })

  it('Cancel, Escape or a tap outside the sheet records nothing', () => {
    saveSession(makeSession())
    renderApp(false)
    const open = () => fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))

    open()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    clickOn(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()

    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    expect(getSession('rec-1')?.departure).toBeUndefined()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
    expect(mocks.scheduleDepartureCatchUp).not.toHaveBeenCalled()
    expect(mocks.queueAddendum).not.toHaveBeenCalled()
  })

  it('from the record screen: the same path runs once and the screen shows "Ended"', () => {
    saveSession(makeSession())
    // Open the record directly (notification deep link).
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)

    fireEvent.click(screen.getByRole('button', { name: i18n.t('session.endSession') }))
    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    confirmLeft()

    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    expect(mocks.cancelPushReminders).toHaveBeenCalledTimes(1)
    expect(mocks.cancelInTabReminders).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText(
        i18n.t('session.endedAt', { when: endedStatusTime(getSession('rec-1')!, 'Australia/Melbourne') }),
      ),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: i18n.t('session.endSession') })).toBeNull()
  })

  it('keeps the first tap time: ending an already-ended record changes nothing', () => {
    // Two copies of the home card can't both be tapped, but a stale view
    // (record ended in another tab) can still ask. Simulate that.
    const firstTap = '2026-05-21T09:00:00.000Z'
    saveSession(makeSession())
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    // Another tab ends the record without this screen re-rendering first.
    const raw = JSON.parse(localStorage.getItem('parkproof.sessions.v1')!) as ParkingSession[]
    raw[0].ended_at = firstTap
    localStorage.setItem('parkproof.sessions.v1', JSON.stringify(raw))

    // The record is already ended: no sheet opens, nothing changes.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('session.endSession') }))
    expect(screen.queryByRole('dialog')).toBeNull()

    expect(getSession('rec-1')?.ended_at).toBe(firstTap)
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
    expect(mocks.scheduleDepartureCatchUp).not.toHaveBeenCalled()
  })

  it('a record ended in another tab while the sheet is open: Confirm changes nothing', () => {
    const firstTap = '2026-05-21T09:00:00.000Z'
    saveSession(makeSession())
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    const raw = JSON.parse(localStorage.getItem('parkproof.sessions.v1')!) as ParkingSession[]
    raw[0].ended_at = firstTap
    localStorage.setItem('parkproof.sessions.v1', JSON.stringify(raw))

    confirmLeft()

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getSession('rec-1')?.ended_at).toBe(firstTap)
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
    expect(mocks.queueAddendum).not.toHaveBeenCalled()
  })

  it('clears the cached reminder list once the push cancel succeeded', async () => {
    const fireAt = new Date(Date.now() + 50 * 60_000).toISOString()
    mocks.cancelPushReminders.mockResolvedValueOnce({ ok: true, deleted: 1 })
    saveSession(makeSession({ push_reminders: [{ fire_at: fireAt }] }))
    renderApp(true)

    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    confirmLeft()

    await waitFor(() => expect(getSession('rec-1')?.push_reminders).toEqual([]))
    // Mirrored three times: the end, the cleared list and the saved departure.
    await waitFor(() => expect(mocks.mirrorSessionUpdateToCloud).toHaveBeenCalledTimes(3))
  })

  it('keeps the reminder list when another device owns the schedules (they may still fire)', async () => {
    const fireAt = new Date(Date.now() + 50 * 60_000).toISOString()
    mocks.cancelPushReminders.mockResolvedValueOnce({ ok: false, reason: 'not_owner' })
    saveSession(makeSession({ push_reminders: [{ fire_at: fireAt }] }))
    renderApp(false)

    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    confirmLeft()
    await waitFor(() => expect(mocks.cancelPushReminders).toHaveBeenCalledTimes(1))
    // Let the cancel's .then() run before asserting nothing was cleared.
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: fireAt }])
  })
})

describe('App departure flow (T1a)', () => {
  /** Hold the next fix until the test answers it. */
  function holdFix() {
    const held: { answer: Parameters<PositionAnswer>[0] | null } = { answer: null }
    geo.next = (ok) => {
      held.answer = ok
    }
    return held
  }
  const GPS_ARRIVAL = { lat: -37.8136, lng: 144.9631, address: '12 King St', source: 'gps' as const, accuracy_meters: 8 }

  it('the sheet starts one GPS fix when it opens and shows its status line', () => {
    const held = holdFix()
    saveSession(makeSession())
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))

    expect(geo.calls).toBe(1)
    expect(screen.getByRole('status').textContent).toBe(i18n.t('departure.locating'))
    act(() => held.answer!({ coords: { latitude: -37.8136, longitude: 144.9631, accuracy: 12 } }))
    expect(screen.getByRole('status').textContent).toBe('Location captured, ±12m')
  })

  it('a refused location reads "No location", and Confirm still ends the record', async () => {
    saveSession(makeSession())
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    expect(screen.getByRole('status').textContent).toBe(i18n.t('departure.noLocation'))
    confirmLeft()
    const endedAt = getSession('rec-1')?.ended_at
    expect(endedAt).toEqual(expect.any(String))
    await waitFor(() => expect(getSession('rec-1')?.departure).toBeDefined())
    expect(getSession('rec-1')?.departure).toEqual({ ended_at: endedAt, location: null, distance_from_arrival_m: null })
  })

  it('Confirm closes the sheet at once; the departure waits for the fix, then is saved and queued for signing', async () => {
    const held = holdFix()
    saveSession(makeSession({ location: GPS_ARRIVAL }))
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    confirmLeft()

    expect(screen.queryByRole('dialog')).toBeNull()
    const endedAt = getSession('rec-1')?.ended_at as string
    expect(endedAt).toEqual(expect.any(String))
    // Still waiting for the fix in the background.
    expect(getSession('rec-1')?.departure).toBeUndefined()
    expect(mocks.queueAddendum).not.toHaveBeenCalled()

    // About 200 m north of where the car was logged.
    act(() => held.answer!({ coords: { latitude: -37.8118, longitude: 144.9631, accuracy: 12 } }))
    await waitFor(() => expect(getSession('rec-1')?.departure).toBeDefined())

    const departure = getSession('rec-1')!.departure!
    expect(departure.ended_at).toBe(endedAt)
    expect(departure.location).toEqual({ lat: -37.8118, lng: 144.9631, accuracy_meters: 12, source: 'gps' })
    expect(departure.distance_from_arrival_m).toBeGreaterThan(190)
    expect(departure.distance_from_arrival_m).toBeLessThan(210)
    expect(mocks.queueAddendum).toHaveBeenCalledTimes(1)
    expect(mocks.queueAddendum).toHaveBeenCalledWith('rec-1', 'departure', {
      ended_at: endedAt,
      location: departure.location,
      distance_from_arrival_m: departure.distance_from_arrival_m,
      return_photos: [],
    })
    const stored = getSession('rec-1')!.addenda!.filter((a) => a.kind === 'departure')
    expect(stored).toHaveLength(1)
    expect(stored[0].bundle).toBeUndefined()
    // The catch-up is still scheduled for a tab that closes first.
    expect(mocks.scheduleDepartureCatchUp).toHaveBeenCalledWith('rec-1')
  })

  it('the record screen shows the tap (phone clock), "Not signed yet", and the distance line over 150 m', async () => {
    const held = holdFix()
    saveSession(makeSession({ location: GPS_ARRIVAL }))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('session.endSession') }))
    confirmLeft()
    act(() => held.answer!({ coords: { latitude: -37.8118, longitude: 144.9631, accuracy: 12 } }))

    expect(await screen.findByText(/^Your phone was 2\d\d m from where you parked/)).toBeTruthy()
    expect(screen.getByText(/^You tapped I've left at .* \(phone clock\)\.$/)).toBeTruthy()
    expect(screen.getAllByText(i18n.t('verifier.link.pending')).length).toBeGreaterThan(0)
  })
})

describe('Home card order', () => {
  it('a live countdown is the main card; an expired, un-ended record waits behind "+1 more"', () => {
    saveSession(
      makeSession({
        id: 'stale',
        arrived_at: new Date(Date.now() - 5 * 3600_000).toISOString(),
        expires_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
      }),
    )
    saveSession(makeSession({ id: 'live' }))
    renderApp(false)

    expect(screen.queryByText(/^Expired at /)).toBeNull()
    expect(screen.getByText(i18n.t('active.morePill', { count: 1 }))).toBeTruthy()
  })
})

describe('App and the signing queue', () => {
  it('runs the signing sweep on mount, installs its triggers, and removes them on unmount', () => {
    const { unmount } = renderApp(false)
    expect(mocks.runSigningSweep).toHaveBeenCalledTimes(1)
    expect(mocks.installSigningTriggers).toHaveBeenCalledTimes(1)
    unmount()
    expect(mocks.uninstallSigningTriggers).toHaveBeenCalledTimes(1)
  })

  it('mirrors newly signed records to the cloud only while signed in', () => {
    renderApp(true)
    const listener = mocks.setSignedRecordListener.mock.calls.at(-1)?.[0] as ((id: string) => void) | null
    expect(typeof listener).toBe('function')
    listener!('rec-9')
    expect(mocks.mirrorSessionUpdateToCloud).toHaveBeenCalledWith('rec-9')
    cleanup()

    mocks.setSignedRecordListener.mockClear()
    renderApp(false)
    expect(mocks.setSignedRecordListener).toHaveBeenCalledWith(null)
    expect(mocks.setSignedRecordListener.mock.calls.every((c) => c[0] === null)).toBe(true)
  })
})

describe('App save path: the draft and the prepared record', () => {
  const variant = (label: string) => ({
    label,
    rules: `2P ${label}`,
    observations: [],
    can_park_now: true,
    until: null,
    duration_minutes: 120,
  })
  const RESULT: ParkingRules = {
    rules: '2P left, 1P right',
    observations: [],
    can_park_now: true,
    until: null,
    duration_minutes: 120,
    confidence: 'high',
    clarification: { question: 'Which side?', options: [variant('Left side'), variant('Right side')] },
  }
  const HEX64 = /^[0-9a-f]{64}$/
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  /** At the moment signNewRecord runs, the prepared record must already be stored. */
  const storedAtSignTime: Array<ParkingSession | undefined> = []
  beforeEach(() => {
    storedAtSignTime.length = 0
    mocks.signNewRecord.mockImplementation((id: string) => {
      storedAtSignTime.push(getSession(id))
    })
  })

  it('scan, clarify, result, logging (cancel and back), save: one draft all the way to signNewRecord', async () => {
    mocks.translateSign.mockResolvedValueOnce(RESULT)
    renderApp(false)
    click('Fake start scan')
    click('Fake capture')
    // handleCapture makes the scan's draft once.
    await screen.findByRole('button', { name: 'Fake pick' })
    expect(mocks.emptyLogDraft).toHaveBeenCalledTimes(1)
    const scanDraft = mocks.emptyLogDraft.mock.results[0].value as LogDraft

    click('Fake pick') // clarify -> result
    click('Fake log') // result -> logging
    click('Fake cancel logging') // logging -> result
    click('Fake log') // result -> logging again
    click('Fake save')

    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const [id, draft] = mocks.signNewRecord.mock.calls[0]
    expect(id).toBe('new-1')
    // The very draft made for this scan, still empty.
    expect(draft).toBe(scanDraft)
    expect(draft).toEqual(realEmptyLogDraft())
    expect(mocks.emptyLogDraft).toHaveBeenCalledTimes(1)

    // Prepared before it was stored: chain key and link-0 photo hashes.
    const stored = storedAtSignTime[0]
    expect(stored?.chain_key).toMatch(HEX64)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SIGN_BYTES)))
    const signHash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
    expect(stored?.v1_hashes).toEqual({ sign: signHash, car: null, ambient: null })
    // The picked side reached the logger.
    expect(stored?.rules).toBe('2P Left side')
    expect(getSession('new-1')?.chain_key).toBe(stored?.chain_key)
    await screen.findByText('Fake reminders')
  })

  it('a ticked pay gate on the result screen is saved on the record and queued in its arrival_context', async () => {
    mocks.translateSign.mockResolvedValueOnce({ ...RESULT, clarification: null, requires_ticket: true })
    resultAcks.next = { meter_ticket: true, permit_zone: null, accessible_permit: null }
    // What signNewRecord does, without the signing: queue link 1 from the
    // saved record and the draft.
    mocks.signNewRecord.mockImplementation((id: string, draft: LogDraft) => {
      const saved = getSession(id)
      if (saved) appendAddendum(id, { kind: 'arrival_context', data: buildArrivalContext(saved, draft) })
    })
    renderApp(false)
    click('Fake start scan')
    click('Fake capture')
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))

    const ACKS = { meter_ticket: true, permit_zone: null, accessible_permit: null }
    // The logger got them in its draft (it opens the proof section from them).
    expect((loggerProps.at(-1)?.draft as LogDraft).gate_acks).toEqual(ACKS)
    click('Fake save')

    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const [id, draft] = mocks.signNewRecord.mock.calls[0]
    expect(draft.gate_acks).toEqual(ACKS)
    // The rest of the scan's draft is unchanged.
    expect({ ...draft, gate_acks: null }).toEqual({ ...realEmptyLogDraft(), gate_acks: null })
    const saved = getSession(id)
    expect(saved?.gate_acks).toEqual(ACKS)
    const link1 = saved?.addenda?.find((a) => a.kind === 'arrival_context')
    expect(link1?.data.gate_acks).toEqual(ACKS)
  })

  it('a sign with no gate keeps every gate as not asked', async () => {
    mocks.translateSign.mockResolvedValueOnce({ ...RESULT, clarification: null })
    renderApp(false)
    click('Fake start scan')
    click('Fake capture')
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))
    click('Fake save')

    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const [id, draft] = mocks.signNewRecord.mock.calls[0]
    // Still the scan's own draft: nothing was acknowledged.
    expect(draft).toBe(mocks.emptyLogDraft.mock.results[0].value)
    expect(getSession(id)?.gate_acks).toEqual({ meter_ticket: null, permit_zone: null, accessible_permit: null })
    expect(buildArrivalContext(getSession(id)!, draft).gate_acks).toBeNull()
  })

  it('the no-sign path saves a prepared record with an empty draft', async () => {
    renderApp(false)
    click('Fake start scan')
    click('Fake no sign')
    click('Fake save')

    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const [id, draft] = mocks.signNewRecord.mock.calls[0]
    expect(id).toBe('new-no-sign')
    expect(draft).toEqual(realEmptyLogDraft())
    const stored = storedAtSignTime[0]
    expect(stored?.no_sign).toBe(true)
    expect(stored?.chain_key).toMatch(HEX64)
    expect(stored?.v1_hashes).toEqual({ sign: null, car: null, ambient: null })
  })
})

describe('App and the photo store (T0b2)', () => {
  let photos: ReturnType<typeof createMemoryPhotoBackend>
  const jpeg = (text: string) => 'data:image/jpeg;base64,' + btoa(text)
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const photoKeys = (id: string) => [...photos.records.keys()].filter((k) => k.startsWith(`${id}/`))
  const RESULT: ParkingRules = {
    rules: '2P',
    observations: [],
    can_park_now: true,
    until: null,
    duration_minutes: 120,
    confidence: 'high',
    clarification: null,
  }

  beforeEach(() => {
    photos = createMemoryPhotoBackend()
    setPhotoBackendForTests(photos)
  })
  afterEach(() => setPhotoBackendForTests(null))

  it('Delete on the record screen runs the one delete path: record, photos, cloud copy, signing state, reminders', async () => {
    const sha = await putPhoto('rec-1', jpeg('sign'))
    await putPhoto('other', jpeg('other'))
    saveSession(
      makeSession({
        sign_photo: null,
        photos: [{ role: 'sign', sha256: sha, captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' }],
      }),
    )
    markEndedOnThisDevice('rec-1')
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(true)

    click(i18n.t('session.deleteSession'))

    expect(getSession('rec-1')).toBeUndefined()
    await waitFor(() => expect(photoKeys('rec-1')).toEqual([]))
    expect(photoKeys('other')).toHaveLength(1)
    expect(mocks.deleteCloudSession).toHaveBeenCalledWith('rec-1')
    // Kept until the server confirms it, so a delete that fails is sent again.
    expect([...pendingDeletes().keys()]).toEqual(['rec-1'])
    // The signing state of a record that is gone, as for one deleted elsewhere.
    expect(isEndedOnThisDevice('rec-1')).toBe(false)
    expect(mocks.cancelPushReminders).toHaveBeenCalledWith('rec-1')
    expect(mocks.cancelInTabReminders).toHaveBeenCalledWith('rec-1')
    // Back to History.
    expect(await screen.findByText(i18n.t('history.header'))).toBeTruthy()
  })

  it('signed out, Delete leaves the cloud alone for now, and keeps the delete for the sync after a sign-in', () => {
    saveSession(makeSession())
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    click(i18n.t('session.deleteSession'))
    expect(getSession('rec-1')).toBeUndefined()
    expect(mocks.deleteCloudSession).not.toHaveBeenCalled()
    expect([...pendingDeletes().keys()]).toEqual(['rec-1'])
  })

  it('startup GC deletes old photos of records that no longer exist, and nothing else', async () => {
    saveSession(makeSession({ id: 'rec-1' }))
    const old = Date.now() - ORPHAN_PHOTO_AGE_MS - 60_000
    const seeds: Array<[string, number]> = [
      [`rec-1/${'1'.repeat(64)}`, old],
      [`gone/${'2'.repeat(64)}`, old],
      [`logging-now/${'3'.repeat(64)}`, Date.now()],
    ]
    for (const [key, created_at] of seeds) {
      photos.records.set(key, {
        key,
        session_id: key.split('/')[0],
        sha256: key.split('/')[1],
        type: 'image/jpeg',
        bytes: new Uint8Array([1]).buffer,
        created_at,
      })
    }
    renderApp(false)
    await waitFor(() => expect(photos.records.has(`gone/${'2'.repeat(64)}`)).toBe(false))
    expect(photos.records.has(`rec-1/${'1'.repeat(64)}`)).toBe(true)
    expect(photos.records.has(`logging-now/${'3'.repeat(64)}`)).toBe(true)
  })

  it('startup GC is skipped when the saved records cannot be read: unreadable is not "no records"', async () => {
    localStorage.setItem('parkproof.sessions.v1', '{"truncated": [')
    const key = `rec-unreadable/${'4'.repeat(64)}`
    photos.records.set(key, {
      key,
      session_id: 'rec-unreadable',
      sha256: '4'.repeat(64),
      type: 'image/jpeg',
      bytes: new Uint8Array([1]).buffer,
      created_at: Date.now() - ORPHAN_PHOTO_AGE_MS - 60_000,
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      renderApp(false)
      await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('startup sweep skipped')))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(photos.records.has(key)).toBe(true)
    } finally {
      warn.mockRestore()
    }
  })

  it('the scan capture metadata reaches the logger', async () => {
    mocks.translateSign.mockResolvedValueOnce(RESULT)
    renderApp(false)
    click('Fake start scan')
    click('Fake capture with meta')
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))
    await screen.findByRole('button', { name: 'Fake save' })
    expect(loggerProps.at(-1)?.signPhotoMeta).toEqual({ captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' })
  })

  it("the scan's draft reaches the logger (for its gates), and the same draft is signed after the save", async () => {
    mocks.translateSign.mockResolvedValueOnce(RESULT)
    renderApp(false)
    click('Fake start scan')
    click('Fake capture with meta')
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))
    await screen.findByRole('button', { name: 'Fake save' })
    const draft = loggerProps.at(-1)?.draft as LogDraft
    expect(draft).toEqual(realEmptyLogDraft())
    click('Fake save')
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    expect(mocks.signNewRecord.mock.calls[0][1]).toBe(draft)
  })

  it('return photos taken on the departure sheet go into the departure part and the record (T2)', async () => {
    saveSession(makeSession())
    const { container } = renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.iveLeftAria') }))
    const toggleName = i18n.t('departure.condition.toggle').replace(/[()]/g, '\\$&')
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + toggleName) }))
    const input = container.querySelector<HTMLInputElement>('input[data-role="return-front"]')!
    fireEvent.change(input, { target: { files: [new File(['after'], 'after.jpg', { type: 'image/jpeg', lastModified: Date.now() })] } })
    await screen.findByText(i18n.t('photoGrid.saved'))
    confirmLeft()
    expect(getSession('rec-1')!.ended_at).toBeDefined()
    await waitFor(() => expect(getSession('rec-1')!.addenda?.some((a) => a.kind === 'departure')).toBe(true))
    const s = getSession('rec-1')!
    const dep = s.addenda!.find((a) => a.kind === 'departure')!
    const returnPhotos = (dep.data as { return_photos: Array<{ role: string; sha256: string }> }).return_photos
    expect(returnPhotos.map((p) => p.role)).toEqual(['return-front'])
    expect(s.photos).toEqual(returnPhotos)
    expect(photoKeys('rec-1')).toEqual([`rec-1/${returnPhotos[0].sha256}`])
  })

  it('without capture metadata only "library" is claimed for the sign photo', async () => {
    mocks.translateSign.mockResolvedValueOnce(RESULT)
    renderApp(false)
    click('Fake start scan')
    click('Fake capture')
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))
    await screen.findByRole('button', { name: 'Fake save' })
    expect(loggerProps.at(-1)?.signPhotoMeta).toMatchObject({ source: 'library' })
  })

  it('Re-check reads the sign photo through the photo store and keeps its capture metadata', async () => {
    const url = jpeg('stored-sign')
    const sha = await putPhoto('rec-1', url)
    const ref = { role: 'sign' as const, sha256: sha, captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' as const }
    saveSession(makeSession({ sign_photo: null, photos: [ref] }))
    mocks.refreshInterpretation.mockResolvedValueOnce({ ...RESULT, rules: 'x' })
    renderApp(false)

    // Offered once the photo has loaded (T0b4: loading can include a cloud fetch).
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('active.recheckSub') }))
    fireEvent.click(await screen.findByRole('button', { name: 'Fake log' }))
    await screen.findByRole('button', { name: 'Fake save' })
    const props = loggerProps.at(-1)!
    expect(props.signPhoto).toBe(url)
    expect(props.signPhotoMeta).toEqual({ captured_at: ref.captured_at, source: 'camera_input' })
  })

  it('Re-check of a record whose sign photo bytes are gone by the tap goes to a fresh scan', async () => {
    const sha = await putPhoto('rec-1', jpeg('soon-gone'))
    saveSession(
      makeSession({
        sign_photo: null,
        photos: [{ role: 'sign', sha256: sha, captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' }],
      }),
    )
    renderApp(false)
    const button = await screen.findByRole('button', { name: i18n.t('active.recheckSub') })
    // The bytes go (another tab deleted the record's photos) after the card showed the button.
    photos.records.delete(`rec-1/${sha}`)
    fireEvent.click(button)
    expect(await screen.findByRole('button', { name: 'Fake capture' })).toBeTruthy()
    expect(mocks.refreshInterpretation).not.toHaveBeenCalled()
  })

  it('the home card offers Re-check only once the sign photo has loaded, never while it loads', async () => {
    const sha = await putPhoto('rec-1', jpeg('slow-sign'))
    saveSession(
      makeSession({
        sign_photo: null,
        photos: [{ role: 'sign', sha256: sha, captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' }],
      }),
    )
    renderApp(false)
    // First paint: the photo is still loading, so there is no button to tap.
    expect(screen.queryByRole('button', { name: i18n.t('active.recheckSub') })).toBeNull()
    expect(await screen.findByRole('button', { name: i18n.t('active.recheckSub') })).toBeTruthy()
  })

  it("the record screen's cloud-photo warning shows only once an older record's cloud photo failed to load", async () => {
    saveSession(makeSession({ sign_photo: 'https://s3.test/get/user-1/rec-1/sign.jpg' }))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(true)
    const img = await screen.findByRole('img', { name: i18n.t('session.signPhotoAlt') })
    // A freshly minted URL normally loads: no warning above a photo that is there.
    expect(screen.queryByText(i18n.t('session.exportPhotoWarning'))).toBeNull()
    fireEvent.error(img)
    expect(await screen.findByText(i18n.t('session.exportPhotoWarning'))).toBeTruthy()
  })

  it('the cloud-photo warning also shows after an export that could not fetch a photo it draws', async () => {
    // The surroundings photo isn't drawn for a sign record, so its URL doesn't count.
    saveSession(makeSession({ ambient_photo: 'https://s3.test/get/user-1/rec-1/ambient.jpg' }))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(true)
    click(i18n.t('session.exportAsPdf'))
    // Tapped while the PDF code is still loading, so it gets the real file, not the mock
    // (settle-imports.ts). On a busy PC that can take longer than the usual second.
    await waitFor(() => expect(screen.getByRole('button', { name: i18n.t('session.exportAsPdf') })).toBeTruthy(), { timeout: 4000 })
    expect(screen.queryByText(i18n.t('session.exportPhotoWarning'))).toBeNull()
    cleanup()

    saveSession({ ...makeSession({ car_photo: 'https://s3.test/get/user-1/rec-1/car.jpg' }), id: 'rec-2' })
    window.history.replaceState({}, '', '/app/?session=rec-2')
    renderApp(true)
    click(i18n.t('session.exportAsPdf'))
    expect(await screen.findByText(i18n.t('session.exportPhotoWarning'))).toBeTruthy()
  })

  it('the home card stops offering Re-check once it knows the sign photo bytes are not on this device', async () => {
    saveSession(
      makeSession({
        sign_photo: null,
        photos: [{ role: 'sign', sha256: '8'.repeat(64), captured_at: '2026-10-20T00:58:00.000Z', source: 'camera_input' }],
      }),
    )
    renderApp(false)
    await waitFor(() => expect(screen.queryByRole('button', { name: i18n.t('active.recheckSub') })).toBeNull())
  })

  it('a double tap on Re-check starts one refresh', async () => {
    saveSession(makeSession())
    mocks.refreshInterpretation.mockResolvedValueOnce({ ...RESULT, rules: 'x' })
    renderApp(false)
    const button = screen.getByRole('button', { name: i18n.t('active.recheckSub') })
    fireEvent.click(button)
    fireEvent.click(button)
    await screen.findByRole('button', { name: 'Fake log' })
    expect(mocks.refreshInterpretation).toHaveBeenCalledTimes(1)
  })

  it('a re-check answer reaches the result screen marked as a re-check, a fresh scan does not (T9 telemetry)', async () => {
    // The flag is what the result screen reports as is_refresh. App marks
    // it itself, so it doesn't depend on refreshInterpretation's copy
    // surviving however the result object is built.
    saveSession(makeSession())
    mocks.refreshInterpretation.mockResolvedValueOnce({ ...RESULT, rules: 'x' })
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('active.recheckSub') }))
    await screen.findByRole('button', { name: 'Fake log' })
    expect(resultProps.at(-1)?.result).toMatchObject({ is_refresh: true, rules: makeSession().rules })
    cleanup()

    resultProps.length = 0
    localStorage.clear()
    mocks.translateSign.mockResolvedValueOnce(RESULT)
    renderApp(false)
    click('Fake start scan')
    click('Fake capture')
    await screen.findByRole('button', { name: 'Fake log' })
    expect((resultProps.at(-1)?.result as ParkingRules).is_refresh).toBeUndefined()
  })

  it('a second save of the same record id moves on like a save: no error screen, the first save stands', async () => {
    saveSession(makeSession({ id: 'new-no-sign', rules: 'first' }))
    const sha = await putPhoto('new-no-sign', jpeg('kept'))
    renderApp(false)
    click(i18n.t('home.scanAnother'))
    click('Fake no sign')
    click('Fake save')
    // On to the saved record's reminders, not stuck on a logger whose Save is disabled.
    expect(await screen.findByText('Fake reminders')).toBeTruthy()
    expect(screen.queryByText(i18n.t('errors.somethingWrong'))).toBeNull()
    expect(getSession('new-no-sign')?.rules).toBe('first')
    expect(mocks.signNewRecord).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(photos.records.has(`new-no-sign/${sha}`)).toBe(true)
  })
})

// Review of the field-test build: before the pull on return there was no
// automatic re-sync, so the banner was always accurate until Retry. Now a
// later pull can reach the cloud by itself, and the banner must go then.
describe("The 'couldn't load your records' banner", () => {
  // Audit A11Y-04: a region that arrives with its text isn't read out, so the
  // banner's status region is on Home while a sync can run, before it fails.
  it('lands in a status region that was on Home before the sync failed, so a screen reader says it', async () => {
    let answer!: (result: { uploaded: number; pulled: number; alreadyInSync: number; listFailed: boolean }) => void
    mocks.performInitialSync.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    renderApp(true)
    await waitFor(() => expect(mocks.performInitialSync).toHaveBeenCalledTimes(1))
    const before = screen.queryAllByRole('status')
    await act(async () => answer({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: true }))
    const banner = await screen.findByText(i18n.t('errors.syncFailed'))
    expect(before).toContain(banner.closest('[role="status"]'))
  })

  it('clears once a later pull on return reaches the cloud', async () => {
    const result = { uploaded: 0, pulled: 0, alreadyInSync: 0, merged: 0 }
    mocks.performInitialSync
      .mockResolvedValueOnce({ ...result, listFailed: true })
      .mockResolvedValueOnce({ ...result, listFailed: false })
    renderApp(true)
    expect(await screen.findByText(i18n.t('errors.syncFailed'))).toBeTruthy()

    // The driver comes back to the app more than a minute later.
    const realNow = Date.now.bind(Date)
    const now = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + SYNC_ON_RETURN_INTERVAL_MS + 1_000)
    try {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await waitFor(() => expect(screen.queryByText(i18n.t('errors.syncFailed'))).toBeNull())
      expect(mocks.performInitialSync).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })
})

// Audit A11Y-09: the notice that records were deleted to make space used to
// vanish after 7 seconds, and the loss was recorded nowhere.
describe('Save-time notices', () => {
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const evicted = () => i18n.t('errors.storageEvicted', { count: 2 })
  /** Quota recovery made space during a write, as storage.ts reports it. */
  const recovered = (report: { evicted: number; trimmedPhotosFrom: number }) =>
    act(() => {
      window.dispatchEvent(new CustomEvent(STORAGE_RECOVERED_EVENT, { detail: report }))
    })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('records deleted to make space: the toast stays until it is closed, and History keeps the news', async () => {
    saveSession(makeSession())
    renderApp(false)
    await screen.findByRole('button', { name: i18n.t('active.iveLeftAria') })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    recovered({ evicted: 2, trimmedPhotosFrom: 1 })
    const toast = screen.getByText(evicted()).closest<HTMLElement>('[role="alert"]')!
    expect(loadStorageNotice()).toEqual({ at: expect.any(String), evicted: 2, trimmedPhotosFrom: 1 })
    act(() => {
      vi.advanceTimersByTime(10 * 60_000)
    })
    expect(toast.isConnected).toBe(true)
    vi.useRealTimers()
    fireEvent.click(within(toast).getByRole('button', { name: i18n.t('common.close') }))
    expect(screen.queryByText(evicted())).toBeNull()
    // Closing the toast leaves the news for History, until it is closed there.
    expect(loadStorageNotice()).toMatchObject({ evicted: 2, trimmedPhotosFrom: 1 })
  })

  it("a photo that didn't back up never replaces a storage notice still showing", async () => {
    mocks.mirrorSessionToCloud.mockResolvedValueOnce({ photoFailed: true })
    saveSession(makeSession())
    renderApp(true)
    recovered({ evicted: 2, trimmedPhotosFrom: 0 })
    click(i18n.t('home.scanAnother'))
    click('Fake no sign')
    click('Fake save')
    expect(await screen.findByText('Fake reminders')).toBeTruthy()
    await waitFor(() => expect(mocks.mirrorSessionToCloud).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(screen.getByText(evicted())).toBeTruthy()
    expect(screen.queryByText(i18n.t('errors.photoSyncFailed'))).toBeNull()
  })

  it("on its own, the photo that didn't back up is said", async () => {
    mocks.mirrorSessionToCloud.mockResolvedValueOnce({ photoFailed: true })
    saveSession(makeSession())
    renderApp(true)
    click(i18n.t('home.scanAnother'))
    click('Fake no sign')
    click('Fake save')
    expect(await screen.findByText(i18n.t('errors.photoSyncFailed'))).toBeTruthy()
  })

  // The delta review (D5, UI-N3): each screen's toast read the storage notice out again, so App hands every toast
  // the notice one has read out. The fourth review (R4-C1, R4-C4, R4-UI-1): nothing tested App's half of that, and
  // a new notice on the next screen, moving into the alert region, left the room measured on its old box and
  // dropped focus from its Close.
  it('a notice read out on Home is not read out again on the next screen, and a new one there is, keeping focus and room', async () => {
    const real = HTMLElement.prototype.getBoundingClientRect
    // The toast's box as a browser measures it: 150 px above the bottom while on the page, 0 once off it.
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!(this.classList.contains('fixed') && this.classList.contains('z-40'))) return real.call(this)
      return this.isConnected ? new DOMRect(16, window.innerHeight - 150, 358, 134) : new DOMRect(0, 0, 0, 0)
    })
    try {
      saveSession(makeSession())
      renderApp(false)
      await screen.findByRole('button', { name: i18n.t('active.iveLeftAria') })
      recovered({ evicted: 2, trimmedPhotosFrom: 0 })
      expect(screen.getByText(evicted()).closest('[role="alert"]')).not.toBeNull()
      click(i18n.t('home.scanAnother'))
      click('Fake no sign')
      click('Fake save')
      expect(await screen.findByText('Fake reminders')).toBeTruthy()
      // On the reminder screen it shows, with its Close, outside the alert region: not read out again.
      expect(screen.getByText(evicted()).closest('[role="alert"]')).toBeNull()
      const close = screen.getByRole('button', { name: i18n.t('common.close') })
      act(() => close.focus())
      // A new notice there is read out, focus stays on Close, and the room is the new box's.
      recovered({ evicted: 3, trimmedPhotosFrom: 0 })
      const region = screen.getByText(i18n.t('errors.storageEvicted', { count: 3 })).closest<HTMLElement>('[role="alert"]')
      expect(region).not.toBeNull()
      expect(document.activeElement).toBe(within(region!).getByRole('button', { name: i18n.t('common.close') }))
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      expect(document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
    } finally {
      rects.mockRestore()
    }
  })
})

// A device still signed in to a deleted account (another device after
// Delete forever on the first, or the first itself when the answer to its
// Delete forever was lost): its listing is refused (410
// ERR_ACCOUNT_DELETED) and the AuthProvider signs it out. It used to say
// nothing, and with no records here it showed "Couldn't load your saved
// records" with a Retry that did nothing.
describe('An account that was deleted', () => {
  const syncResult = { uploaded: 0, pulled: 0, alreadyInSync: 0, merged: 0 }

  it('Home says so, and that the records here stay, until the driver closes it', async () => {
    const dismissAccountDeletedNotice = vi.fn()
    render(
      <AuthContext.Provider value={{ ...auth(false), configured: true, accountDeletedNotice: true, dismissAccountDeletedNotice }}>
        <App />
      </AuthContext.Provider>,
    )
    const notice = (await screen.findByText(i18n.t('settings.accountDeletedNotice'))).closest('div')!
    fireEvent.click(within(notice).getByRole('button', { name: i18n.t('common.close') }))
    expect(dismissAccountDeletedNotice).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(i18n.t('errors.syncFailed'))).toBeNull()
  })

  it("a listing refused for that reason never raises the couldn't-load banner", async () => {
    const refused = { ...syncResult, listFailed: true, accountDeleted: true }
    mocks.performInitialSync.mockResolvedValueOnce(refused)
    renderApp(true)
    await waitFor(() => expect(mocks.performInitialSync).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(screen.queryByText(i18n.t('errors.syncFailed'))).toBeNull()
  })

  it('signed out, the banner goes: no sync runs then, so its Retry would do nothing', async () => {
    mocks.performInitialSync.mockResolvedValueOnce({ ...syncResult, listFailed: true })
    const view = renderApp(true)
    expect(await screen.findByText(i18n.t('errors.syncFailed'))).toBeTruthy()
    view.rerender(
      <AuthContext.Provider value={auth(false)}>
        <App />
      </AuthContext.Provider>,
    )
    expect(screen.queryByText(i18n.t('errors.syncFailed'))).toBeNull()

    // Signing in again doesn't bring the old banner back while the new sync runs.
    mocks.performInitialSync.mockImplementationOnce(() => new Promise(() => {}))
    view.rerender(
      <AuthContext.Provider value={auth(true)}>
        <App />
      </AuthContext.Provider>,
    )
    await waitFor(() => expect(mocks.performInitialSync).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(i18n.t('errors.syncFailed'))).toBeNull()
  })
})

describe('Street sweeping and weekly reminders (T5a)', () => {
  // Every day, so its next occurrence is always within 24 hours.
  const DAILY = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    label: '',
    kind: 'street_cleaning',
    days: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
    start: '07:00',
    end: '09:00',
    frequency: 'weekly',
    nth: [],
    anchor_date: '2026-01-01',
    timezone: 'Australia/Melbourne',
    address: null,
    remind_evening_before: null,
    remind_minutes_before: 60,
    push: false,
    paused: false,
    sequence: 0,
  }

  it('home has a row that opens the recurring view, and shows the next occurrence inline', () => {
    saveSession(makeSession({ ended_at: new Date().toISOString() }))
    localStorage.setItem('parkproof.recurring.v1', JSON.stringify([DAILY]))
    renderApp(false)
    const row = screen.getByRole('button', { name: /Street sweeping and weekly reminders/ })
    expect(row.textContent).toMatch(/Next: Street sweeping|Street sweeping is on now/)
    fireEvent.click(row)
    expect(screen.getByRole('heading', { name: 'Weekly reminders' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.backToHome') }))
    expect(screen.getByRole('button', { name: /Street sweeping and weekly reminders/ })).toBeTruthy()
  })

  it('keeps the row off a first visit with nothing saved, like History', () => {
    renderApp(false)
    expect(screen.queryByRole('button', { name: /Street sweeping and weekly reminders/ })).toBeNull()
  })

  it('opens the recurring view from its notification link', () => {
    window.history.replaceState({}, '', '/app/?recurring=open')
    renderApp(false)
    expect(screen.getByRole('heading', { name: 'Weekly reminders' })).toBeTruthy()
    expect(window.location.search).toBe('')
  })
})

describe('The one-time backup prompt (T2)', () => {
  it("opened over Home's card, then the record ends in another tab: Not now sends focus to the scan button", async () => {
    saveSession(makeSession({ signature: undefined }))
    renderApp(false)
    const leave = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
    leave.focus()
    fireEvent.click(leave)
    // Link 0 is signed while the departure sheet is open: the prompt waits.
    act(() => {
      setArrivalSignature('rec-1', {
        ...SIGNATURE,
        schema: 'parkproof-evidence-v1',
        canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
      })
    })
    // Cancel gives focus back to I've left, and the prompt opens over Home.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
    expect(await screen.findByText(i18n.t('backupPrompt.title'))).toBeTruthy()
    // The record ends in another tab, and its card takes I've left with it.
    act(() => {
      const key = 'parkproof.sessions.v1'
      const records = (JSON.parse(localStorage.getItem(key) ?? '[]') as ParkingSession[]).map((s) =>
        s.id === 'rec-1' ? { ...s, ended_at: new Date().toISOString() } : s,
      )
      localStorage.setItem(key, JSON.stringify(records))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    })
    expect(screen.queryByRole('button', { name: i18n.t('active.iveLeftAria') })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement?.id).toBe('home-scan')
  })

  it.each([
    ['Not now', () => void fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))],
    ['a back press', () => act(() => window.history.back())],
  ])("opened by the record's Back, whose button left with its screen: %s gives focus back to Home's title", async (_name, closeIt) => {
    saveSession(makeSession({ signature: undefined }))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    // Link 0 is signed in the background: with no tap yet, the prompt waits.
    act(() => {
      setArrivalSignature('rec-1', {
        ...SIGNATURE,
        schema: 'parkproof-evidence-v1',
        canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
      })
    })
    await act(async () => {})
    expect(screen.queryByText(i18n.t('backupPrompt.title'))).toBeNull()
    // The tap focuses Back first, as Chrome on Android does.
    const back = screen.getByRole('button', { name: i18n.t('common.backToHome') })
    back.focus()
    fireEvent.click(back)
    expect(await screen.findByText(i18n.t('backupPrompt.title'))).toBeTruthy()
    expect(back.isConnected).toBe(false)
    closeIt()
    await act(async () => {})
    expect(screen.queryByRole('dialog')).toBeNull()
    // Where the change of screen had put it, before the prompt opened over it.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'ParkProof' }))
  })

  it.each([
    ['Not now', () => void fireEvent.click(screen.getByRole('button', { name: i18n.t('backupPrompt.dismiss') }))],
    ['a back press', () => act(() => window.history.back())],
  ])("opened over History, by the record's Back: %s sends focus to the screen's heading", async (_name, closeIt) => {
    saveSession(makeSession({ signature: undefined }))
    renderApp(false)
    // Each tap focuses its button first, as Chrome on Android does.
    const tap = async (name: RegExp) => {
      const button = screen.getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
      await act(async () => {})
      return button
    }
    await tap(new RegExp(`^${i18n.t('home.history')}`))
    await tap(/12 King St/)
    // Link 0 is signed in the background while the record is open: with no
    // tap since, the prompt waits for the next screen.
    act(() => {
      setArrivalSignature('rec-1', {
        ...SIGNATURE,
        schema: 'parkproof-evidence-v1',
        canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
      })
    })
    await act(async () => {})
    expect(screen.queryByText(i18n.t('backupPrompt.title'))).toBeNull()
    const back = await tap(new RegExp(i18n.t('common.backToHistory')))
    expect(await screen.findByText(i18n.t('backupPrompt.title'))).toBeTruthy()
    expect(back.isConnected).toBe(false)
    closeIt()
    await act(async () => {})
    expect(screen.queryByRole('dialog')).toBeNull()
    const heading = screen.getByRole('heading', { name: i18n.t('history.header') })
    expect(document.activeElement).toBe(heading)
    // Not a control: a browser focuses it only through its tabindex.
    expect(heading.getAttribute('tabindex')).toBe('-1')
  })

  it("waits while the record screen's add-photo sheet is open, so one Escape can't also cancel the sheet", async () => {
    saveSession(makeSession({ signature: undefined }))
    window.history.replaceState({}, '', '/app/?session=rec-1')
    renderApp(false)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('evidence.addCondition') }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    // Link 0 is signed in the background while the sheet is open (signal came back).
    act(() => {
      setArrivalSignature('rec-1', {
        ...SIGNATURE,
        schema: 'parkproof-evidence-v1',
        canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
      })
    })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByText(i18n.t('backupPrompt.title'))).toBeNull()
    // Escape closes the sheet only. It is no tap, so the prompt keeps
    // waiting (it opens only where it can have its own back step).
    fireEvent.keyDown(window, { key: 'Escape' })
    await act(async () => {})
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(i18n.t('backupPrompt.title'))).toBeNull()
    // The next screen the driver reaches with a tap shows it: the record's
    // Back (a reminder tap's record goes back Home).
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.backToHome') }))
    expect(await screen.findByText(i18n.t('backupPrompt.title'))).toBeTruthy()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})
