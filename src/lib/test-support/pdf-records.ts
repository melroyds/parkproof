// Test-only: a signed record with a driver's own words everywhere a PDF
// prints them, and the four PDFs a driver can make from it.
import type { ParkingSession, SignatureBundle } from '../../types'
import i18n from '../i18n'
import { downloadAppealPdf, downloadFullExportPdf, downloadPdf } from '../pdf'
import { prefetchPdfFont } from '../pdf-fonts'
import { downloadWorkdayPdf } from '../pdf-workday'

/** What the driver typed. */
export interface Typed {
  name: string
  address: string
  note: string
  letter: string
}

const JPEG = 'data:image/jpeg;base64,AAAA'
const WORKDAY = 'aaaaaaaa-1111-4111-8111-111111111111'

function bundle(payload: Record<string, unknown>): SignatureBundle {
  return {
    schema: String(payload.schema),
    signed_at: String(payload.signed_at),
    algorithm: 'ECDSA_SHA_256',
    key_alias: 'alias/parkproof-evidence-signing',
    canonical_payload: JSON.stringify(payload),
    signature_base64: `MEUCIQD${String(payload.kind ?? 'arrival')}==`,
  }
}

/** A signed record with photos, a handover and a departure, as one stop of a workday. */
export function record({ name, address, note }: Typed, stop = 0): ParkingSession {
  const id = `rec-${stop}`
  const location = { lat: -37.8136, lng: 144.9631, address, source: 'gps' as const, accuracy_meters: 450 }
  const context = {
    driver_name: name,
    sign_status: 'readable',
    sign_issues: [],
    rule_flags: null,
    gate_acks: null,
    permit_commitment: null,
    photos: [],
    condition_note: note,
    compliance_type: null,
    jurisdiction: 'VIC',
    workday: { workday_id: WORKDAY, leg_index: stop, stretch_deadline: null, previous_departure_payload_sha256: null },
    boundary: null,
  }
  const handover = { from_driver: name, to_driver: name, handed_over_at: '2026-10-26T23:00:00.000Z', location: null }
  const departure = { ended_at: '2026-10-26T23:50:00.000Z', location, distance_from_arrival_m: 6, return_photos: [] }
  const link = (seq: number, kind: 'arrival_context' | 'handover' | 'departure', data: Record<string, unknown>) => ({
    id: `${id}-${kind}`,
    seq,
    kind,
    captured_at: '2026-10-26T22:00:00.000Z',
    data,
    bundle: bundle({ schema: 'parkproof-addendum-v1', addendum_id: `${id}-${kind}`, kind, session_id: id, seq, signed_at: '2026-10-26T23:50:09.000Z', data }),
  })
  return {
    id,
    arrived_at: '2026-10-26T22:00:00.000Z',
    location,
    sign_photo: JPEG,
    car_photo: JPEG,
    rules: '2P 8am-6pm',
    observations: [],
    expires_at: '2026-10-27T00:00:00.000Z',
    confidence: 'high',
    note,
    driver_name: name,
    condition_note: note,
    ended_at: departure.ended_at,
    workday_id: WORKDAY,
    leg_index: stop,
    signature: bundle({ schema: 'parkproof-evidence-v1', session_id: id, address, signed_at: '2026-10-26T22:00:04.000Z' }),
    addenda: [link(1, 'arrival_context', context), link(2, 'handover', handover), link(3, 'departure', departure)],
  }
}

export const PDF_KINDS = ['evidence', 'appeal letter', 'full export', 'workday'] as const

/** Makes one of the PDFs the way its screen does. The test's jsPDF mock keeps the document. */
export async function makePdf(kind: (typeof PDF_KINDS)[number], locale: string, typed: Typed): Promise<void> {
  await i18n.changeLanguage(locale)
  const { t } = i18n
  const session = record(typed)
  const sessions = [session, record(typed, 1)]
  const appeal = { appeal_subject: typed.name, editedLetter: typed.letter }
  await prefetchPdfFont(locale, sessions, appeal)
  if (kind === 'evidence') downloadPdf(session, t, locale)
  if (kind === 'appeal letter') {
    const draft = { ticket_summary: '', appeal_subject: appeal.appeal_subject, appeal_letter: '', evidence_strength: 'moderate' as const, notes: '' }
    downloadAppealPdf({ session, draft, editedLetter: appeal.editedLetter, ticketPhoto: JPEG, t, locale })
  }
  if (kind === 'full export') {
    const account = { user_id: 'u-1', email: 'driver@example.com', created_at: null }
    downloadFullExportPdf({ exported_at: '2026-10-27T00:00:00.000Z', schema: 'parkproof-export-v1', account, sessions }, t, locale)
  }
  if (kind === 'workday') downloadWorkdayPdf({ legs: sessions, workday: null, t, locale })
}
