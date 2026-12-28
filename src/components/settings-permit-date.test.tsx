// @vitest-environment happy-dom
//
// A saved permit's expiry in Settings, in a language whose month names the
// browser lacks (review R3-03). Chromium 148 supports 'pa' in Intl but
// writes its months "M12", so the line read "2026 M12 15". The date goes
// through dateLocaleFor like every other date on screen, so it is en-AU
// there, and the language's own where the browser has its month names.
import { cleanup, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { saveProfile } from '../lib/storage'
import { installIntlWithoutMonthNames, type MonthlessIntl } from '../lib/test-support/intl-without-month-names'
import Settings from './Settings'

vi.mock('../lib/push', () => ({
  getPushPermissionState: () => 'default',
  hasActiveSubscription: async () => false,
  subscribeToPush: async () => ({ ok: true }),
  unsubscribeFromPush: async () => true,
}))

const ANON: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

let intl: MonthlessIntl
// Before anything asks about Punjabi, so time-format's once-per-language check sees the browser's gap.
beforeAll(async () => {
  intl = installIntlWithoutMonthNames('pa')
  await i18n.changeLanguage('pa')
})
afterAll(async () => {
  intl.restore()
  await i18n.changeLanguage('en')
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("a saved permit's expiry in Punjabi, where the browser has no Punjabi month names", () => {
  it('is written in Australian English, never "M1"', () => {
    saveProfile({
      driver_name: null,
      permits: [{ id: 'p1', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: '2020-01-31' }],
    })
    render(
      <AuthContext.Provider value={ANON}>
        <Settings onBack={vi.fn()} onOpenAccount={vi.fn()} onSignIn={vi.fn()} onOpenPrivacy={vi.fn()} />
      </AuthContext.Provider>,
    )
    const line = i18n.getFixedT('pa')('prefs.permitExpired', { date: '31 January 2020' })
    expect(line).toContain('31 January 2020')
    expect(screen.getByText(line)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/M\d/)
  })
})
