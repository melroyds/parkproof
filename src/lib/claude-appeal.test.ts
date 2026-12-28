// @vitest-environment happy-dom
//
// draftAppeal (spec T1b item 6) sends the record's times as separately
// labelled, pre-formatted values: phone clock for the logged time and the
// I've left tap, server clock for ParkProof's signing time of each part, in
// the record's zone with its name, plus location_source. The standalone
// appeal (no record) still sends session null. An appeal from the notice
// screen also sends the notice's date and time as the driver left them.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParkingSession, SignatureBundle } from '../types'

const { postJsonAndPoll } = vi.hoisted(() => ({ postJsonAndPoll: vi.fn(async () => ({})) }))
vi.mock('./api', () => ({ postJsonAndPoll, endpointUrl: (p: string) => `/api${p}` }))

import { appealSessionBody, draftAppeal } from './claude'

const LINK0: SignatureBundle = {
  schema: 'parkproof-evidence-v1',
  signed_at: '2026-10-24T23:55:04.000Z',
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'alias/parkproof-evidence-signing',
  canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', arrived_at: '2026-10-24T23:55:00.000Z', signed_at: '2026-10-24T23:55:04.000Z' }),
  signature_base64: 'MEUCIQ',
}

function record(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-appeal',
    arrived_at: '2026-10-24T23:55:00.000Z',
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St', source: 'manual' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: '2026-10-25T01:55:00.000Z',
    confidence: 'high',
    ...overrides,
  }
}

/** The body of the last request. */
const sentBody = () => (postJsonAndPoll.mock.calls.at(-1) as unknown as [string, Record<string, unknown>])[1]

beforeEach(() => {
  postJsonAndPoll.mockClear()
  localStorage.clear()
})

describe('draftAppeal', () => {
  it('sends the labelled, zoned times and location_source with the record', async () => {
    await draftAppeal('AAAA', 'image/jpeg', record({ signature: LINK0, ended_at: '2026-10-25T01:30:00.000Z' }))
    const [path, body] = postJsonAndPoll.mock.calls[0] as unknown as [string, { session: ReturnType<typeof appealSessionBody> }]
    expect(path).toBe('/draft-appeal')
    expect(body.session.evidence).toMatchObject({
      time_zone: 'Australia/Melbourne',
      arrival_phone: 'Sun 25 Oct 2026, 10:55 am AEDT',
      arrival_signed: 'Sun 25 Oct 2026, 10:55 am AEDT',
      arrival_signing: 'signed',
      departure_tapped: 'Sun 25 Oct 2026, 12:30 pm AEDT',
      departure_signed: null,
      location_source: 'manual',
    })
    expect(body.session.rules).toBe('2P')
  })

  // The Lambda puts the expiry to the model as "The sign reading said parking would end at", true only
  // for a record whose result screen told the driver they could park. After "Don't park here", after a
  // permit condition's red line (its until is the permit holders' time) and on a record that can't tell,
  // it isn't sent, and the saved answer itself never is.
  it('sends the expiry only with a record whose result screen said the driver could park', async () => {
    const zoned = 'Sun 25 Oct 2026, 12:55 pm AEDT'
    await draftAppeal('AAAA', 'image/jpeg', record({ saved_answer: 'can_park' }))
    let body = sentBody() as { session: ReturnType<typeof appealSessionBody> }
    expect(body.session.expires_at).toBe('2026-10-25T01:55:00.000Z')
    expect(body.session.evidence.expires).toBe(zoned)
    for (const saved_answer of ['dont_park', undefined] as const) {
      await draftAppeal('AAAA', 'image/jpeg', record({ saved_answer }))
      body = sentBody() as { session: ReturnType<typeof appealSessionBody> }
      expect(body.session.expires_at, String(saved_answer)).toBeNull()
      expect(body.session.evidence.expires, String(saved_answer)).toBeNull()
      // Everything else still goes.
      expect(body.session.evidence.arrival_phone).toBe('Sun 25 Oct 2026, 10:55 am AEDT')
      expect(body.session.rules).toBe('2P')
    }
    for (const call of postJsonAndPoll.mock.calls) expect(JSON.stringify(call)).not.toMatch(/saved_answer|dont_park|can_park/)
  })

  it('a departure ended on this device is "pending" until signed; on an old record never ended here, "none"', () => {
    const ended = record({ signature: LINK0, ended_at: '2026-10-25T01:30:00.000Z' })
    const later = Date.parse('2026-10-25T02:00:00.000Z')
    expect(appealSessionBody(ended, later).evidence.departure_signing).toBe('none')
    localStorage.setItem('parkproof.signing.state.v2', JSON.stringify({ 'rec-appeal': { ended_here: true } }))
    expect(appealSessionBody(ended, later).evidence.departure_signing).toBe('pending')
  })

  it('the standalone appeal sends no record', async () => {
    await draftAppeal('AAAA', 'image/jpeg', null)
    expect((postJsonAndPoll.mock.calls[0] as unknown as [string, { session: unknown }])[1].session).toBeNull()
  })

  // The Lambda reads the photo again, so a date or time the driver corrected
  // on the notice screen reaches the letter only if it is sent.
  it("sends the notice's date and time as the driver left them, with a record or without one", async () => {
    for (const session of [record(), null]) {
      await draftAppeal('AAAA', 'image/jpeg', session, { date: '2026-10-25', time: '14:10' })
      expect(sentBody()).toMatchObject({ notice_date: '2026-10-25', notice_time: '14:10' })
      expect(sentBody().session === null).toBe(session === null)
    }
  })

  it('sends only the one that is filled in, and nothing else the notice screen holds', async () => {
    const notice = { ticket_image_base64: 'AAAA', ticket_media_type: 'image/jpeg', session: null }
    // The screen's own snapshot has more in it (the photo, the fields, the match).
    const snapshot = { issuingState: 'VIC', selectedId: 'rec-appeal', noticePoint: { lat: -37.8, lng: 144.9 } }
    await draftAppeal('AAAA', 'image/jpeg', null, { ...snapshot, date: '2026-10-25', time: '' })
    expect(sentBody()).toEqual({ ...notice, notice_date: '2026-10-25' })
    await draftAppeal('AAAA', 'image/jpeg', null, { ...snapshot, date: '', time: '14:10' })
    expect(sentBody()).toEqual({ ...notice, notice_time: '14:10' })
  })

  it('without a date or a time the request has no new fields', async () => {
    for (const when of [undefined, null, { date: '', time: '' }]) {
      await draftAppeal('AAAA', 'image/jpeg', null, when)
      expect(Object.keys(sentBody())).toEqual(['ticket_image_base64', 'ticket_media_type', 'session'])
    }
  })
})
