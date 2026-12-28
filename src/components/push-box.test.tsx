// @vitest-environment happy-dom
//
// Settings' push box ("Push notifications on this device").
//
// It mounted short: "Enable push" until hasActiveSubscription answered, then
// the taller subscribed box. Settings mounts it afresh each time it opens, so
// coming back to Settings from Privacy with push on, the screen was put back
// where the driver left it while the box was short, and then the box grew
// under it: they landed a few lines higher (the owner's test plan, D8). It
// now starts from what it last found on this page, and still checks again.
//
// And focus (audit A11Y-05): Enable push keeps focus while it asks, as
// aria-disabled rather than disabled (Chrome takes focus off a disabled
// button), and ignores a second tap. A tap that takes its own button away
// hands focus to what takes its place.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { forgetPushStatusForTests } from '../lib/push-status-memory'
import PushManagementSection from './PushManagementSection'

type Subscribe = { ok: true } | { ok: false; reason: string }

const push = vi.hoisted(() => ({
  state: 'granted' as NotificationPermission | 'unsupported',
  subscribed: false,
  subscribe: (async () => ({ ok: true })) as () => Promise<{ ok: true } | { ok: false; reason: string }>,
  unsubscribe: (async () => true) as () => Promise<boolean>,
  reconnect: (async () => ({ ok: true })) as () => Promise<{ ok: true } | { ok: false; reason: string }>,
  subscribeCalls: 0,
}))
vi.mock('../lib/push', async (original) => ({
  ...(await original<typeof import('../lib/push')>()),
  getPushPermissionState: () => push.state,
  hasActiveSubscription: async () => push.subscribed,
  subscribeToPush: () => {
    push.subscribeCalls++
    return push.subscribe()
  },
  unsubscribeFromPush: () => push.unsubscribe(),
  reconnectPush: () => push.reconnect(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const turnOff = () => screen.queryByRole('button', { name: i18n.t('settings.pushDisable') })
const enable = () => screen.queryByRole('button', { name: i18n.t('settings.pushEnable') })
/** The check as the box opens, and the state updates after it. */
const settle = () => act(async () => {})

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  forgetPushStatusForTests()
  push.state = 'granted'
  push.subscribed = false
  push.subscribe = async () => ({ ok: true })
  push.unsubscribe = async () => true
  push.subscribeCalls = 0
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true, writable: true })
})
afterEach(() => cleanup())

describe('coming back to Settings', () => {
  it('a box that found push on starts subscribed when Settings opens again, at its real height', async () => {
    push.subscribed = true
    render(<PushManagementSection />)
    // The first visit has found nothing yet.
    expect(enable()).not.toBeNull()
    expect(await screen.findByRole('button', { name: i18n.t('settings.pushDisable') })).toBeTruthy()
    cleanup()

    // Back from Privacy: Settings mounts the box again. Its first render is
    // the subscribed box, before any check answers.
    render(<PushManagementSection />)
    expect(turnOff(), 'subscribed from the first render').not.toBeNull()
    expect(screen.getByText(i18n.t('settings.pushSubscribed'))).toBeTruthy()
    expect(enable()).toBeNull()
    await settle()
    expect(turnOff(), 'and still subscribed once the check answers').not.toBeNull()
  })

  it('still checks again, and follows what it finds', async () => {
    push.subscribed = true
    render(<PushManagementSection />)
    await screen.findByRole('button', { name: i18n.t('settings.pushDisable') })
    cleanup()

    // The subscription went meanwhile (the browser's site settings, say).
    push.subscribed = false
    render(<PushManagementSection />)
    expect(turnOff(), 'it starts from what it last found').not.toBeNull()
    expect(await screen.findByRole('button', { name: i18n.t('settings.pushEnable') })).toBeTruthy()
    expect(turnOff()).toBeNull()
    cleanup()

    // And that is what the next visit starts from.
    render(<PushManagementSection />)
    expect(enable()).not.toBeNull()
    expect(turnOff()).toBeNull()
    await settle()
  })

  it('says notifications are blocked from the first render, whatever it last found', async () => {
    push.subscribed = true
    render(<PushManagementSection />)
    await screen.findByRole('button', { name: i18n.t('settings.pushDisable') })
    cleanup()

    push.state = 'denied'
    push.subscribed = false
    render(<PushManagementSection />)
    expect(screen.getByText(i18n.t('settings.pushDenied'))).toBeTruthy()
    expect(turnOff()).toBeNull()
    await settle()
    expect(screen.getByText(i18n.t('settings.pushDenied'))).toBeTruthy()
  })
})

describe('focus in the push box', () => {
  it('Enable push keeps focus while it asks, and ignores a second tap', async () => {
    const answer = deferred<Subscribe>()
    push.subscribe = () => answer.promise
    render(<PushManagementSection />)
    await settle()
    const button = enable()!
    button.focus()
    fireEvent.click(button)
    const busy = screen.getByRole('button', { name: i18n.t('settings.pushRequesting') })
    expect(busy).toBe(button)
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect((busy as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement).toBe(busy)
    fireEvent.click(busy)
    expect(push.subscribeCalls).toBe(1)
    await act(async () => answer.resolve({ ok: true }))
  })

  it('once push is on, focus goes to the line that says so', async () => {
    render(<PushManagementSection />)
    await settle()
    const button = enable()!
    button.focus()
    fireEvent.click(button)
    await waitFor(() => expect(turnOff()).not.toBeNull())
    // The hand-off runs in an effect after the render that shows the line, so wait for focus itself.
    await waitFor(() => expect(document.activeElement?.textContent).toBe(i18n.t('settings.pushSubscribed')))
  })

  it('a refusal hands focus to the line that says notifications are blocked', async () => {
    push.subscribe = async () => ({ ok: false, reason: 'denied' })
    render(<PushManagementSection />)
    await settle()
    const button = enable()!
    button.focus()
    fireEvent.click(button)
    await screen.findByText(i18n.t('settings.pushDenied'))
    await waitFor(() => expect(document.activeElement?.textContent).toBe(i18n.t('settings.pushDenied')))
  })

  it('Turn off hands focus to Enable push, which takes its place', async () => {
    push.subscribed = true
    const done = deferred<boolean>()
    push.unsubscribe = () => done.promise
    render(<PushManagementSection />)
    const off = await screen.findByRole('button', { name: i18n.t('settings.pushDisable') })
    off.focus()
    fireEvent.click(off)
    // Asking: the busy button is where Turn off was, and has focus.
    const busy = screen.getByRole('button', { name: i18n.t('settings.pushRequesting') })
    expect(document.activeElement).toBe(busy)
    await act(async () => done.resolve(true))
    expect(document.activeElement).toBe(enable())
  })

  it('a Reconnect that leaves no subscription hands focus to Enable push, which takes its place', async () => {
    push.subscribed = true
    render(<PushManagementSection />)
    const reconnect = await screen.findByRole('button', { name: i18n.t('reminders.reconnect.cta') })
    // The failed reconnect took the subscription with it.
    push.reconnect = async () => {
      push.subscribed = false
      return { ok: false, reason: 'subscribe_failed' }
    }
    reconnect.focus()
    fireEvent.click(reconnect)
    await waitFor(() => expect(enable()).not.toBeNull())
    // Enable push can render a tick before the effect that hands it focus runs (CI once caught it there).
    await waitFor(() => expect(document.activeElement).toBe(enable()))
  })

  it('never takes focus for the check as the box opens', async () => {
    push.subscribed = true
    render(<PushManagementSection />)
    await screen.findByRole('button', { name: i18n.t('settings.pushDisable') })
    expect(document.activeElement).toBe(document.body)
  })
})
