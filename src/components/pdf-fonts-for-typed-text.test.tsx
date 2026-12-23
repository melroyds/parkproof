// @vitest-environment happy-dom
//
// pdf-fonts.ts downloads a font for each script a PDF prints, so it has to
// be told what the driver typed. Each screen that makes a PDF tells it: on
// the tap, before it calls the PDF code, and as the screen opens where it
// can, because Safari may block a download that comes long after the tap.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { saveSession, updateSession } from '../lib/storage'
import type { AppealDraft, NoticeFields, ParkingSession } from '../types'
import AppealFlow from './AppealFlow'
import AuthSettings from './AuthSettings'
import NoticeLookup from './NoticeLookup'
import SessionDetail from './SessionDetail'
import WorkdayPdfExport from './WorkdayPdfExport'

const mocks = vi.hoisted(() => ({
  prefetchPdfFont: vi.fn(async (...args: unknown[]) => void args),
  makePdf: vi.fn((...args: unknown[]) => void args),
  sessions: [] as unknown[],
}))
vi.mock('../lib/api', () => ({ endpointUrl: (p: string) => `/api${p}` }))
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  isWorkdayEnabled: () => true,
}))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: mocks.prefetchPdfFont }))
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: async (session: unknown) => session,
  materializeRemotePhotosBatch: async (sessions: unknown) => sessions,
  pdfPhotoRoles: () => [],
  // This device's copy of a record can have parts the cloud's copy lacks.
  withLocalEvidence: (sessions: object[]) => sessions.map((s) => ({ ...s, condition_note: 'Ξύσιμο' })),
  downloadPdf: mocks.makePdf,
  downloadAppealPdf: mocks.makePdf,
  downloadFullExportPdf: mocks.makePdf,
}))
vi.mock('../lib/pdf-workday', () => ({
  materializeRemotePhotosBatch: async (sessions: unknown) => sessions,
  downloadWorkdayPdf: mocks.makePdf,
}))
vi.mock('../lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/sync')>()),
  exportCloudData: async () => ({ account: { email: 'driver@example.com' }, sessions: mocks.sessions }),
}))
vi.mock('../lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/claude')>()),
  draftAppeal: async (): Promise<AppealDraft> => ({
    ticket_summary: '',
    appeal_subject: 'Phạt',
    appeal_letter: 'Dear Sir',
    evidence_strength: 'moderate',
    notes: '',
  }),
}))

const ARRIVED = '2026-10-25T01:31:20.000Z'
const PLACE = { lat: -37.8136, lng: 144.9631 }
const RECORD: ParkingSession = {
  id: 'rec-1',
  arrived_at: ARRIVED,
  location: { ...PLACE, address: '12 Đường King, Melbourne VIC', source: 'gps', accuracy_meters: 8 },
  sign_photo: null,
  car_photo: null,
  rules: '2P → 6pm',
  observations: [],
  expires_at: '2026-10-25T03:31:20.000Z',
  confidence: 'high',
  driver_name: '赵鑫',
  note: '옆 건물 벽에',
  condition_note: 'बंपर पर खरोंच',
  ended_at: '2026-10-25T02:55:40.000Z',
  addenda: [
    { id: 'h-1', seq: 1, kind: 'handover', captured_at: ARRIVED, data: { from_driver: '赵鑫', to_driver: 'ਗੁਰਪ੍ਰੀਤ', handed_over_at: ARRIVED, location: null } },
  ],
}
const NOTICE: NoticeFields = {
  legibility: 'clear',
  notice_number: '1',
  issuing_authority: 'City of Melbourne',
  offence_date_raw: '25/10/2026',
  offence_time_raw: '2:10 PM',
  offence_datetime_local: '2026-10-25T14:10',
  location_text: 'King St',
  offence_code: null,
  offence_description: null,
  amount: null,
  due_date: null,
}
const PHOTO = { dataUrl: 'data:image/jpeg;base64,AAAA', mediaType: 'image/jpeg' }
const noop = () => {}

const characters = (value: unknown) => new Set(JSON.stringify(value).match(/[^\0-\x7f]/gu))
/** What the font loader has been told of since the last mockClear. */
const told = () => characters(mocks.prefetchPdfFont.mock.calls)
/** The characters in `value` it hasn't. */
const missed = (value: unknown) => [...characters(value)].filter((ch) => !told().has(ch))

/** Characters the PDF code was given that the font loader hadn't been told of by then. */
let untold: string[] | null

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  saveSession(RECORD)
  mocks.sessions = [{ ...RECORD, condition_note: null }]
  mocks.prefetchPdfFont.mockClear()
  untold = null
  mocks.makePdf.mockImplementation((...input) => {
    untold = missed(input)
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(screenToShow: ReactNode, signedIn = false) {
  const user = signedIn ? ({ userId: 'u-1', email: 'driver@example.com' } as AuthContextValue['user']) : null
  const auth: AuthContextValue = { user, loading: false, configured: signedIn, refresh: async () => {}, signOut: noop }
  render(<AuthContext.Provider value={auth}>{screenToShow}</AuthContext.Provider>)
}

/** Taps a button that makes a PDF, and waits for it. The font loader must be told everything again: the record may have changed. */
async function tap(label: string) {
  mocks.prefetchPdfFont.mockClear()
  fireEvent.click(await screen.findByRole('button', { name: i18n.t(label) }))
  await waitFor(() => expect(untold).not.toBeNull())
  expect(untold).toEqual([])
}

const openedWithEverything = () => waitFor(() => expect(missed(RECORD)).toEqual([]))

describe('the fonts for what the driver typed are asked for', () => {
  it('on the record screen: as it opens, when the record changes, and on the tap', async () => {
    show(<SessionDetail session={RECORD} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />)
    await openedWithEverything()
    act(() => void updateSession(RECORD.id, { note: 'Σημείωση' }))
    await waitFor(() => expect(told()).toContain('Σ'))
    await tap('session.exportAsPdf')
    expect(told()).toContain('Σ')
  })

  it('on the notice screen: as a record matches, and on the tap', async () => {
    const initial = { photo: PHOTO, fields: NOTICE, date: '2026-10-25', time: '13:10', noticePoint: PLACE, issuingState: 'VIC' as const, selectedId: null }
    show(<NoticeLookup initial={initial} onBack={noop} onDraftAppeal={noop} />)
    await openedWithEverything()
    await tap('notice.actions.exportPdf')
  })

  it('for the appeal letter: the record, the subject, and the letter as the driver edited it', async () => {
    show(<AppealFlow session={RECORD} initialNotice={PHOTO} onBack={noop} />)
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Dear Sir, 车被撞了' } })
    await tap('appeal.downloadPdf')
    expect(told()).toContain('撞')
    expect(told()).toContain('ạ')
  })

  it('for the full export: every record, with what only this device has', async () => {
    show(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, true)
    await tap('settings.exportCta')
    expect(told()).toContain('Ξ')
    expect(told()).toContain('赵')
  })

  it('for the workday PDF: as the picker opens, and on the tap', async () => {
    show(<WorkdayPdfExport legs={[{ ...RECORD, workday_id: 'wd-1', leg_index: 0 }]} workday={null} />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('workday.pdf.open') }))
    await openedWithEverything()
    await tap('session.exportAsPdf')
  })
})
