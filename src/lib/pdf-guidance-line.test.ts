// @vitest-environment happy-dom
//
// The guidance line in a real evidence PDF (buildGuidance in pdf.ts, drawn
// by every PDF of a record): "You can park. Move by {{when}}." while the
// limit is still ahead, "You can park. No expiry shown on the sign." with
// none. English said "Free to park", which also reads as "parking costs
// nothing", on a document meant for a dispute. Italian put "le" before
// {{when}}, which is a whole date and time. The words come from
// scripts/_i18n_inject_pdf_free_to_park.mjs, and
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
import type { ParkingSession } from '../types'
import { downloadPdf } from './pdf'
import { evidenceTime } from './record-times'

const TZ = 'Australia/Melbourne'
/** When the PDF is made: Sun 25 Oct 2026, 12:00 pm AEDT. */
const NOW = '2026-10-25T01:00:00.000Z'
/** The sign's limit, still ahead when the PDF is made: 1:55 pm AEDT. */
const EXPIRES = '2026-10-25T02:55:00.000Z'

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

describe('the guidance line in an evidence PDF', () => {
  it('English says "You can park" and the whole date and time to move by, while the limit is ahead', async () => {
    const when = evidenceTime(EXPIRES, TZ)
    expect(when).toBe('Sun 25 Oct 2026, 1:55 pm AEDT')
    const text = await evidencePdfText(record(), 'en')
    expect(text).toContain(`ParkProof Guidance You can park. Move by ${when}.`)
    expect(text).not.toMatch(/free to park/i)
  })

  it('English says "You can park" when the sign shows no expiry', async () => {
    const text = await evidencePdfText(record({ expires_at: null }), 'en')
    expect(text).toContain('ParkProof Guidance You can park. No expiry shown on the sign.')
    expect(text).not.toMatch(/free to park/i)
  })

  it('Italian moves the car "entro" the date and time, with no "le" before it', async () => {
    const when = evidenceTime(EXPIRES, TZ)
    const text = await evidencePdfText(record(), 'it')
    expect(text).toContain(`Indicazioni ParkProof Parcheggio consentito. Sposta l'auto entro ${when}.`)
    expect(text).not.toContain(`entro le ${when}`)
  })
})
