// @vitest-environment happy-dom
//
// Where focus goes between a scan and its reminders when a tap takes its own
// control off the page, or switches it off (accessibility).
// - A control that leaves hands focus to what takes its place, instead of
//   dropping it to the page: a photo, a line of text, the button behind it.
// - A control that is only off while it works, or once it has, keeps focus.
//   It says so with aria-disabled and ignores taps, because Chrome takes
//   focus off a button that gets the disabled attribute.
// The scanner is in sign-scanner-focus.test.tsx, and the screens' titles in
// app-screen-title-focus.test.tsx. Each tap focuses its button first, as a
// tap does in Chrome on Android.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests, type PhotoBackend } from '../lib/photo-store'
import { saveSession } from '../lib/storage'
import { cancelInTabReminders } from '../lib/notifications'
import type { ParkingRules, ParkingSession } from '../types'
import ParkingResult from './ParkingResult'
import ReminderOptions from './ReminderOptions'
import SessionLogger from './SessionLogger'

const mocks = vi.hoisted(() => ({
  forwardGeocode: vi.fn<(typed: string) => Promise<{ lat: number; lng: number; address: string } | null>>(),
  subscribeToPush: vi.fn(),
  downloadIcs: vi.fn(),
}))
vi.mock('../lib/feedback', () => ({ submitFeedback: vi.fn() }))
vi.mock('../lib/geocode', () => ({
  reverseGeocodeDetails: async () => ({ address: '12 King St, Melbourne VIC', road: null, suburb: null, state_code: null }),
  forwardGeocode: mocks.forwardGeocode,
}))
// No canvas to resize with in happy-dom.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({
    dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()),
    mediaType: 'image/jpeg',
  }),
}))
vi.mock('../lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/push')>()),
  subscribeToPush: mocks.subscribeToPush,
  schedulePushReminders: async () => ({ ok: false, reason: 'not_subscribed' }),
}))
vi.mock('../lib/ics', () => ({ downloadIcs: mocks.downloadIcs, downloadIcsAbsolute: mocks.downloadIcs }))

const RULES: ParkingRules = {
  rules: '2P Mon-Fri 8am-6pm',
  observations: [],
  can_park_now: true,
  until: null,
  duration_minutes: 120,
  confidence: 'high',
  clarification: null,
}
const SIGN = 'data:image/jpeg;base64,' + btoa('sign')

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)
const startingWith = (words: string) => new RegExp('^' + words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
/** The button whose name starts with this. */
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: startingWith(name) })

/** Lets what a tap started run, then takes focus off a disabled button, as Chrome does. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const focused = document.activeElement
  if (focused instanceof HTMLButtonElement && focused.disabled) {
    // happy-dom leaves focus there, and only blurs a button that is on.
    focused.disabled = false
    focused.blur()
    focused.disabled = true
  }
}

/** A tap, focusing the button first as Chrome on Android does. */
async function tap(name: string | HTMLElement) {
  const el = typeof name === 'string' ? button(name) : name
  el.focus()
  fireEvent.click(el)
  await settle()
  return el
}

/** Focus is on `el`, which a browser can focus: anything but a control needs a tabindex for that. */
function expectFocusOn(el: HTMLElement) {
  expect(document.activeElement).toBe(el)
  if (el.tagName !== 'BUTTON') expect(el.getAttribute('tabindex')).toBe('-1')
}

/** Photo writes wait for this when set (a slow phone), and this many of them fail. */
let slow: Promise<void> | null = null
let failing = 0
const memory = { current: createMemoryPhotoBackend() }
const backend: PhotoBackend = {
  add: async (record) => {
    if (slow) await slow
    if (failing-- > 0) throw new Error('disk full')
    return memory.current.add(record)
  },
  get: (key) => memory.current.get(key),
  listMeta: () => memory.current.listMeta(),
  delete: (key) => memory.current.delete(key),
}
/** The next photo taken can't be kept. The logger saves the scan's sign photo first, and that one has to work. */
async function failTheNextPhoto() {
  await waitFor(() => expect(memory.current.records.size).toBe(1))
  failing = 1
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  memory.current = createMemoryPhotoBackend()
  slow = null
  failing = 0
  setPhotoBackendForTests(backend)
  mocks.forwardGeocode.mockReset()
  mocks.subscribeToPush.mockReset()
  mocks.downloadIcs.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  cleanup()
  // Photo writes this test started land before the next test's store is set.
  await new Promise((resolve) => setTimeout(resolve, 20))
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('The result', () => {
  it('"Yes, looks right": focus goes to the line that says so in its place', async () => {
    render(
      <ParkingResult
        result={RULES}
        signPhoto={SIGN}
        coords={null}
        onScanAnother={vi.fn()}
        onLogSession={vi.fn()}
        onRetake={vi.fn()}
      />,
    )
    await tap(t('result.verifyYes'))
    expectFocusOn(screen.getByText(t('result.verifyConfirmed')))
  })
})

/** The phone's location: found, refused, or no answer yet. */
type Fix = 'found' | 'refused' | 'waiting'

async function openLogger(...fixes: Fix[]) {
  const getCurrentPosition = vi.fn((found: PositionCallback, refused: PositionErrorCallback) => {
    const fix = fixes.shift() ?? 'waiting'
    if (fix === 'found') {
      found({ coords: { latitude: -37.8136, longitude: 144.9631, accuracy: 10 } } as GeolocationPosition)
    }
    if (fix === 'refused') {
      refused({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError)
    }
  })
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true })
  render(<SessionLogger rules={RULES} signPhoto={SIGN} onComplete={vi.fn()} onCancel={vi.fn()} />)
  await settle()
  // Nothing was tapped yet, so the location arriving moves no focus.
  expect(document.activeElement).toBe(document.body)
}

