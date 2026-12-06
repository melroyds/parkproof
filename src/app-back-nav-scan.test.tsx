// @vitest-environment happy-dom
//
// System back through the scan-to-save flow (lib/back-nav.ts): a reading
// in flight is cancelled by back and its late answer dropped, the logger
// goes back to the same reading, a busy Save holds back, a saved record is
// never logged twice, and the screens with no on-screen Back (the reading,
// the result, the reminder screen, the error screen) go home. The scanner,
// the result and the reminder screen are stand-ins that expose App's
// callbacks (as in App.test.tsx), with real Back buttons; the logger is
// the real one, with a photo store the test can hold.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests, type PhotoBackend } from './lib/photo-store'
import { loadSessions, notifyRecordsChanged, saveSession, setArrivalSignature } from './lib/storage'
import { levelOf } from './lib/back-nav'
import BackButton from './components/ui/BackButton'
import type { NoticeSnapshot } from './lib/notice-read'
import type { ParkingRules, ParkingSession, SignatureBundle } from './types'
import App from './App'

const mocks = vi.hoisted(() => ({
  translateSign: vi.fn(async (): Promise<ParkingRules> => {
    throw new Error('set per test')
  }),
  refreshInterpretation: vi.fn(async (): Promise<ParkingRules> => {
    throw new Error('set per test')
  }),
  signNewRecord: vi.fn(),
  resultProps: [] as Array<{ result: ParkingRules }>,
  reuse: { session: null as ParkingSession | null },
}))

vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  signNewRecord: mocks.signNewRecord,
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
vi.mock('./lib/image', () => ({
  resizeImageFile: async (file: File) => ({
    dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()),
    mediaType: 'image/jpeg',
  }),
}))
vi.mock('./components/SignScanner', () => ({
  default: (p: {
    onCapture: (dataUrl: string, mediaType: string, coords: { lat: number; lng: number } | null) => void
    onReuseSession: (s: ParkingSession) => void
    onNoSignScan: (coords: null, photo: null, meta: null) => void
    onCancel: () => void
  }) => (
    <div>
      <BackButton onClick={p.onCancel}>Fake scanner back</BackButton>
      <h2>Fake scanner</h2>
      <button onClick={() => p.onCapture('data:image/jpeg;base64,' + btoa('sign-bytes'), 'image/jpeg', { lat: -37.81, lng: 144.96 })}>
        Fake capture
      </button>
      <button onClick={() => p.onReuseSession(mocks.reuse.session!)}>Fake re-check</button>
      <button onClick={() => p.onNoSignScan(null, null, null)}>Fake no sign</button>
    </div>
  ),
}))
vi.mock('./components/Clarify', () => ({
  default: (p: { onCancel: () => void }) => (
    <div>
      <BackButton onClick={p.onCancel}>Fake clarify back</BackButton>
      <h2>Fake clarify</h2>
    </div>
  ),
}))
// No on-screen Back unless App passes one (a workday stop), as the real screen.
vi.mock('./components/ParkingResult', () => ({
  default: (p: { result: ParkingRules; onBack?: () => void; onLogSession: (answers: unknown) => void }) => {
    mocks.resultProps.push({ result: p.result })
    return (
      <div>
        {p.onBack && <BackButton onClick={p.onBack}>Fake result back</BackButton>}
        <h2>Fake result</h2>
        <button
          onClick={() =>
            p.onLogSession({ gate_acks: { meter_ticket: null, permit_zone: null, accessible_permit: null }, permit_context: null })
          }
        >
          Fake log
        </button>
      </div>
    )
  },
}))
vi.mock('./components/ReminderOptions', () => ({
  default: (p: { onDone: () => void }) => (
    <div>
      <h2>Fake reminders</h2>
      <button onClick={p.onDone}>Fake done</button>
    </div>
  ),
}))
vi.mock('./components/NoticeLookup', async () => {
  const { useState } = await import('react')
  return {
    default: function FakeNoticeLookup(p: {
      initial: NoticeSnapshot | null
      onBack: () => void
      onDraftAppeal: (session: ParkingSession | null, snapshot: NoticeSnapshot | null) => void
    }) {
      // "Fake read": a reading arriving inside the screen (its own state, no new view).
      const [read, setRead] = useState(!!p.initial)
      return (
        <div>
          <BackButton onClick={p.onBack}>Fake notice back</BackButton>
          <h2>Fake notice {read ? 'read' : 'empty'}</h2>
          <button onClick={() => setRead(true)}>Fake read</button>
          <button
            onClick={() =>
              p.onDraftAppeal(null, { photo: { dataUrl: 'data:image/jpeg;base64,TQ==', mediaType: 'image/jpeg' } } as NoticeSnapshot)
            }
          >
            Fake draft
          </button>
        </div>
      )
    },
  }
})
vi.mock('./components/AppealFlow', () => ({
  default: (p: { onBack: () => void }) => (
    <div>
      <BackButton onClick={p.onBack}>Fake appeal back</BackButton>
      <h2>Fake appeal</h2>
    </div>
  ),
}))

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

