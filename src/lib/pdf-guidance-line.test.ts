// @vitest-environment happy-dom
//
// The guidance row ("ParkProof Guidance") that every PDF of a record draws
// (guidanceCell in pdf.ts, through sessionRows and drawSessionBlock: the
// evidence PDF, the appeal letter PDF, the account export and the workday
// PDF, whose test is in pdf-workday.test.ts). It says what the result screen
// told the driver, and only what the record shows they were told:
//   - "You can park. Move by {{when}}." while the limit is ahead, "Parking
//     time ended at {{when}}." after it, and "You can park. No expiry shown
//     on the sign." with none, for a record whose result screen said they
//     could park (saved_answer 'can_park');
//   - no row at all after "Don't park here" or a permit condition's red
//     line ('dont_park'). The live app printed "You can park. No expiry
//     shown on the sign." there (such a record had no expiry), in the
//     driver's own dispute document;
//   - a record saved before the field: the lines when it has an expiry, no
//     row when it has none (it can't tell);
//   - a no-sign record: as before.
// English said "Free to park", which also reads as "parking costs nothing".
// Italian put "le" before {{when}}, which is a whole date and time. The words
// come from scripts/_i18n_inject_pdf_free_to_park.mjs, and
// pdf-free-to-park-strings.test.ts checks them in all 9 locales.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every string drawn into a PDF, and no real download.
const { drawn } = vi.hoisted(() => ({ drawn: [] as string[] }))
vi.mock('jspdf', async (importOriginal) => {
  const mod = await importOriginal<typeof import('jspdf')>()
  type Doc = InstanceType<typeof mod.jsPDF>
  function Recording(...args: ConstructorParameters<typeof mod.jsPDF>): Doc {
    const doc = new mod.jsPDF(...args)
    const realText = doc.text.bind(doc) as (...a: unknown[]) => Doc
    ;(doc as unknown as { text: (...a: unknown[]) => Doc }).text = (...a: unknown[]) => {
      const value = a[0]
      drawn.push(...(Array.isArray(value) ? (value as string[]) : [String(value)]))
      return realText(...a)
    }
    ;(doc as unknown as { save: () => Doc }).save = () => doc
    return doc
  }
  Recording.API = mod.jsPDF.API
  return { ...mod, jsPDF: Recording, default: Recording }
})
import i18n from './i18n'
import type { ParkingSession, SavedAnswer } from '../types'
import { downloadAppealPdf, downloadFullExportPdf, downloadPdf, guidanceCell } from './pdf'
import { evidenceTime } from './record-times'

const TZ = 'Australia/Melbourne'
/** When the PDF is made: Sun 25 Oct 2026, 12:00 pm AEDT. */
const NOW = '2026-10-25T01:00:00.000Z'
/** The sign's limit, still ahead when the PDF is made: 1:55 pm AEDT. */
const EXPIRES = '2026-10-25T02:55:00.000Z'
/** A limit already over when the PDF is made: 11:55 am AEDT. */
const PAST = '2026-10-25T00:55:00.000Z'
/** A valid 1x1 JPEG, for the appeal PDF's notice photo. */
const JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='

function record(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-pdf-guidance',
    arrived_at: '2026-10-24T23:55:00.000Z',
    location: { lat: -37.8136, lng: 144.9631, address: '1 Example St', source: 'gps', accuracy_meters: 8 },
    sign_photo: null,
    car_photo: null,
    rules: '2P 8am-6pm',
    observations: [],
    expires_at: EXPIRES,
    confidence: 'high',
    ...overrides,
  }
}

/** Everything the evidence PDF draws, in drawing order, on one line. */
async function evidencePdfText(session: ParkingSession, locale: string): Promise<string> {
  await i18n.changeLanguage(locale)
  drawn.length = 0
  downloadPdf(session, i18n.t, locale)
  return drawn.join(' ').replace(/\s+/g, ' ')
}

const LABEL = () => i18n.t('pdf.evidence.field.guidance')
const NO_EXPIRY = () => i18n.t('pdf.evidence.guidanceFreeNoExpiry')
const MOVE_BY = (iso: string) => i18n.t('pdf.evidence.guidanceFree', { when: evidenceTime(iso, TZ) })
const ENDED = (iso: string) => i18n.t('pdf.evidence.guidanceExpired', { when: evidenceTime(iso, TZ) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  // jsPDF swallows an error thrown while it draws, says so on the console, and draws the text its own way.
  vi.spyOn(console, 'error')
})
afterEach(() => {
  vi.useRealTimers()
  expect(console.error).not.toHaveBeenCalled()
})
afterAll(async () => {
  await i18n.changeLanguage('en')
})

describe('the guidance cell: what the result screen told the driver, by expiry', () => {
  it('the whole matrix, in English', async () => {
    await i18n.changeLanguage('en')
    const cell = (saved_answer: unknown, expires: string | null, no_sign?: boolean) =>
      guidanceCell({ saved_answer: saved_answer as SavedAnswer | undefined, no_sign }, expires, TZ, i18n.t)
    // The result screen said the driver could park: today's lines.
    expect(cell('can_park', null)).toBe('You can park. No expiry shown on the sign.')
    expect(cell('can_park', EXPIRES)).toBe(`You can park. Move by ${evidenceTime(EXPIRES, TZ)}.`)
    expect(cell('can_park', PAST)).toBe(`Parking time ended at ${evidenceTime(PAST, TZ)}.`)
    // "Don't park here", or a permit condition's red line: no row, with or without an expiry.
    for (const expires of [null, EXPIRES, PAST]) expect(cell('dont_park', expires), String(expires)).toBeNull()
    // Saved before the field: an expiry means an answer that let the driver park; none, and it can't tell.
    expect(cell(undefined, null)).toBeNull()
    expect(cell(undefined, EXPIRES)).toBe(MOVE_BY(EXPIRES))
    expect(cell(undefined, PAST)).toBe(ENDED(PAST))
    // A value that isn't one counts as none.
    expect(cell('maybe', null)).toBeNull()
    expect(cell('maybe', EXPIRES)).toBe(MOVE_BY(EXPIRES))
    // A no-sign record keeps its row as before, whatever the field says.
    for (const answer of [undefined, 'can_park', 'dont_park']) {
      expect(cell(answer, null, true), String(answer)).toBe('Not applicable (no sign was read)')
      expect(cell(answer, EXPIRES, true), String(answer)).toBe(MOVE_BY(EXPIRES))
      expect(cell(answer, PAST, true), String(answer)).toBe(ENDED(PAST))
    }
  })
})