/** The camera or the library hands a photo to this file input. */
async function photoArrives(input: Element) {
  fireEvent.change(input, { target: { files: [new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })] } })
  await settle()
}

describe("The logger's location", () => {
  const field = () => screen.getByRole('textbox')
  const typeAddress = (address: string) => fireEvent.change(field(), { target: { value: address } })
  /** The field's Cancel: the logger has its own under Save. */
  const cancelField = () => within(field().parentElement!).getByRole('button', { name: t('common.cancel') })

  /** Update tapped, and the lookup still running. */
  async function lookUp(address: string) {
    let answer!: (found: { lat: number; lng: number; address: string } | null) => void
    mocks.forwardGeocode.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await openLogger('found')
    await tap(t('common.edit'))
    typeAddress(address)
    const update = await tap(t('logger.update'))
    expect(update.textContent).toBe(t('logger.lookingUp'))
    expectFocusOn(update)
    return { answer, update }
  }

  it.each<[string, Fix, string]>([
    ['with a location', 'found', 'common.edit'],
    ['without one', 'refused', 'logger.enterAddress'],
  ])('%s: Cancel and Escape give focus back to the button that opened the address field', async (_name, fix, opener) => {
    await openLogger(fix)
    await tap(t(opener))
    await tap(cancelField())
    expectFocusOn(button(t(opener)))

    await tap(t(opener))
    fireEvent.keyDown(field(), { key: 'Escape' })
    await settle()
    expectFocusOn(button(t(opener)))
  })

  it('Update keeps focus while it looks the address up, then focus goes to the address found', async () => {
    const { answer, update } = await lookUp('1 Swanston')
    // Off meanwhile: a second tap looks nothing up.
    expect(update.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(update)
    expect(mocks.forwardGeocode).toHaveBeenCalledTimes(1)

    answer({ lat: -37.81, lng: 144.96, address: '1 Swanston St, Melbourne VIC' })
    await settle()
    const focused = document.activeElement as HTMLElement
    expect(focused.textContent).toContain('1 Swanston St, Melbourne VIC')
    expectFocusOn(focused)

    await tap(t('common.edit'))
    await tap(cancelField())
    expectFocusOn(button(t('common.edit')))
  })

  it("an address that can't be found: focus is still on Update, to try again", async () => {
    const { answer, update } = await lookUp('Nowhere')
    answer(null)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(t('logger.addressNotFound'))
    expectFocusOn(update)
    expect(update.getAttribute('aria-disabled')).not.toBe('true')
  })

  it('Retry: focus goes to the status in its place, which says what comes of it', async () => {
    await openLogger('refused', 'waiting')
    await tap(t('common.retry'))
    expectFocusOn(screen.getByText(t('logger.acquiringGps')).closest<HTMLElement>('[role="status"]')!)
  })
})

describe("The logger's car photo", () => {
  const photo = () => screen.getByRole('img', { name: t('logger.carAtSpot') })
  const inputs = () => document.querySelectorAll('input[type="file"]:not([data-role])')

  it.each([
    ['camera', 'scanner.takePhoto', 0],
    ['library', 'scanner.fromLibrary', 1],
  ])('from the %s: focus goes to the photo, and Retake gives it back to that button', async (_from, name, input) => {
    await openLogger()
    await tap(t(name))
    await photoArrives(inputs()[input])
    expectFocusOn(photo())
    await tap(t('logger.carRetake'))
    expectFocusOn(button(t(name)))
  })

  it("one that couldn't be kept: Retry hands focus to the photo", async () => {
    await openLogger()
    await failTheNextPhoto()
    await photoArrives(inputs()[0])
    await waitFor(() => button(t('common.retry')))
    await tap(t('common.retry'))
    expectFocusOn(photo())
  })
})

describe('The condition photos and the proof of payment', () => {
  const FRONT = { angle: 'Front' }
  const PROOF = 'chain.photoRole.compliance'
  // The section to open, the button that takes the photo, its input, then the photo's name and its Retake.
  const PHOTOS: [string, string, string, string, string, string][] = [
    ['the front of the car', 'logger.condition.toggle', 'photoGrid.take', 'condition-front', 'photoGrid.front', 'photoGrid.retake'],
    ['a ticket', 'logger.proof.toggle', 'logger.proof.addMeterTicketOrPermit', 'compliance', PROOF, 'logger.carRetake'],
    ['a payment confirmation', 'logger.proof.toggle', 'proof.fromLibrary', 'compliance-library', PROOF, 'logger.carRetake'],
  ]
  const inputFor = (role: string) => document.querySelector<HTMLInputElement>(`input[data-role="${role}"]`)!

  it.each(PHOTOS)('%s: focus goes to the photo, and Retake keeps focus while the new one is saved', async (_name, section, take, role, alt, retake) => {
    await openLogger()
    await tap(t(section))
    await tap(t(take, FRONT))
    await photoArrives(inputFor(role))
    await waitFor(() => screen.getByText(t('photoGrid.saved')))
    expectFocusOn(screen.getByRole('img', { name: t(alt) }))

    const again = await tap(t(retake, FRONT))
    let saved!: () => void
    slow = new Promise((resolve) => (saved = resolve))
    await photoArrives(inputFor(role))
    expect(screen.getByText(t('photoGrid.saving'))).toBeTruthy()
    expectFocusOn(again)
    // Off meanwhile: a tap opens no camera.
    expect(again.getAttribute('aria-disabled')).toBe('true')
    const opened = vi.spyOn(HTMLInputElement.prototype, 'click')
    fireEvent.click(again)
    expect(opened).not.toHaveBeenCalled()

    saved()
    await waitFor(() => screen.getByText(t('photoGrid.saved')))
    await settle()
    expectFocusOn(again)
    fireEvent.click(again)
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it.each(PHOTOS.slice(0, 2))("%s that couldn't be kept: Retry hands focus to the photo", async (_name, section, _take, role, alt) => {
    await openLogger()
    await tap(t(section))
    await failTheNextPhoto()
    await photoArrives(inputFor(role))
    await waitFor(() => button(t('common.retry')))
    await tap(t('common.retry'))
    expectFocusOn(screen.getByRole('img', { name: t(alt) }))
  })
})

describe('The reminders', () => {
  const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
  const in90Minutes = () => new Date(Date.now() + 90 * 60_000).toISOString()

  async function openReminders(over: Partial<ParkingSession>) {
    const session: ParkingSession = {
      id: 'rec-1',
      arrived_at: new Date().toISOString(),
      location: { lat: -37.8136, lng: 144.9631 },
      sign_photo: null,
      car_photo: null,
      rules: '2P',
      observations: [],
      expires_at: in90Minutes(),
      confidence: 'high',
      ...over,
    }
    saveSession(session)
    render(
      <AuthContext.Provider value={AUTH}>
        <ReminderOptions session={session} onDone={() => {}} />
      </AuthContext.Provider>,
    )
    await settle()
  }

  afterEach(() => cancelInTabReminders('rec-1'))

  const RECORDS: [string, Partial<ParkingSession>, number][] = [
    ['a time limit', {}, 2],
    ['no time limit', { no_sign: true, rules: '', expires_at: null }, 1],
  ]

  it.each(RECORDS)('%s: the calendar button keeps focus once its file is downloaded', async (_name, over, count) => {
    await openReminders(over)
    const calendar = await tap(t('reminders.calendarCta', { count }))
    await waitFor(() => expect(calendar.textContent).toBe(t('reminders.calendarDownloaded')))
    await settle()
    expectFocusOn(calendar)
    // Off from here: a second tap downloads nothing.
    expect(calendar.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(calendar)
    await settle()
    expect(mocks.downloadIcs).toHaveBeenCalledTimes(1)
  })

  it.each(RECORDS)('%s: Remind me keeps focus while it sets up', async (_name, over) => {
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' })
    let subscribed!: (result: { ok: true }) => void
    mocks.subscribeToPush.mockReturnValueOnce(new Promise((resolve) => (subscribed = resolve)))
    await openReminders(over)
    const remindMe = await tap(t('reminders.remindMe.cta'))
    expect(remindMe.textContent).toBe(t('reminders.remindMe.busy'))
    expectFocusOn(remindMe)
    // Off meanwhile: a second tap sets nothing up.
    expect(remindMe.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(remindMe)
    await settle()
    expect(mocks.subscribeToPush).toHaveBeenCalledTimes(1)

    subscribed({ ok: true })
    await waitFor(() => expect(remindMe.textContent).toBe(t('reminders.remindMe.cta')))
    await settle()
    expectFocusOn(remindMe)
    expect(remindMe.getAttribute('aria-disabled')).not.toBe('true')
  })
})
