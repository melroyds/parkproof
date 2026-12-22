// @vitest-environment happy-dom
//
// ScheduledRemindersSection and push ownership (spec N6). push_reminders
// syncs through the cloud, so a second device can show the first device's
// reminders. There every change is refused with 403 ERR_NOT_OWNER: the list
// must stay exactly as it is (clearing it would mirror an empty list to the
// cloud while the other device's pushes keep firing), the screen must say the
// reminders belong to another device, and the change controls must go.
//
// Adding goes through the one-tap "Remind me" (field-test fix list, item
// 2): pick chips, tap Remind me. When the server still refuses this
// device's registration the screen says the reminder only works while
// ParkProof is open; it never claims a background reminder it didn't book.
//
// In-tab reminders (review of the field-test build): a reminder removed or
// cancelled here, or refused as another device's, must not still alert from
// its in-tab timer; and when push failed but the in-tab reminder was set,
// the picker stays open for the "tap Remind me again" the screen asks for,
// and the retry replaces the in-tab reminder rather than doubling it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { getSession, saveSession, updateSession } from '../lib/storage'
import { cancelInTabReminders, scheduleAbsoluteReminders } from '../lib/notifications'
import type { PushCancelResult, PushScheduleResult } from '../lib/push'
import type { ParkingSession } from '../types'
import ScheduledRemindersSection from './ScheduledRemindersSection'

const mocks = vi.hoisted(() => ({
  cancelPushReminders: vi.fn(),
  schedulePushReminders: vi.fn(),
  subscribeToPush: vi.fn(),
}))
vi.mock('../lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/push')>()),
  cancelPushReminders: mocks.cancelPushReminders,
  schedulePushReminders: mocks.schedulePushReminders,
  subscribeToPush: mocks.subscribeToPush,
}))

/** Notifications allowed; in-tab reminders are recorded, not shown. */
class FakeNotification {
  static permission = 'granted'
  static requestPermission = async () => 'granted'
}

const DEVICE_ID_KEY = 'parkproof.device_id.v1'
const DEVICE = '22222222-2222-4222-8222-222222222222'

const AUTH: AuthContextValue = {
  user: null,
  loading: false,
  configured: false,
  refresh: async () => {},
  signOut: () => {},
}

const EXPIRES = new Date(Date.now() + 90 * 60_000)
const FIRE_AT = new Date(EXPIRES.getTime() - 10 * 60_000).toISOString()

function makeSession(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631 },
    sign_photo: 'data:image/jpeg;base64,SIGN',
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: EXPIRES.toISOString(),
    confidence: 'high',
    push_reminders: [{ fire_at: FIRE_AT }],
    ...overrides,
  }
}

function renderSection(session: ParkingSession) {
  saveSession(session)
  render(
    <AuthContext.Provider value={AUTH}>
      <ScheduledRemindersSection session={session} />
    </AuthContext.Provider>,
  )
}

const cancelResult = (r: PushCancelResult) => mocks.cancelPushReminders.mockResolvedValue(r)
const scheduleResult = (r: PushScheduleResult) => mocks.schedulePushReminders.mockResolvedValue(r)

/** Flush the awaited push calls and the state updates after them. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(DEVICE_ID_KEY, DEVICE)
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true, writable: true })
  mocks.cancelPushReminders.mockReset()
  mocks.schedulePushReminders.mockReset()
  mocks.subscribeToPush.mockReset()
  mocks.subscribeToPush.mockResolvedValue({ ok: true })
  vi.stubGlobal('Notification', FakeNotification)
})

afterEach(() => {
  cleanup()
  cancelInTabReminders('rec-1')
  vi.unstubAllGlobals()
})

const otherDevice = () => i18n.t('scheduledReminders.otherDevice')
const copy = () => ({ title: 'Parking reminder', body: 'b' })
/** Arm in-tab reminders for rec-1 at these times, as Remind me did earlier. */
const armInTab = (session: ParkingSession, isoTimes: string[]) =>
  scheduleAbsoluteReminders(session, isoTimes.map((iso) => new Date(iso)), copy)
