// @vitest-environment happy-dom
//
// Where focus goes when a sheet on the record screen closes and the button
// that opened it has gone (accessibility). The record can end while a sheet
// is open (I've left in another tab, or on a synced device), and that takes
// the add-photo buttons and "Hand the car over" off the screen. Focus then
// goes to the record's status, which says the record ended, instead of
// dropping to the page. Each tap focuses its button first, as a tap does in
// Chrome on Android.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { saveSession } from '../lib/storage'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { resetSigningQueueForTests, whenSigningIdle } from '../lib/signing'
import { RECORD_STATUS_ID } from '../lib/focus-targets'
import { createTestSigner, type TestSigner } from '../lib/test-support/test-signer'
import { signedOwnRecord } from '../lib/test-support/share-fixtures'
import type { ParkingSession } from '../types'
import en from '../locales/en.json'
import SessionDetail from './SessionDetail'

vi.mock('../lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadPdf: () => {} }))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('../lib/geocode', () => ({
  reverseGeocode: async () => null,
  reverseGeocodeDetails: async () => null,
  forwardGeocode: async () => null,
}))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
const SESSIONS_KEY = 'parkproof.sessions.v1'

let signer: TestSigner

beforeAll(async () => {
  await i18n.changeLanguage('en')
  signer = await createTestSigner()
})

beforeEach(() => {
  localStorage.clear()
  resetSigningQueueForTests()
  setPhotoBackendForTests(createMemoryPhotoBackend())
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) =>
    String(input).endsWith('/sign-session') ? signer.fetch(input, init) : new Response('{}', { status: 503 }),
  )
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  cleanup()
  await whenSigningIdle()
  await new Promise((r) => setTimeout(r, 20))
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The driver's own active record, signed, on its record screen. */
async function openRecord(): Promise<ParkingSession> {
  const own = await signedOwnRecord(signer)
  saveSession(own)
  render(
    <AuthContext.Provider value={AUTH}>
      <SessionDetail session={own} onBack={() => {}} onDelete={() => {}} onDraftAppeal={() => {}} onEndSession={() => {}} />
    </AuthContext.Provider>,
  )
  return own
}

/** A tap, focusing the button first as Chrome on Android does. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

/** I've left in another tab: this tab hears it as a storage event. */
function endedInAnotherTab(id: string) {
  act(() => {
    const records = (JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? '[]') as ParkingSession[]).map((s) =>
      s.id === id ? { ...s, ended_at: new Date().toISOString() } : s,
    )
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(records))
    window.dispatchEvent(new StorageEvent('storage', { key: SESSIONS_KEY }))
  })
}

/** The sheet has closed, and focus is on the record's status, which says the record ended. */
async function expectFocusOnEndedStatus() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement?.id).toBe(RECORD_STATUS_ID)
  // Not a control: a browser focuses it only through its tabindex.
  expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  expect(document.activeElement?.textContent).toMatch(/^Ended /)
}

const button = (name: string) => screen.queryByRole('button', { name })

describe('Record screen sheets: focus when the button that opened them has gone', () => {
  it("Add condition photos: Cancel gives focus back to its button, or to the record's status once the record has ended meanwhile", async () => {
    const own = await openRecord()
    const add = button(en.evidence.addCondition)!
    tap(add)
    let sheet = await screen.findByRole('dialog', { name: en.evidence.addCondition })
    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(add)

    tap(add)
    sheet = await screen.findByRole('dialog', { name: en.evidence.addCondition })
    endedInAnotherTab(own.id)
    expect(button(en.evidence.addCondition)).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    await expectFocusOnEndedStatus()
  })

  it("Hand the car over: Cancel gives focus back to its button, or to the record's status once the record has ended meanwhile", async () => {
    const own = await openRecord()
    const handOver = button(en.handover.action)!
    tap(handOver)
    let sheet = await screen.findByRole('dialog', { name: en.handover.action })
    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(handOver)

    tap(handOver)
    sheet = await screen.findByRole('dialog', { name: en.handover.action })
    endedInAnotherTab(own.id)
    expect(button(en.handover.action)).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    await expectFocusOnEndedStatus()
  })

  it("the share sheet a handover led to: once the record has ended meanwhile, Cancel sends focus to the record's status", async () => {
    const own = await openRecord()
    tap(button(en.handover.action)!)
    const handover = await screen.findByRole('dialog', { name: en.handover.action })
    fireEvent.change(within(handover).getByLabelText(en.handover.nameLabel), { target: { value: 'Alex' } })
    await act(async () => {
      fireEvent.click(within(handover).getByRole('button', { name: en.handover.submit }))
    })
    await whenSigningIdle(own.id)
    // The share sheet replaces the handover sheet, which first gave focus
    // back to "Hand the car over".
    fireEvent.click(within(handover).getByRole('button', { name: en.share.action }))
    const share = await screen.findByRole('dialog', { name: en.share.action })
    endedInAnotherTab(own.id)
    expect(button(en.handover.action)).toBeNull()
    fireEvent.click(within(share).getByRole('button', { name: en.common.cancel }))
    await expectFocusOnEndedStatus()
  })
})
