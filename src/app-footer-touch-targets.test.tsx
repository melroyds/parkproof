// @vitest-environment happy-dom
//
// Home's footer links (What it does, Privacy, Send feedback) are 44 px
// boxes. "Privacy" measured 42 px wide on the dev server on 14 Dec 2026,
// and in Chinese all three words are two to five characters, 24 px for the
// shortest. px-3 -mx-3 widen each box by 24 px and keep the text where it
// was (CLAUDE.md, Conventions). happy-dom has no layout, so this reads the
// classes that make the box. components/small-control-touch-targets.test.tsx
// has the other controls fixed with them.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import type { ParkingSession } from './types'
import App from './App'

vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: vi.fn(async () => ({ ok: true, deleted: 0 })),
  getPushPermissionState: () => 'unsupported',
  hasActiveSubscription: async () => false,
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
}))
vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  signNewRecord: vi.fn(),
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  pdfPhotoRoles: () => ['sign', 'car'],
  downloadPdf: () => {},
}))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

const ANON: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
})
afterEach(() => {
  cleanup()
})

describe("Home's footer links", () => {
  it('each is a 44 px box, widened by px-3 -mx-3', () => {
    render(
      <AuthContext.Provider value={ANON}>
        <App />
      </AuthContext.Provider>,
    )
    for (const key of ['common.about', 'common.privacy', 'common.sendFeedback']) {
      const link = screen.getByRole('button', { name: i18n.t(key) })
      const want = ['min-h-[44px]', 'inline-flex', 'items-center', 'px-3', '-mx-3']
      expect({ key, missing: want.filter((c) => !classesOf(link).includes(c)) }).toEqual({ key, missing: [] })
    }
  })
})
