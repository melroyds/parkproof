// @vitest-environment happy-dom
//
// Where each screen starts (round 2, M4; lib/use-screen-scroll.ts), in the
// real App: a new screen at the top, so its Back is on screen; going back
// to a screen still in the back chain puts it where it was; a sheet opening
// or closing never moves the page, except Confirm I've left on a record,
// which takes the record to its top and then shows its status (it says the
// record ended), which may not be fully on screen there. The live suite had
// found Settings and Privacy opening 375 px down on a Pixel 7, their Backs
// off screen.
//
// happy-dom moves scrollY on scrollTo but sends no scroll event, so the
// driver scrolling is scrollTo plus a scroll event the test sends. A press
// is history.back() (happy-dom runs popstate inside the call).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { endedStatusTime } from './lib/record-status'
import { getSession, notifyRecordsChanged, saveSession, startWorkday } from './lib/storage'
import type { ParkingSession } from './types'
import App from './App'

vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  scheduleDepartureCatchUp: vi.fn(() => () => {}),
  // Confirm I've left queues the departure part: nothing is stored or sent here.
  queueAddendum: vi.fn(() => null),
}))
// Workday mode on, as in npm run dev: its card and its stops' records open
// the departure sheet too.
vi.mock('./lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/features')>()),
  isWorkdayEnabled: () => true,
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