function record(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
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
    ...over,
  }
}

let memory: ReturnType<typeof createMemoryPhotoBackend>
/** Photo writes wait for this when set (a slow phone). */
let gate: Promise<void> | null = null
const backend: PhotoBackend = {
  add: async (r) => {
    if (gate) await gate
    return memory.add(r)
  },
  get: (k) => memory.get(k),
  listMeta: () => memory.listMeta(),
  delete: (k) => memory.delete(k),
}

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)
const level = () => levelOf(window.history.state)
const settle = () => act(async () => {})
const press = () =>
  act(() => {
    window.history.back()
  })
/** Android's back swipe (round 2, M1): a touch the system cancels, then the press. */
async function swipe() {
  act(() => {
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }))
  })
  await settle()
  press()
  await settle()
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const showing = (heading: string) => screen.queryAllByRole('heading', { name: heading }).length > 0
const onHome = () => !!document.getElementById('home-scan')

function renderApp() {
  return render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
}

/** Home, then the scanner (one tap, one level). */
async function openScanner() {
  renderApp()
  await settle()
  fireEvent.click(document.getElementById('home-scan')!)
  await settle()
  expect(showing('Fake scanner')).toBe(true)
  expect(level()).toBe(1)
}

/** A promise the test settles. */
function held<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  memory = createMemoryPhotoBackend()
  gate = null
  setPhotoBackendForTests(backend)
  mocks.translateSign.mockReset()
  mocks.refreshInterpretation.mockReset()
  mocks.signNewRecord.mockReset()
  mocks.resultProps.length = 0
  // A returning driver (one ended record), so Home has its scan button.
  mocks.reuse.session = record()
  saveSession(record())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe('a reading in flight', () => {
  it('back cancels it and goes home; its answer, when it comes, is dropped', async () => {
    const reading = held<ParkingRules>()
    mocks.translateSign.mockReturnValueOnce(reading.promise)
    await openScanner()
    click('Fake capture')
    await settle()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    // The reading screen is the scan's level: nothing pushed for it.
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
    await act(async () => reading.resolve(READING))
    expect(onHome()).toBe(true)
    expect(showing('Fake result')).toBe(false)
  })

  it('a failure that comes after back never shows the error screen', async () => {
    const reading = held<ParkingRules>()
    mocks.translateSign.mockReturnValueOnce(reading.promise)
    await openScanner()
    click('Fake capture')
    await settle()
    press()
    expect(onHome()).toBe(true)
    await act(async () => reading.reject(new Error('ERR_SIGN_UNREADABLE')))
    expect(onHome()).toBe(true)
    expect(screen.queryByText(t('errors.somethingWrong'))).toBeNull()
  })

  it('a Re-check cancelled by back is dropped, and the next Re-check is not swallowed', async () => {
    // A Re-check keeps the record's reading and takes only the time answer
    // from the model: the two answers differ in that.
    const first = held<ParkingRules>()
    mocks.refreshInterpretation.mockReturnValueOnce(first.promise)
    mocks.refreshInterpretation.mockResolvedValueOnce({ ...READING, duration_minutes: 120 })
    await openScanner()
    click('Fake re-check')
    await waitFor(() => expect(mocks.refreshInterpretation).toHaveBeenCalledTimes(1))
    await settle()
    press()
    expect(onHome()).toBe(true)
    // A second Re-check while the first call is still out.
    fireEvent.click(document.getElementById('home-scan')!)
    await settle()
    click('Fake re-check')
    await waitFor(() => expect(showing('Fake result')).toBe(true))
    expect(mocks.refreshInterpretation).toHaveBeenCalledTimes(2)
    // The abandoned answer lands later and changes nothing.
    expect(mocks.resultProps.at(-1)?.result.duration_minutes).toBe(120)
    await act(async () => first.resolve({ ...READING, duration_minutes: 5 }))
    expect(showing('Fake result')).toBe(true)
    expect(mocks.resultProps.at(-1)?.result.duration_minutes).toBe(120)
  })
})