/** How many in-tab reminders rec-1 still has armed (disarms them). */
const armedCount = () => cancelInTabReminders('rec-1')
const cancelAllButton = () => screen.queryByRole('button', { name: i18n.t('scheduledReminders.cancelAll') })
const removeButton = () => screen.queryByRole('button', { name: i18n.t('scheduledReminders.cancelOne') })

describe('Cancel all', () => {
  it('on 403 ERR_NOT_OWNER: keeps the list, says another device set them, hides the controls', async () => {
    cancelResult({ ok: false, reason: 'not_owner' })
    renderSection(makeSession())

    fireEvent.click(cancelAllButton()!)
    await settle()

    expect(mocks.cancelPushReminders).toHaveBeenCalledWith('rec-1')
    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: FIRE_AT }])
    expect(screen.getByText(otherDevice())).toBeTruthy()
    expect(cancelAllButton()).toBeNull()
    expect(removeButton()).toBeNull()
    expect(screen.queryByText(i18n.t('scheduledReminders.addAnother'))).toBeNull()
  })

  it('on success: clears the stored list', async () => {
    cancelResult({ ok: true, deleted: 1 })
    renderSection(makeSession())

    fireEvent.click(cancelAllButton()!)
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([])
    expect(screen.getByText(i18n.t('scheduledReminders.noneYet'))).toBeTruthy()
  })

  it('on a network failure: keeps the list and offers a retry', async () => {
    cancelResult({ ok: false, reason: 'network' })
    renderSection(makeSession())

    fireEvent.click(cancelAllButton()!)
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: FIRE_AT }])
    expect(screen.getByText(i18n.t('scheduledReminders.errorRetry'))).toBeTruthy()
    expect(cancelAllButton()).toBeTruthy()
  })
})

describe('Remove the last reminder', () => {
  it('on 403 ERR_NOT_OWNER: keeps the list and says another device set them', async () => {
    cancelResult({ ok: false, reason: 'not_owner' })
    renderSection(makeSession())

    fireEvent.click(removeButton()!)
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: FIRE_AT }])
    expect(screen.getByText(otherDevice())).toBeTruthy()
    expect(removeButton()).toBeNull()
  })
})

describe('Add a reminder', () => {
  function addFifteenMinutes() {
    fireEvent.click(screen.getByText(i18n.t('scheduledReminders.addAnother')))
    fireEvent.click(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('reminders.remindMe.cta') }))
  }
  const statusText = () => screen.getByRole('status').textContent ?? ''

  it('picking a chip books nothing until Remind me is tapped', async () => {
    renderSection(makeSession())
    fireEvent.click(screen.getByText(i18n.t('scheduledReminders.addAnother')))
    fireEvent.click(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    await settle()
    expect(mocks.schedulePushReminders).not.toHaveBeenCalled()
  })

  it('on 403 ERR_NOT_OWNER: says another device set them, not "enable push"', async () => {
    scheduleResult({ ok: false, reason: 'not_owner' })
    renderSection(makeSession())

    addFifteenMinutes()
    await settle()

    expect(mocks.schedulePushReminders).toHaveBeenCalledTimes(1)
    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: FIRE_AT }])
    expect(screen.getByText(otherDevice())).toBeTruthy()
    expect(screen.queryByText(i18n.t('scheduledReminders.pushNotEnabled'))).toBeNull()
  })

  it('server refuses the registration even after the retry: says it only works while ParkProof is open', async () => {
    scheduleResult({ ok: false, reason: 'not_subscribed' })
    renderSection(makeSession({ push_reminders: [] }))

    addFifteenMinutes()
    await settle()

    // Never a quiet success: no background reminder is claimed or stored.
    expect(getSession('rec-1')?.push_reminders).toEqual([])
    expect(statusText()).toContain('only works while ParkProof is open')
    expect(statusText()).toContain(i18n.t('reminders.remindMe.stepRetry'))
    expect(statusText()).not.toContain('sent to this device even when ParkProof is closed')
  })

  it('books the existing reminders plus the new one, and confirms with the times', async () => {
    const added = new Date(EXPIRES.getTime() - 15 * 60_000).toISOString()
    scheduleResult({
      ok: true,
      created: [
        { name: 'parkproof-push-rec-1-0', fire_at: FIRE_AT },
        { name: 'parkproof-push-rec-1-1', fire_at: added },
      ],
      skipped: 0,
    })
    renderSection(makeSession())

    addFifteenMinutes()
    await settle()

    const [, desired] = mocks.schedulePushReminders.mock.calls[0] as [string, Array<{ fire_at: string }>]
    expect(desired.map((r) => r.fire_at).sort()).toEqual([added, FIRE_AT].sort())
    expect(statusText()).toContain('2 reminders set for')
    expect(statusText()).toContain('sent to this device even when ParkProof is closed')
  })

  it('on success: stores what the server created', async () => {
    const added = new Date(EXPIRES.getTime() - 15 * 60_000).toISOString()
    scheduleResult({
      ok: true,
      created: [
        { name: 'parkproof-push-rec-1-0', fire_at: added },
        { name: 'parkproof-push-rec-1-1', fire_at: FIRE_AT },
      ],
      skipped: 0,
    })
    renderSection(makeSession())

    addFifteenMinutes()
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: added }, { fire_at: FIRE_AT }])
  })
})