// After 717b330, Confirm I've left at the bottom of a long record left the
// page at its bottom, with I've left and the evidence buttons simply gone
// (before it, on the Android emulator on 13 Dec 2026, focus on the status
// pulled the record up from 1085 to 81). On the record screen it now takes
// the record to its top, then shows the status, which says it ended: on a
// short screen, or in a long language, that line isn't fully on screen at
// the top (Greek on an iPhone SE in Safari). Cancel, a press, Home's card
// and the workday card make no scroll call.
describe("[BK6] Confirm I've left takes the record to its top, and nothing else the sheet does moves the page", () => {
  const BOTTOM = 1085
  const SESSIONS_KEY = 'parkproof.sessions.v1'
  /** What App asks of the status line after Confirm: shown by as little as it takes. */
  const REVEAL = { block: 'nearest', inline: 'nearest', behavior: 'instant' }

  /**
   * Every scrollIntoView from here on: the element's id, its text at that
   * moment and the options. happy-dom has no layout and its scrollIntoView
   * does nothing, so the call is what a test here can check. Where the line
   * lands is BK6's short screen in e2e/specs/back-nav.android.spec.ts.
   */
  const watchReveals = () => {
    const calls: { id: string; text: string | null; options: unknown }[] = []
    const spy = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(function (this: Element, options?: boolean | ScrollIntoViewOptions) {
        calls.push({ id: this.id, text: this.textContent, options })
      })
    return { calls, spy }
  }

  beforeEach(() => {
    // The phone refuses the location ("No location"), so Confirm's departure
    // is saved at once, inside the test.
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: (_ok: unknown, fail: (err: { code: number }) => void) => fail({ code: 1 }) },
      configurable: true,
    })
  })

  /** A tap on I've left: focused first, as a tap focuses it on a phone. */
  const tapIveLeft = (name: string) => {
    const button = screen.getByRole('button', { name })
    button.focus()
    fireEvent.click(button)
  }
  /** "Confirm I've left" on the departure sheet, as in App.test.tsx. */
  const confirmLeft = () => fireEvent.click(screen.getByRole('button', { name: t('departure.confirm') }))
  /** Another tab writes the records: this tab hears it as a storage event. */
  const otherTabWrites = (records: ParkingSession[]) =>
    act(() => {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(records))
      window.dispatchEvent(new StorageEvent('storage', { key: SESSIONS_KEY }))
    })
  const endedLine = () => t('session.endedAt', { when: endedStatusTime(getSession('rec-1')!, 'Australia/Melbourne') })

  /** Home's card opens the record, and the driver scrolls to its bottom, where I've left is. */
  async function recordAtItsBottom() {
    saveSession(record())
    renderApp()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^Active parking record at / }))
    await settle()
    expect(title(t('session.header'))).toBe(true)
    driverScrolls(BOTTOM)
    tapIveLeft(t('session.endSession'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
  }

  it("I've left, then Cancel: the sheet closes and the record stays where it was", async () => {
    await recordAtItsBottom()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const reveals = watchReveals()
    click(t('common.cancel'))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    expect(window.scrollY).toBe(BOTTOM)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(reveals.spy).not.toHaveBeenCalled()
  })

  it("I've left, then a press: the sheet closes as Cancel does, and the record stays where it was", async () => {
    await recordAtItsBottom()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const reveals = watchReveals()
    press()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(title(t('session.header'))).toBe(true)
    expect(getSession('rec-1')?.ended_at).toBeUndefined()
    expect(window.scrollY).toBe(BOTTOM)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(reveals.spy).not.toHaveBeenCalled()
  })

  it("I've left, then Confirm: the record goes to its top, with focus on its status, which says it ended", async () => {
    await recordAtItsBottom()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    confirmLeft()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    expect(window.scrollY).toBe(0)
    // One instant scroll, App's own: closing the sheet changed neither the
    // screen's key nor its depth, so useScreenScroll stayed put.
    expect(scrollTo.mock.calls).toEqual([[{ top: 0, left: 0, behavior: 'instant' }]])
    expect(document.activeElement?.id).toBe('record-status')
    expect(document.activeElement?.textContent).toBe(endedLine())
    // Still the record, with its Back (it was opened from Home's card), and I've left gone.
    expect(title(t('session.header'))).toBe(true)
    expect(screen.getByRole('button', { name: t('common.backToHome') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('session.endSession') })).toBeNull()
  })

  it('Confirm, then the status is brought into view by as little as it takes, once the record says it ended (on a short screen it is below the fold at the top)', async () => {
    await recordAtItsBottom()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const reveals = watchReveals()
    confirmLeft()
    await settle()
    // After the scroll to the top, never before it (that would undo it), and
    // in the commit that shows the record as ended: the line already says
    // so, so the browser measures the ended record. 'nearest' moves nothing
    // where the line is on screen already with its scroll margin under it,
    // as at the top of a tall phone.
    expect(reveals.calls).toEqual([{ id: 'record-status', text: endedLine(), options: REVEAL }])
    expect(reveals.spy.mock.invocationCallOrder[0]).toBeGreaterThan(scrollTo.mock.invocationCallOrder[0])
    // The status line clears the bottom edge and the iPhone's home indicator.
    expect(document.getElementById('record-status')?.classList.contains('safe-scroll-mb-4')).toBe(true)
  })

  it('ended in another tab while the sheet was open: Confirm still takes the record, which says it ended, to its top', async () => {
    await recordAtItsBottom()
    const firstTap = new Date(Date.now() - 60_000).toISOString()
    otherTabWrites([{ ...getSession('rec-1')!, ended_at: firstTap }])
    await settle()
    // Behind the sheet, the record already says it ended.
    expect(screen.queryByRole('button', { name: t('session.endSession') })).toBeNull()
    const reveals = watchReveals()
    confirmLeft()
    await settle()
    expect(getSession('rec-1')?.ended_at).toBe(firstTap)
    expect(window.scrollY).toBe(0)
    expect(reveals.calls).toEqual([{ id: 'record-status', text: endedLine(), options: REVEAL }])
    expect(document.activeElement?.id).toBe('record-status')
    expect(document.activeElement?.textContent).toBe(endedLine())
  })

  it('deleted in another tab while the sheet was open: the record shows as it was, and Confirm leaves the page where it was', async () => {
    await recordAtItsBottom()
    otherTabWrites([])
    await settle()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const reveals = watchReveals()
    confirmLeft()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getSession('rec-1')).toBeUndefined()
    expect(screen.getByRole('button', { name: t('session.endSession') })).toBeTruthy()
    expect(window.scrollY).toBe(BOTTOM)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(reveals.spy).not.toHaveBeenCalled()
  })

  it("Home scrolled down, its card's I've left, then Confirm: Home doesn't move", async () => {
    saveSession(record())
    renderApp()
    await settle()
    driverScrolls(375)
    tapIveLeft(t('active.iveLeftAria'))
    await settle()
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const reveals = watchReveals()
    confirmLeft()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
    expect(document.activeElement?.id).toBe('home-scan')
    expect(window.scrollY).toBe(375)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(reveals.spy).not.toHaveBeenCalled()
  })

  describe('workday mode', () => {
    const WORKDAY = 'aaaaaaaa-1111-4111-8111-111111111111'
    /** A workday whose current stop is the record, parked. */
    function parkedStop() {
      saveSession(record({ workday_id: WORKDAY, leg_index: 0 }))
      startWorkday({ jurisdiction: 'VIC', current_session_id: 'rec-1', id: WORKDAY })
    }

    it("a stop's record, opened from the workday: Confirm takes it to its top as well", async () => {
      parkedStop()
      renderApp()
      await settle()
      fireEvent.click(screen.getByRole('button', { name: /^Open this workday/ }))
      await settle()
      fireEvent.click(screen.getByRole('button', { name: new RegExp(t('workday.card.stop', { number: 1 })) }))
      await settle()
      expect(title(t('session.header'))).toBe(true)
      driverScrolls(BOTTOM)
      tapIveLeft(t('session.endSession'))
      await settle()
      const reveals = watchReveals()
      confirmLeft()
      await settle()
      expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
      expect(window.scrollY).toBe(0)
      expect(reveals.calls).toEqual([{ id: 'record-status', text: endedLine(), options: REVEAL }])
      expect(document.activeElement?.id).toBe('record-status')
    })

    it("the workday card's I'm moving the car now, then Confirm: Home doesn't move", async () => {
      parkedStop()
      renderApp()
      await settle()
      driverScrolls(375)
      tapIveLeft(t('workday.card.move'))
      await settle()
      const scrollTo = vi.spyOn(window, 'scrollTo')
      const reveals = watchReveals()
      confirmLeft()
      await settle()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(getSession('rec-1')?.ended_at).toEqual(expect.any(String))
      expect(document.activeElement?.id).toBe('workday-scan')
      expect(window.scrollY).toBe(375)
      expect(scrollTo).not.toHaveBeenCalled()
      expect(reveals.spy).not.toHaveBeenCalled()
    })
  })
})
