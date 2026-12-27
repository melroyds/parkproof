// @vitest-environment happy-dom
//
// English inside another language is marked as English (design audit
// A11Y-06, WCAG 2.2 SC 3.1.2 Language of Parts). The sign reader describes
// the sign in English in every language, the notice reader copies the
// notice's English, and the appeal draft is written in English for the
// council. Without lang="en" a Greek or Hindi screen reader voice reads
// them as if they were its own language. Here, in an app set to Greek, each
// such part carries lang="en", and the words the app shows in Greek (or the
// side the reader named in the app's language) carry no lang of their own.
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { shareExtrasOf } from '../lib/share-link'
import { sharedFacts } from '../lib/shared-record'
import { saveSession } from '../lib/storage'
import type { AppealDraft, NoticeFields, ParkingSession } from '../types'
import type { NoticeSnapshot } from '../lib/notice-read'
import AppealFlow from './AppealFlow'
import NoticeLookup from './NoticeLookup'
import ReuseCard from './ReuseCard'
import SessionDetail from './SessionDetail'
import SessionHistory from './SessionHistory'
import SharedFactsPanel from './SharedFactsPanel'

const mocks = vi.hoisted(() => ({
  draftAppeal: vi.fn<(base64: string, mediaType: string, session: unknown, noticeWhen?: unknown) => Promise<AppealDraft>>(),
}))
vi.mock('../lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/claude')>()),
  draftAppeal: mocks.draftAppeal,
}))
// The record screen warms the PDF chunk on mount; keep jsPDF out of the test.
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  downloadPdf: () => {},
  downloadAppealPdf: () => {},
}))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('../lib/geocode', () => ({ forwardGeocode: async () => null, reverseGeocode: async () => null }))

const RULES = '2P Mon-Fri 8am-6pm; Permit Zone Sat-Sun 8am-11pm'
/** The side the reader named, in the app's language (Greek "Right side"). */
const SIDE = '\u0394\u03B5\u03BE\u03B9\u03AC \u03C0\u03BB\u03B5\u03C5\u03C1\u03AC'
const KING_ST = { lat: -37.8136, lng: 144.9631 }

function record(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-lang',
    arrived_at: '2026-10-25T01:31:20.000Z',
    location: { ...KING_ST, address: '12 King St, Melbourne VIC', source: 'gps', accuracy_meters: 8 },
    sign_photo: null,
    car_photo: null,
    rules: RULES,
    observations: [{ scope: '\u2192 Right arrow', items: ['2P', 'Mon-Fri 8am-6pm'] }],
    expires_at: '2026-10-25T03:31:20.000Z',
    confidence: 'high',
    chosen_label: SIDE,
    ...over,
  }
}

const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

/** The element whose own text is exactly `text`. */
const exactly = (text: string) => screen.getByText(text, { exact: true })
/** The language a part is read in: its nearest lang. */
const langOf = (el: Element) => el.closest('[lang]')?.getAttribute('lang')

beforeAll(async () => {
  await i18n.changeLanguage('el')
})
beforeEach(() => {
  localStorage.clear()
  setPhotoBackendForTests(createMemoryPhotoBackend())
  mocks.draftAppeal.mockReset()
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
})
afterAll(async () => {
  await i18n.changeLanguage('en')
})