describe('result, logger and save', () => {
  async function toResult() {
    mocks.translateSign.mockResolvedValueOnce(READING)
    await openScanner()
    click('Fake capture')
    await waitFor(() => expect(showing('Fake result')).toBe(true))
  }

  it('back on the result goes home (it has no Back of its own, like the screens around it)', async () => {
    await toResult()
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
  })

  it('back on the logger returns to the same reading, then home', async () => {
    await toResult()
    const reading = mocks.resultProps.at(-1)!.result
    click('Fake log')
    await settle()
    expect(showing(t('logger.header'))).toBe(true)
    expect(level()).toBe(2)
    press()
    await settle()
    expect(showing('Fake result')).toBe(true)
    expect(mocks.resultProps.at(-1)!.result).toBe(reading)
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
  })

  it('save, then back from the reminders: home, and forward brings back neither the logger nor the result; one record, signed once', async () => {
    await toResult()
    click('Fake log')
    await settle()
    await act(async () => {
      click(t('logger.saveSession'))
    })
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    await settle()
    // The logger's level was dropped: no way back into it.
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
    act(() => {
      window.history.forward()
    })
    await settle()
    expect(onHome()).toBe(true)
    expect(showing(t('logger.header'))).toBe(false)
    expect(showing('Fake result')).toBe(false)
    expect(level()).toBe(0)
    expect(loadSessions().filter((s) => s.id !== 'old-1')).toHaveLength(1)
    expect(mocks.signNewRecord).toHaveBeenCalledTimes(1)
  })

  it('while Save waits for a photo write, back changes nothing; then the record saves once and the reminders show', async () => {
    await toResult()
    click('Fake log')
    await settle()
    await waitFor(() => expect(memory.records.size).toBeGreaterThan(0)) // the sign photo
    const slow = held<void>()
    gate = slow.promise
    const camera = document.querySelector<HTMLInputElement>('input[type="file"][capture]')!
    fireEvent.change(camera, { target: { files: [new File(['car'], 'car.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('button', { name: t('logger.carRetake') })
    click(t('logger.saveSession'))
    await settle()
    expect(screen.getByRole('button', { name: t('logger.saving') })).toBeTruthy()
    const length = window.history.length
    press()
    await settle()
    expect(showing(t('logger.header'))).toBe(true)
    expect(level()).toBe(2)
    expect(window.history.length).toBe(length)
    await act(async () => slow.resolve())
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    await settle()
    expect(loadSessions().filter((s) => s.id !== 'old-1')).toHaveLength(1)
    expect(level()).toBe(1)
  })

  it('back on the reminder screen goes home, as Done does', async () => {
    await toResult()
    click('Fake log')
    await settle()
    await act(async () => {
      click(t('logger.saveSession'))
    })
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    await settle()
    press()
    expect(onHome()).toBe(true)
  })
})

describe('[M2] the backup prompt after Save', () => {
  /** Link 0 with a photo inside it: the backup prompt becomes due (lib/backup-prompt.ts). */
  const SIGNED_LINK0: SignatureBundle = {
    schema: 'parkproof-evidence-v1',
    signed_at: new Date().toISOString(),
    algorithm: 'ECDSA_SHA_256',
    key_alias: 'alias/parkproof-evidence-signing',
    canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', sign_photo_sha256: 'a'.repeat(64) }),
    signature_base64: 'MEUCIQ',
  }
  const prompt = () => screen.queryByRole('dialog', { name: t('backupPrompt.title') }) !== null

  /** Scan, Log this park, Save; the photo is signed while the reminders show. */
  async function savedAndSigned() {
    mocks.translateSign.mockResolvedValueOnce(READING)
    await openScanner()
    click('Fake capture')
    await waitFor(() => expect(showing('Fake result')).toBe(true))
    click('Fake log')
    await settle()
    await act(async () => {
      click(t('logger.saveSession'))
    })
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    await settle()
    const saved = loadSessions().find((s) => s.id !== 'old-1')!
    act(() => {
      setArrivalSignature(saved.id, SIGNED_LINK0)
    })
    await settle()
    // The reminder screen is mid-flow: the prompt waits.
    expect(prompt()).toBe(false)
  }

  it('back swiped on the reminders: Home with no prompt; back up to Home by a tap, it opens with its own entry, and a press closes it', async () => {
    await savedAndSigned()
    await swipe()
    expect(onHome()).toBe(true)
    expect(prompt()).toBe(false)
    expect(level()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t('home.history')}`) }))
    await settle()
    expect(prompt()).toBe(false)
    click(t('common.backToHome'))
    await settle()
    expect(onHome()).toBe(true)
    expect(prompt()).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(prompt()).toBe(false)
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
  })

  it('Done on the reminders: the prompt shows on Home at once with its own entry; a press closes it and Home stays', async () => {
    await savedAndSigned()
    click('Fake done')
    await settle()
    expect(onHome()).toBe(true)
    expect(prompt()).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(prompt()).toBe(false)
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
  })
})

describe('[M4] scroll through the scan flow', () => {
  /** The driver scrolls (happy-dom moves the page but sends no scroll event). */
  const driverScrolls = (y: number) =>
    act(() => {
      window.scrollTo(0, y)
      window.dispatchEvent(new Event('scroll'))
    })

  it('a new screen at the top; Cancel puts the result where it was; Save, then Done, puts Home where it was; typing never moves the page', async () => {
    window.scrollTo(0, 0)
    renderApp()
    await settle()
    driverScrolls(375)
    mocks.translateSign.mockResolvedValueOnce(READING)
    fireEvent.click(document.getElementById('home-scan')!)
    await settle()
    expect(window.scrollY).toBe(0)
    click('Fake capture')
    await waitFor(() => expect(showing('Fake result')).toBe(true))
    expect(window.scrollY).toBe(0)
    driverScrolls(600)
    click('Fake log')
    await settle()
    expect(showing(t('logger.header'))).toBe(true)
    expect(window.scrollY).toBe(0)
    // Typing in the logger (who's driving) never moves the page.
    const scrollTo = vi.spyOn(window, 'scrollTo')
    click(new RegExp(t('logger.driver.label').replace(/[?()]/g, '\\$&')))
    fireEvent.change(screen.getByLabelText(t('logger.driver.label')), { target: { value: 'Sam' } })
    await settle()
    expect(scrollTo).not.toHaveBeenCalled()
    scrollTo.mockRestore()
    // Cancel (the logger's Back): the result where it was.
    click(t('common.back'))
    await settle()
    expect(showing('Fake result')).toBe(true)
    expect(window.scrollY).toBe(600)
    click('Fake log')
    await settle()
    expect(window.scrollY).toBe(0)
    await act(async () => {
      click(t('logger.saveSession'))
    })
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    // The reminders are a new screen (not the result, at the same depth): the top.
    expect(window.scrollY).toBe(0)
    click('Fake done')
    await settle()
    expect(onHome()).toBe(true)
    expect(window.scrollY).toBe(375)
  })

  it('a records change and a reading arriving on the same screen never move the page', async () => {
    window.scrollTo(0, 0)
    renderApp()
    await settle()
    driverScrolls(220)
    const scrollTo = vi.spyOn(window, 'scrollTo')
    act(() => notifyRecordsChanged())
    await settle()
    // The notice lookup reading a notice (a state change inside one screen).
    click(t('home.fineStart'))
    await settle()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    scrollTo.mockClear()
    click('Fake read')
    await settle()
    expect(showing('Fake notice read')).toBe(true)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe('the other scan screens', () => {
  it('the error screen: back goes home, as its "Back to home" does', async () => {
    for (const how of ['tap', 'press'] as const) {
      mocks.translateSign.mockRejectedValueOnce(new Error('Something broke'))
      await openScanner()
      click('Fake capture')
      await screen.findByText(t('errors.somethingWrong'))
      if (how === 'tap') click(t('errors.backHome'))
      else press()
      await settle()
      expect(onHome(), how).toBe(true)
      expect(level(), how).toBe(0)
      cleanup()
      window.history.replaceState({}, '', '/app/')
    }
  })

  it('clarify: back goes home, as its Back does', async () => {
    const side = (label: string) => ({ label, rules: label, observations: [], can_park_now: true, until: null, duration_minutes: 60 })
    mocks.translateSign.mockResolvedValueOnce({
      ...READING,
      clarification: { question: 'Which side?', options: [side('Left side'), side('Right side')] },
    })
    await openScanner()
    click('Fake capture')
    await waitFor(() => expect(showing('Fake clarify')).toBe(true))
    press()
    expect(onHome()).toBe(true)
  })

  it('no readable sign, then log without a sign: back returns to that screen, then home', async () => {
    for (const how of ['tap', 'press'] as const) {
      mocks.translateSign.mockResolvedValueOnce({
        ...READING,
        sign_status: 'missing',
        sign_issues: ['Empty pole'],
        rules: '',
        can_park_now: false,
        duration_minutes: null,
        confidence: 'low',
      })
      await openScanner()
      click('Fake capture')
      await screen.findByText(t('unclearSign.noSignTitle'))
      click(t('unclearSign.logWithoutSign'))
      await settle()
      expect(showing(t('logger.noSignHeader')), how).toBe(true)
      expect(level(), how).toBe(2)
      if (how === 'tap') click(t('common.back'))
      else press()
      await settle()
      expect(screen.getByText(t('unclearSign.noSignTitle'))).toBeTruthy()
      expect(level(), how).toBe(1)
      press()
      expect(onHome(), how).toBe(true)
      cleanup()
      window.history.replaceState({}, '', '/app/')
    }
  })

  it('"No sign here" from the scanner: the logger is the scan\'s level, and back goes home', async () => {
    await openScanner()
    click('Fake no sign')
    await settle()
    expect(showing(t('logger.noSignHeader'))).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
  })

  // Review, round 2: the logger and the reminder screen are both one press
  // from Home, and the logger's disabled Back goes without settling, so
  // only the change of screen ends the run of presses that stood.
  it('"No sign here": three swipes stand while Save waits for a photo write; on the reminder screen it lands on, a tap puts the level back and a press goes home', async () => {
    await openScanner()
    click('Fake no sign')
    await settle()
    expect(showing(t('logger.noSignHeader'))).toBe(true)
    expect(level()).toBe(1)
    const slow = held<void>()
    gate = slow.promise
    const camera = document.querySelector<HTMLInputElement>('input[type="file"][capture]')!
    fireEvent.change(camera, { target: { files: [new File(['car'], 'car.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('button', { name: t('logger.carRetake') })
    click(t('logger.saveSession'))
    await settle()
    expect(screen.getByRole('button', { name: t('logger.saving') })).toBeTruthy()
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      levels.push(level())
    }
    // Two walked forward, the third stood.
    expect(levels).toEqual([1, 1, 0])
    expect(showing(t('logger.noSignHeader'))).toBe(true)
    await act(async () => slow.resolve())
    await waitFor(() => expect(showing('Fake reminders')).toBe(true))
    await settle()
    // No tap since the presses: nothing pushed yet.
    expect(level()).toBe(0)
    fireEvent.click(screen.getByRole('heading', { name: 'Fake reminders' }))
    await settle()
    expect(level()).toBe(1)
    press()
    await settle()
    expect(onHome()).toBe(true)
    expect(level()).toBe(0)
    expect(loadSessions().filter((s) => s.id !== 'old-1')).toHaveLength(1)
  })

  it('the notice lookup to the appeal letter: back returns to the lookup, then home', async () => {
    renderApp()
    await settle()
    click(t('home.fineStart'))
    await settle()
    click('Fake draft')
    await settle()
    expect(showing('Fake appeal')).toBe(true)
    expect(level()).toBe(2)
    press()
    expect(showing('Fake notice read')).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(onHome()).toBe(true)
  })
})
