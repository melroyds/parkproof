// @vitest-environment happy-dom
//
// A misread date, from the notice screen to the appeal request (build spec
// T8 items 4 and 5), with the real NoticeLookup and AppealFlow in App: the
// AI misreads the date, the driver corrects it, their record then matches,
// and the draft is asked for with the corrected date. The Lambda reads the
// photo again, so without this the letter carries the misread date
// (found by the e2e suite on the live site, 7 December 2026).
//
// Times: Melbourne on Sunday 25 October 2026 is AEDT (UTC+11).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import { saveSession } from './lib/storage'
import type { AppealDraft, NoticeFields, ParkingSession } from './types'
import App from './App'

const { postJsonAndPoll } = vi.hoisted(() => {
  // The notice prints 25/10/2026; the AI read 28/10/2026.
  const FIELDS: NoticeFields = {
    legibility: 'clear',
    notice_number: 'PIN 1',
    issuing_authority: 'City of Melbourne',
    offence_date_raw: '28/10/2026',
    offence_time_raw: '2:10 PM',
    offence_datetime_local: '2026-10-28T14:10',
    location_text: 'King St, Melbourne VIC 3000',
    offence_code: null,
    offence_description: null,
    amount: null,
    due_date: null,
  }
  const DRAFT: AppealDraft = {
    ticket_summary: 'Notice PIN 1.',
    appeal_subject: 'Appeal: Infringement Notice PIN 1',
    appeal_letter: 'Dear Sir or Madam, ...',
    evidence_strength: 'moderate',
    notes: 'The letter sets out the times in the record.',
  }
  const postJsonAndPoll = vi.fn<(path: string, body: Record<string, unknown>) => Promise<unknown>>(async (path) => {
    if (path === '/read-notice') return FIELDS
    if (path === '/draft-appeal') return DRAFT
    throw new Error(`unexpected request ${path}`)
  })
  return { postJsonAndPoll }
})

vi.mock('./lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/api')>()),
  postJsonAndPoll,
}))
vi.mock('./lib/image', () => ({
  resizeImageFile: async () => ({ dataUrl: 'data:image/jpeg;base64,Tk9USUNF', mediaType: 'image/jpeg' }),
}))
vi.mock('./lib/geocode', () => ({ forwardGeocode: async () => null, reverseGeocode: async () => null }))
vi.mock('./lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadPdf: () => {}, downloadAppealPdf: () => {} }))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./components/LandingFeatures', () => ({ default: () => <p>Fake landing</p> }))

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

const RECORD: ParkingSession = {
  id: 'rec-1',
  arrived_at: '2026-10-25T01:31:20.000Z', // 12:31 pm AEDT
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
  sign_photo: null,
  car_photo: null,
  rules: '2P Mon-Sun 8am-6pm',
  observations: [],
  expires_at: '2026-10-25T03:31:20.000Z',
  confidence: 'high',
  ended_at: '2026-10-25T02:55:40.000Z', // 1:55 pm AEDT
}

/** The bodies sent to /draft-appeal so far. */
const drafts = () => postJsonAndPoll.mock.calls.filter(([path]) => path === '/draft-appeal').map(([, body]) => body)
const button = (key: string) => screen.getByRole('button', { name: i18n.t(key) })
const field = (key: string) => screen.getByLabelText(i18n.t(key)) as HTMLInputElement

/** Home, "Got a fine? Start here", a photo, and what the AI read from it. */
async function readNotice() {
  render(
    <AuthContext.Provider value={AUTH}>
      <App />
    </AuthContext.Provider>,
  )
  fireEvent.click(button('home.fineStart'))
  const file = new File(['notice'], 'notice.jpg', { type: 'image/jpeg' })
  fireEvent.change(screen.getByTestId('notice-camera-input'), { target: { files: [file] } })
  await screen.findByText(i18n.t('notice.fields.heading'))
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  postJsonAndPoll.mockClear()
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
})

describe('App: a corrected notice date reaches the appeal', () => {
  it('drafts with the date the driver corrected, and with a later correction after Back', async () => {
    saveSession(RECORD)
    await readNotice()
    // As misread, the notice is three days after the record: nothing matches.
    expect(field('notice.fields.date').value).toBe('2026-10-28')
    expect(screen.queryByRole('button', { name: i18n.t('notice.actions.draftAppeal') })).toBeNull()

    fireEvent.change(field('notice.fields.date'), { target: { value: '2026-10-25' } })
    fireEvent.click(button('notice.actions.draftAppeal'))
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    expect(drafts()).toHaveLength(1)
    expect(drafts()[0]).toMatchObject({ ticket_image_base64: 'Tk9USUNF', notice_date: '2026-10-25', notice_time: '14:10' })
    expect(drafts()[0].session).toMatchObject({ rules: '2P Mon-Sun 8am-6pm' })

    // Back keeps the correction on the screen; a second one goes with the next draft.
    fireEvent.click(button('common.back'))
    expect(field('notice.fields.date').value).toBe('2026-10-25')
    fireEvent.change(field('notice.fields.time'), { target: { value: '14:20' } })
    fireEvent.click(button('notice.actions.draftAppeal'))
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    expect(drafts()).toHaveLength(2)
    expect(drafts()[1]).toMatchObject({ notice_date: '2026-10-25', notice_time: '14:20' })
  })

  it('"Draft an appeal anyway": no record, the corrected date and no time the driver cleared', async () => {
    await readNotice()
    fireEvent.change(field('notice.fields.date'), { target: { value: '2026-10-25' } })
    fireEvent.change(field('notice.fields.time'), { target: { value: '' } })
    fireEvent.click(button('notice.actions.draftAnyway'))
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    expect(drafts()).toEqual([
      { ticket_image_base64: 'Tk9USUNF', ticket_media_type: 'image/jpeg', session: null, notice_date: '2026-10-25' },
    ])
  })
})