describe('English parts are marked as English, in an app set to Greek (audit A11Y-06)', () => {
  it('the page itself is Greek', () => {
    expect(document.documentElement.lang).toBe('el')
  })

  it("the record screen: the sign's rules are English, the side named in Greek is not marked", async () => {
    const session = record()
    saveSession(session)
    render(
      <AuthContext.Provider value={AUTH}>
        <SessionDetail session={session} onBack={() => {}} onDelete={() => {}} onDraftAppeal={() => {}} onEndSession={() => {}} />
      </AuthContext.Provider>,
    )
    await act(async () => {})
    expect(exactly(RULES).getAttribute('lang')).toBe('en')
    expect(langOf(exactly(SIDE))).toBe('el')
  })

  it("a no-sign record's line is the app's own Greek, not marked", async () => {
    const session = record({ no_sign: true, rules: '' })
    saveSession(session)
    render(
      <AuthContext.Provider value={AUTH}>
        <SessionDetail session={session} onBack={() => {}} onDelete={() => {}} onDraftAppeal={() => {}} onEndSession={() => {}} />
      </AuthContext.Provider>,
    )
    await act(async () => {})
    expect(langOf(exactly(i18n.t('session.noSignBadgeLong')))).toBe('el')
  })

  it("History: each record's rules are English", () => {
    saveSession(record())
    saveSession(record({ id: 'rec-nosign', no_sign: true, rules: '', arrived_at: '2026-10-24T01:31:20.000Z' }))
    render(<SessionHistory onBack={() => {}} onOpen={() => {}} />)
    expect(exactly(RULES).getAttribute('lang')).toBe('en')
    expect(langOf(exactly(i18n.t('history.noSignBadge')))).toBe('el')
  })

  it("the notice screen: the notice's fields and a matching record's rules are English", () => {
    const fields: NoticeFields = {
      legibility: 'clear',
      notice_number: 'PIN 4471-2290',
      issuing_authority: 'City of Melbourne',
      offence_date_raw: '25/10/2026',
      offence_time_raw: '2:10 PM',
      offence_datetime_local: '2026-10-25T14:10',
      location_text: 'King St, Melbourne VIC 3000',
      offence_code: '702',
      offence_description: 'Stopped longer than permitted',
      amount: '$99.00',
      due_date: '22/11/2026',
    }
    const snapshot: NoticeSnapshot = {
      photo: { dataUrl: 'data:image/jpeg;base64,Tk9USUNF', mediaType: 'image/jpeg' },
      fields,
      date: '2026-10-25',
      time: '14:10',
      noticePoint: KING_ST,
      issuingState: 'VIC',
      selectedId: null,
    }
    saveSession(record())
    render(<NoticeLookup initial={snapshot} onBack={() => {}} onDraftAppeal={() => {}} />)
    for (const value of ['PIN 4471-2290', 'City of Melbourne', 'King St, Melbourne VIC 3000', '702 Stopped longer than permitted']) {
      const dd = exactly(value)
      expect(dd.tagName, value).toBe('DD')
      expect(dd.getAttribute('lang'), value).toBe('en')
    }
    // Each field's label is the app's own Greek.
    expect(langOf(exactly(i18n.t('notice.fields.issuedBy')))).toBe('el')
    expect(exactly(RULES).getAttribute('lang')).toBe('en')
  })

  it("a shared record's rules are English", () => {
    const facts = sharedFacts(
      {
        session_id: 'orig-1',
        arrived_at: '2026-11-08T01:00:00.000Z',
        expires_at: '2026-11-08T07:00:00.000Z',
        location: { ...KING_ST, address: '12 King St, Melbourne' },
        rules: '2P',
        confidence: 'high',
        signed_at: '2026-11-08T01:00:05.000Z',
      },
      shareExtrasOf({ rules: RULES }),
      '2026-11-08T01:30:00.000Z',
    )!
    render(<SharedFactsPanel facts={facts} now={Date.parse('2026-11-08T02:00:00.000Z')} showDirections />)
    const dd = exactly(RULES)
    expect(dd.tagName).toBe('DD')
    expect(dd.getAttribute('lang')).toBe('en')
    expect(langOf(exactly(i18n.t('share.field.rules')))).toBe('el')
  })

  it("the re-check card: the sign's words are English, the side named in Greek is not marked", () => {
    render(<ReuseCard session={record()} distanceMeters={12} onReuse={() => {}} onDismiss={() => {}} />)
    for (const item of ['2P', 'Mon-Fri 8am-6pm']) expect(exactly(item).getAttribute('lang'), item).toBe('en')
    expect(langOf(exactly(SIDE))).toBe('el')
  })

  // The code review of the audit fixes: the card showed "[accessible parking symbol] ONLY", brackets and all.
  it('the re-check card: the accessible parking symbol shows as its icon, named in Greek for a screen reader', () => {
    const observations = [{ scope: 'Whole sign', items: ['[accessible parking symbol] ONLY'] }]
    render(<ReuseCard session={record({ observations })} distanceMeters={12} onReuse={() => {}} onDismiss={() => {}} />)
    expect(screen.queryByText(/\[accessible parking symbol\]/)).toBeNull()
    const name = exactly(i18n.t('result.symbol.accessible'))
    expect(name.getAttribute('lang')).toBe('el')
    const words = name.closest('[lang="en"]')!
    expect(words.querySelector('svg')).not.toBeNull()
    expect(words.textContent).toContain('ONLY')
  })

  it('the appeal draft: its summary, notes and subject are English, the headings Greek', async () => {
    const draft: AppealDraft = {
      ticket_summary: 'Notice 123 from City of Melbourne for overstaying a 2P zone.',
      appeal_subject: 'Request for review of notice 123',
      appeal_letter: 'Dear Sir or Madam, ...',
      evidence_strength: 'moderate',
      notes: 'The letter gives the time you tapped I have left.',
    }
    mocks.draftAppeal.mockResolvedValue(draft)
    render(<AppealFlow session={record()} initialNotice={{ dataUrl: 'data:image/png;base64,Tk9USUNF', mediaType: 'image/png' }} onBack={() => {}} />)
    await act(async () => {})
    expect(screen.getByText(i18n.t('appeal.reviewHeader'))).toBeTruthy()
    for (const text of [draft.ticket_summary, draft.notes, draft.appeal_subject]) {
      expect(exactly(text).getAttribute('lang'), text).toBe('en')
    }
    const strategy = exactly(i18n.t('appeal.strategy'))
    expect(langOf(strategy)).toBe('el')
    expect(within(strategy.parentElement!).getByText(draft.notes).getAttribute('lang')).toBe('en')
  })
})