describe('A browser with no push device id', () => {
  it('shows synced reminders as set on another device, with no change controls', () => {
    localStorage.removeItem(DEVICE_ID_KEY)
    renderSection(makeSession())

    expect(screen.getByText(otherDevice())).toBeTruthy()
    expect(cancelAllButton()).toBeNull()
    expect(removeButton()).toBeNull()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
  })

  it('can still add reminders to a record that has none', () => {
    localStorage.removeItem(DEVICE_ID_KEY)
    renderSection(makeSession({ push_reminders: [] }))

    expect(screen.queryByText(otherDevice())).toBeNull()
    expect(screen.getByText(i18n.t('scheduledReminders.addAnother'))).toBeTruthy()
  })
})

describe('In-tab reminders follow the list', () => {
  const EARLIER = new Date(EXPIRES.getTime() - 30 * 60_000).toISOString()

  it('removing the last reminder disarms its in-tab copy', async () => {
    cancelResult({ ok: true, deleted: 1 })
    const session = makeSession()
    await armInTab(session, [FIRE_AT])
    renderSection(session)

    fireEvent.click(removeButton()!)
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([])
    expect(armedCount()).toBe(0)
  })

  it('removing one of two disarms only that one', async () => {
    scheduleResult({ ok: true, created: [{ name: 'parkproof-push-rec-1-0', fire_at: EARLIER }], skipped: 0 })
    const session = makeSession({ push_reminders: [{ fire_at: EARLIER }, { fire_at: FIRE_AT }] })
    await armInTab(session, [EARLIER, FIRE_AT])
    renderSection(session)

    // The rows are in time order: the second is FIRE_AT.
    fireEvent.click(screen.getAllByRole('button', { name: i18n.t('scheduledReminders.cancelOne') })[1])
    await settle()

    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: EARLIER }])
    expect(armedCount()).toBe(1)
  })

  it('cancel all disarms every in-tab reminder for the record', async () => {
    cancelResult({ ok: true, deleted: 2 })
    const session = makeSession({ push_reminders: [{ fire_at: EARLIER }, { fire_at: FIRE_AT }] })
    await armInTab(session, [EARLIER, FIRE_AT])
    renderSection(session)

    fireEvent.click(cancelAllButton()!)
    await settle()

    expect(armedCount()).toBe(0)
  })

  it('a refused cancel (another device) leaves the in-tab reminders alone', async () => {
    cancelResult({ ok: false, reason: 'not_owner' })
    const session = makeSession()
    await armInTab(session, [FIRE_AT])
    renderSection(session)

    fireEvent.click(cancelAllButton()!)
    await settle()

    expect(armedCount()).toBe(1)
  })

  it("a booking refused as another device's disarms the in-tab reminder the tap armed", async () => {
    scheduleResult({ ok: false, reason: 'not_owner' })
    renderSection(makeSession())

    fireEvent.click(screen.getByText(i18n.t('scheduledReminders.addAnother')))
    fireEvent.click(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('reminders.remindMe.cta') }))
    await settle()

    expect(screen.getByText(otherDevice())).toBeTruthy()
    expect(armedCount()).toBe(0)
  })

  it('push failed but the in-tab reminder was set: the picker stays open, and a retry replaces it', async () => {
    scheduleResult({ ok: false, reason: 'network' })
    renderSection(makeSession({ push_reminders: [] }))

    fireEvent.click(screen.getByText(i18n.t('scheduledReminders.addAnother')))
    fireEvent.click(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('reminders.remindMe.cta') }))
    await settle()

    const status = screen.getByRole('status').textContent ?? ''
    expect(status).toContain('only works while ParkProof is open')
    expect(status).toContain(i18n.t('reminders.remindMe.stepRetry'))
    // The step says to tap Remind me again: the button is still there, with the pick.
    const remindMe = screen.getByRole('button', { name: i18n.t('reminders.remindMe.cta') }) as HTMLButtonElement
    expect(remindMe.disabled).toBe(false)

    scheduleResult({
      ok: true,
      created: [{ name: 'parkproof-push-rec-1-0', fire_at: new Date(EXPIRES.getTime() - 15 * 60_000).toISOString() }],
      skipped: 0,
    })
    fireEvent.click(remindMe)
    await settle()

    expect(screen.getByRole('status').textContent ?? '').toContain('sent to this device even when ParkProof is closed')
    // One in-tab reminder for the one time, not one per tap.
    expect(armedCount()).toBe(1)
    // Booked: the picker closes.
    expect(screen.queryByRole('button', { name: i18n.t('reminders.remindMe.cta') })).toBeNull()
  })
})