describe('the guidance line in an evidence PDF', () => {
  it('English says "You can park" and the whole date and time to move by, while the limit is ahead', async () => {
    const when = evidenceTime(EXPIRES, TZ)
    expect(when).toBe('Sun 25 Oct 2026, 1:55 pm AEDT')
    for (const saved_answer of ['can_park', undefined] as const) {
      const text = await evidencePdfText(record({ saved_answer }), 'en')
      expect(text, String(saved_answer)).toContain(`ParkProof Guidance You can park. Move by ${when}.`)
      expect(text).not.toMatch(/free to park/i)
    }
  })

  it('English says "You can park" when the sign shows no expiry, only when the result screen said so', async () => {
    const text = await evidencePdfText(record({ expires_at: null, saved_answer: 'can_park' }), 'en')
    expect(text).toContain('ParkProof Guidance You can park. No expiry shown on the sign.')
    expect(text).not.toMatch(/free to park/i)
    // Saved before the field, with no expiry: it can't tell, so no row.
    const older = await evidencePdfText(record({ expires_at: null }), 'en')
    expect(older).not.toContain(LABEL())
    expect(older).not.toContain(NO_EXPIRY())
  })

  it('a record saved after "Don\'t park here" prints no guidance row at all, in every language', async () => {
    for (const locale of ['en', 'zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa']) {
      // The logger saves no expiry for 'dont_park' (savedExpiry); one saved before that fix could have one.
      for (const expires_at of [null, EXPIRES]) {
        const text = await evidencePdfText(record({ expires_at, saved_answer: 'dont_park' }), locale)
        const compact = text.replace(/\s+/g, '')
        expect(compact, `${locale} ${expires_at}`).not.toContain(LABEL().replace(/\s+/g, ''))
        expect(compact, `${locale} ${expires_at}`).not.toContain(NO_EXPIRY().replace(/\s+/g, ''))
        expect(compact, `${locale} ${expires_at}`).not.toContain(i18n.t('pdf.evidence.guidanceFree').split('{{when}}')[0].replace(/\s+/g, ''))
        // The rest of the table is still there.
        expect(compact, locale).toContain(i18n.t('pdf.evidence.field.signRules').replace(/\s+/g, ''))
      }
    }
  })

  it('Italian moves the car "entro" the date and time, with no "le" before it', async () => {
    const when = evidenceTime(EXPIRES, TZ)
    const text = await evidencePdfText(record({ saved_answer: 'can_park' }), 'it')
    expect(text).toContain(`Indicazioni ParkProof Parcheggio consentito. Sposta l'auto entro ${when}.`)
    expect(text).not.toContain(`entro le ${when}`)
  })
})

describe('the guidance line in the appeal letter PDF and the account export', () => {
  const DRAFT = {
    ticket_summary: 'Infringement notice TV-0000-1234.',
    appeal_subject: 'Appeal: Infringement Notice TV-0000-1234',
    appeal_letter: 'To the council.',
    notes: 'The letter quotes the sign.',
    evidence_strength: 'moderate' as const,
  }

  async function appealPdfText(session: ParkingSession): Promise<string> {
    await i18n.changeLanguage('en')
    drawn.length = 0
    downloadAppealPdf({ session, draft: DRAFT, editedLetter: 'To the council.', ticketPhoto: JPEG, t: i18n.t, locale: 'en' })
    return drawn.join(' ').replace(/\s+/g, ' ')
  }

  async function exportPdfText(sessions: ParkingSession[]): Promise<string> {
    await i18n.changeLanguage('en')
    drawn.length = 0
    downloadFullExportPdf(
      {
        exported_at: NOW,
        schema: 'parkproof-export-v1',
        account: { user_id: 'u-1', email: null, created_at: null },
        sessions,
      },
      i18n.t,
      'en',
    )
    return drawn.join(' ').replace(/\s+/g, ' ')
  }

  it('the appeal letter PDF: the row for "You can park", none after "Don\'t park here"', async () => {
    expect(await appealPdfText(record({ expires_at: null, saved_answer: 'can_park' }))).toContain(
      'ParkProof Guidance You can park. No expiry shown on the sign.',
    )
    const stop = await appealPdfText(record({ expires_at: null, saved_answer: 'dont_park' }))
    expect(stop).toContain('To the council.')
    expect(stop).not.toContain(LABEL())
    expect(stop).not.toContain('You can park')
  })

  it('the account export: each record by its own answer', async () => {
    const text = await exportPdfText([
      record({ id: 'rec-go', expires_at: null, saved_answer: 'can_park' }),
      record({ id: 'rec-stop', expires_at: null, saved_answer: 'dont_park' }),
      record({ id: 'rec-older', expires_at: null }),
    ])
    expect(text).toContain('Record 3 of 3')
    // Only the first record has the row.
    expect(text.split(LABEL()).length - 1).toBe(1)
    expect(text).toContain('ParkProof Guidance You can park. No expiry shown on the sign.')
  })
})
