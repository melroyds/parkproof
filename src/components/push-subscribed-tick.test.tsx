// @vitest-environment happy-dom
//
// The Settings line "✓ Subscribed on this device" showed two ticks on the
// Android emulator (13 Dec 2026): a tick icon, then the "✓" that starts
// settings.pushSubscribed in every language. The line shows one tick, the
// string's own, in every language the app ships. The subscribed state comes
// from the real push.ts, set up the way push-management-turned-off.test.tsx
// does it.
import { cleanup, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n, { SUPPORTED_LANGUAGES } from '../lib/i18n'
import PushManagementSection from './PushManagementSection'

const ENDPOINT = 'https://push.example/endpoint-1'
const TICKS = /[✓✔☑✅]/g

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { permission: 'granted' })
  const subscription = {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p256', auth: 'auth' } }),
    unsubscribe: async () => true,
  }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription } }) },
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

afterAll(async () => {
  await i18n.changeLanguage('en')
})

/**
 * The whole subscribed line: the outermost element that holds nothing but
 * the string, so an icon drawn beside the text is inside it.
 */
async function subscribedLine(): Promise<HTMLElement> {
  const text = i18n.t('settings.pushSubscribed')
  let line = await screen.findByText(text)
  while (line.parentElement && line.parentElement.textContent?.trim() === text) line = line.parentElement
  return line
}

describe('the subscribed line in Settings', () => {
  it.each(SUPPORTED_LANGUAGES.map((l) => l.code))("shows one tick, its text's own, and no icon beside it, in %s", async (code) => {
    await i18n.changeLanguage(code)
    expect(i18n.resolvedLanguage).toBe(code)
    const { container } = render(<PushManagementSection />)
    const line = await subscribedLine()
    expect(line.textContent?.match(TICKS) ?? []).toHaveLength(1)
    // An icon beside the text, at any wrapper level: svg adds no text, so the line takes it in.
    expect(line.querySelector('svg')).toBeNull()
    // A tick typed beside the line (an aria-hidden "✓" span) stops the climb
    // at the string's own element, so count the whole section too: no other
    // string in it has a tick, in any language.
    expect(container.textContent?.match(TICKS) ?? []).toHaveLength(1)
  })
})