// Focus (accessibility): a change here can take away the control that had
// focus (a removed reminder's x, Add another while the picker is open, Cancel
// all once the list is empty), and disables the control that started it
// while it runs. Focus then goes to a set place that is still there (a
// control, the picker's question, the line that says why, or the section's
// heading), never to the page, never scrolling the page, and never from
// somewhere else the driver has moved on to.
describe('Focus stays with the reminders', () => {
  const MIN = 60_000
  const at = (minutesBeforeExpiry: number) => new Date(EXPIRES.getTime() - minutesBeforeExpiry * MIN).toISOString()
  const xs = () => screen.queryAllByRole('button', { name: i18n.t('scheduledReminders.cancelOne') })
  /** A reminder's x, found by its time: every x has the same name. */
  const xFor = (fireAt: string) => xs().find((x) => x.getAttribute('data-reminder-remove') === fireAt)
  const addAnother = () => screen.getByRole('button', { name: i18n.t('scheduledReminders.addAnother') })
  const remindMe = () => screen.queryByRole('button', { name: i18n.t('reminders.remindMe.cta') })
  const heading = () => screen.getByRole('heading', { name: i18n.t('scheduledReminders.header') })
  const withReminders = (...fireAts: string[]) => makeSession({ push_reminders: fireAts.map((fire_at) => ({ fire_at })) })
  const created = (...fireAts: string[]) =>
    scheduleResult({ ok: true, created: fireAts.map((fire_at, i) => ({ name: `parkproof-push-rec-1-${i}`, fire_at })), skipped: 0 })
  /** A tap, focusing the button first as Chrome on Android does. */
  const tap = (el: HTMLElement) => {
    el.focus()
    fireEvent.click(el)
  }
  /**
   * The tapped control is disabled while the change runs, and Chrome takes
   * focus off a control once it is disabled, to the page. happy-dom won't
   * blur a disabled control, so focus goes to a stand-in that then leaves
   * the page.
   */
  const dropFocusWhileBusy = () => {
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(true)
    const standIn = document.createElement('button')
    document.body.appendChild(standIn)
    standIn.focus()
    standIn.remove()
    expect(document.activeElement).toBe(document.body)
  }
  /** Add another, the 15 min chip, then Remind me. */
  const addFifteenMinutes = () => {
    tap(addAnother())
    tap(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    tap(remindMe()!)
  }
  /** Focus is on an element that isn't a control, which only a tabindex lets a browser focus. */
  const expectFocusOn = (el: HTMLElement) => {
    expect(document.activeElement).toBe(el)
    expect(el.getAttribute('tabindex')).toBe('-1')
  }

  it('removing the middle of three: focus goes to the x of the one now in its place, whose description says which reminder it removes, without scrolling the page', async () => {
    created(at(30), at(10))
    renderSection(withReminders(at(30), at(15), at(10)))
    tap(xFor(at(15))!)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    await settle()
    expect(getSession('rec-1')?.push_reminders).toEqual([{ fire_at: at(30) }, { fire_at: at(10) }])
    expect(document.activeElement).toBe(xFor(at(10)))
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    focus.mockRestore()
    const described = document.getElementById(document.activeElement!.getAttribute('aria-describedby')!)
    expect(described?.textContent).toContain('10 min before expiry')
  })

  it('removing the last of three: focus goes to the x of the one before it', async () => {
    created(at(30), at(15))
    renderSection(withReminders(at(30), at(15), at(10)))
    tap(xFor(at(10))!)
    await settle()
    expect(document.activeElement).toBe(xFor(at(15)))
  })

  it('an earlier reminder that fired meanwhile drops out of the list: focus still goes to the one after the removed one', async () => {
    // The server books only what is still to come: the 45 min one has gone.
    created(at(15), at(10))
    renderSection(withReminders(at(45), at(30), at(15), at(10)))
    tap(xFor(at(30))!)
    await settle()
    expect(xs()).toHaveLength(2)
    expect(document.activeElement).toBe(xFor(at(15)))
  })

  it('removing the only reminder: focus goes to Add another', async () => {
    cancelResult({ ok: true, deleted: 1 })
    renderSection(makeSession())
    tap(xs()[0])
    await settle()
    expect(xs()).toHaveLength(0)
    expect(document.activeElement).toBe(addAnother())
  })

  it("a remove that fails: focus goes back to that reminder's x", async () => {
    scheduleResult({ ok: false, reason: 'network' })
    renderSection(withReminders(at(30), at(10)))
    tap(xFor(at(10))!)
    dropFocusWhileBusy()
    await settle()
    expect(screen.getByText(i18n.t('scheduledReminders.errorRetry'))).toBeTruthy()
    expect(xs()).toHaveLength(2)
    expect(document.activeElement).toBe(xFor(at(10)))
  })

  it('Cancel all: focus goes to Add another', async () => {
    cancelResult({ ok: true, deleted: 2 })
    renderSection(withReminders(at(30), at(10)))
    tap(cancelAllButton()!)
    await settle()
    expect(cancelAllButton()).toBeNull()
    expect(document.activeElement).toBe(addAnother())
  })

  it('a Cancel all that fails: focus goes back to Cancel all', async () => {
    cancelResult({ ok: false, reason: 'network' })
    renderSection(withReminders(at(30), at(10)))
    tap(cancelAllButton()!)
    dropFocusWhileBusy()
    await settle()
    expect(screen.getByText(i18n.t('scheduledReminders.errorRetry'))).toBeTruthy()
    expect(document.activeElement).toBe(cancelAllButton())
  })

  it('another device owns them: the change controls go, and focus goes to the line that says so', async () => {
    cancelResult({ ok: false, reason: 'not_owner' })
    renderSection(makeSession())
    tap(cancelAllButton()!)
    await settle()
    expect(cancelAllButton()).toBeNull()
    expect(xs()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: i18n.t('scheduledReminders.addAnother') })).toBeNull()
    expectFocusOn(screen.getByText(otherDevice()))
  })

  it("Add another opens the picker with focus on its question, a chip keeps the focus it's given, and Cancel closes the picker with focus on Add another", () => {
    renderSection(makeSession())
    tap(addAnother())
    expectFocusOn(screen.getByText(i18n.t('scheduledReminders.pickHeader')))
    const chip = screen.getByText(i18n.t('reminders.chipMin', { count: 15 }))
    tap(chip)
    expect(document.activeElement).toBe(chip)
    tap(screen.getByRole('button', { name: i18n.t('scheduledReminders.pickCancel') }))
    expect(document.activeElement).toBe(addAnother())
  })

  it('Remind me books the time and closes the picker: focus goes to Add another', async () => {
    created(at(15), FIRE_AT)
    renderSection(makeSession())
    addFifteenMinutes()
    await settle()
    expect(remindMe()).toBeNull()
    expect(document.activeElement).toBe(addAnother())
  })

  it('Remind me books the last time left: Add another stays but is disabled, so focus goes to the heading', async () => {
    const expiry = new Date(Date.now() + 90_000).toISOString()
    created(expiry)
    renderSection(makeSession({ expires_at: expiry, push_reminders: [] }))
    tap(addAnother())
    tap(screen.getByText(i18n.t('reminders.chipAtExpiry')))
    tap(remindMe()!)
    await settle()
    expect(remindMe()).toBeNull()
    expect((addAnother() as HTMLButtonElement).disabled).toBe(true)
    expectFocusOn(heading())
  })

  it('Remind me leaves the picker open for a retry: focus goes back to Remind me', async () => {
    scheduleResult({ ok: false, reason: 'network' })
    renderSection(makeSession({ push_reminders: [] }))
    addFifteenMinutes()
    dropFocusWhileBusy()
    await settle()
    expect(screen.getByRole('status').textContent ?? '').toContain(i18n.t('reminders.remindMe.stepRetry'))
    expect(document.activeElement).toBe(remindMe())
  })

  it("the record ends in another tab while the picker is open: the picker goes, and focus goes to the section's heading", () => {
    renderSection(makeSession())
    tap(addAnother())
    tap(screen.getByText(i18n.t('reminders.chipMin', { count: 15 })))
    act(() => {
      const key = 'parkproof.sessions.v1'
      const records = (JSON.parse(localStorage.getItem(key) ?? '[]') as ParkingSession[]).map((s) => ({
        ...s,
        ended_at: new Date().toISOString(),
      }))
      localStorage.setItem(key, JSON.stringify(records))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    })
    expect(screen.queryByText(i18n.t('scheduledReminders.pickHeader'))).toBeNull()
    expectFocusOn(heading())
  })

  it('a tap that gives no focus, as in Safari: focus still lands on the x now in its place', async () => {
    created(at(10))
    renderSection(withReminders(at(30), at(10)))
    fireEvent.click(xFor(at(30))!)
    await settle()
    expect(document.activeElement).toBe(xFor(at(10)))
  })

  it('nothing moves focus on its own: after mount and a re-render, focus stays on the page', () => {
    renderSection(withReminders(at(30), at(10)))
    expect(document.activeElement).toBe(document.body)
    act(() => {
      updateSession('rec-1', { note: 'A note' })
    })
    expect(document.activeElement).toBe(document.body)
  })

  it('a finished change moves focus once: a later re-render leaves it where the driver puts it next', async () => {
    created(at(10))
    renderSection(withReminders(at(30), at(10)))
    tap(xFor(at(30))!)
    await settle()
    expect(document.activeElement).toBe(xFor(at(10)))
    // The driver moves on, to Cancel all, without pressing it.
    cancelAllButton()!.focus()
    act(() => {
      updateSession('rec-1', { note: 'A note' })
    })
    expect(document.activeElement).toBe(cancelAllButton())
  })

  it('never takes focus from elsewhere: a remove that finishes after the driver has moved on leaves focus there', async () => {
    let finish: (result: PushScheduleResult) => void = () => {}
    mocks.schedulePushReminders.mockReturnValue(new Promise<PushScheduleResult>((resolve) => (finish = resolve)))
    const elsewhere = document.createElement('button')
    document.body.appendChild(elsewhere)
    renderSection(withReminders(at(30), at(10)))
    tap(xFor(at(30))!)
    elsewhere.focus()
    await act(async () => finish({ ok: true, created: [{ name: 'parkproof-push-rec-1-0', fire_at: at(10) }], skipped: 0 }))
    await settle()
    expect(xs()).toHaveLength(1)
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it("never takes focus from the Android tips under the reminders: a remove that finishes while they're open leaves focus there", async () => {
    const android = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')
    try {
      let finish: (result: PushScheduleResult) => void = () => {}
      mocks.schedulePushReminders.mockReturnValue(new Promise<PushScheduleResult>((resolve) => (finish = resolve)))
      renderSection(withReminders(at(30), at(10)))
      tap(xFor(at(30))!)
      const tips = screen.getByText(i18n.t('reminders.androidTips.summary'))
      tap(tips)
      await act(async () => finish({ ok: true, created: [{ name: 'parkproof-push-rec-1-0', fire_at: at(10) }], skipped: 0 }))
      await settle()
      expect(xs()).toHaveLength(1)
      expect(document.activeElement).toBe(tips)
    } finally {
      android.mockRestore()
    }
  })
})
