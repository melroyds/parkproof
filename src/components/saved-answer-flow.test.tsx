// @vitest-environment happy-dom
//
// The answer the result screen gave, from the tap to the saved record
// (`saved_answer`): the real ParkingResult hands its answers to the draft
// (withResultAnswers, as App does), and the real SessionLogger saves the
// record from that draft. Every way to reach Save or "Log it anyway": a
// fresh read, a clarify pick, a re-check, an unclear sign (the strictest
// reading), a permit zone with and without a holder, an accessible bay with
// and without one, paying, and a time that has already passed. The no-sign
// logger saves none. The record's signed parts never carry it: neither link
// 0's request nor the arrival_context of link 1. Then the expiry the record
// keeps: the reading's until only for 'can_park', so a record saved after
// "Don't park here" or a permit condition's red line has no countdown, no
// Home card, no expiry reminders, calendar file or PDF time, no limit in a
// share, and link 0 signs no expiry.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { applyLogDraftDefaults, buildArrivalContext, emptyLogDraft } from '../lib/evidence-chain'
import { withResultAnswers, type ResultAnswers } from '../lib/permit-answer'
import { applyRefreshOverride, mergeChosenVariant } from '../lib/sign-result'
import { buildArrivalRequest, prepareNewRecord } from '../lib/signing'
import { isActiveRecord, saveSession } from '../lib/storage'
import { downloadIcs } from '../lib/ics'
import { sessionRows } from '../lib/pdf'
import { buildSharePayload } from '../lib/share-link'
import type { ParkingRules, ParkingSession, SavedPermit, SignatureBundle } from '../types'
import ParkingResult from './ParkingResult'
import ReminderOptions from './ReminderOptions'
import SessionLogger from './SessionLogger'

vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({ dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()), mediaType: 'image/jpeg' }),
}))
vi.mock('../lib/geocode', () => ({ reverseGeocode: async () => null, forwardGeocode: async () => null, reverseGeocodeDetails: async () => null }))

const t = i18n.t.bind(i18n)
const SIGN = 'data:image/jpeg;base64,' + btoa('scan-sign')
const LATER = () => new Date(Date.now() + 2 * 60 * 60_000).toISOString()
const EARLIER = () => new Date(Date.now() - 10 * 60_000).toISOString()

function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P 8am-6pm',
    observations: [{ scope: 'Whole sign', items: ['2P', '8am-6pm'] }],
    can_park_now: true,
    until: LATER(),
    duration_minutes: 120,
    confidence: 'high',
    requires_ticket: false,
    payment_methods: null,
    requires_disabled_permit: false,
    is_permit_zone: false,
    permit_area: null,
    is_area_sign: false,
    permit_exception: [],
    recurring_restrictions: [],
    next_transition: null,
    clarification: null,
    ...over,
  }
}
const STOP: Partial<ParkingRules> = { can_park_now: false, until: null, duration_minutes: null }

const permit = (over: Partial<SavedPermit>): SavedPermit => ({ id: 'p1', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: null, ...over })
const ACCESSIBLE = permit({ id: 'acc', type: 'accessible', area: null })
const RESIDENT_25 = permit({ id: 'r25' })
const RESIDENT_12 = permit({ id: 'r12', area: 'Area 12' })

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  setPhotoBackendForTests(createMemoryPhotoBackend())
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await new Promise((r) => setTimeout(r, 20))
  setPhotoBackendForTests(null)
})

type Way = 'save' | 'override'

/**
 * The result screen for `result`, with `act` doing what the driver does there, then Save (or "Log
 * it anyway"); the answers it hands on go into the draft as App does it, and the sign logger saves
 * the record from that draft. Returns the record and its draft.
 */
async function saveThrough(
  result: ParkingRules,
  { permits = [], act: driver = () => {}, way = 'save' }: { permits?: SavedPermit[]; act?: () => void; way?: Way } = {},
): Promise<{ record: ParkingSession; answers: ResultAnswers }> {
  const onLogSession = vi.fn<(a: ResultAnswers) => void>()
  render(
    <ParkingResult
      result={result}
      signPhoto={SIGN}
      coords={{ lat: -37.8136, lng: 144.9631 }}
      onScanAnother={vi.fn()}
      onLogSession={onLogSession}
      onRetake={vi.fn()}
      permits={permits}
    />,
  )
  driver()
  const button =
    way === 'override'
      ? screen.getByRole('button', { name: t('result.cantParkOverrideCta') })
      : screen.getByRole('button', { name: t('result.logCta') })
  expect((button as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(button)
  expect(onLogSession).toHaveBeenCalledTimes(1)
  const answers = onLogSession.mock.calls[0][0]
  cleanup()

  const onComplete = vi.fn<(s: ParkingSession) => void>()
  render(
    <SessionLogger
      rules={result}
      signPhoto={SIGN}
      signPhotoMeta={{ captured_at: new Date().toISOString(), source: 'camera_input' }}
      draft={withResultAnswers(emptyLogDraft(), answers)}
      onComplete={onComplete}
      onCancel={vi.fn()}
    />,
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('logger.saveSession') }))
  })
  await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  const record = onComplete.mock.calls[0][0]
  cleanup()
  return { record, answers }
}

const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }))
const yes = (question: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: question })).getByRole('radio', { name: t('common.yes') }))

describe('the saved record keeps the answer the result screen gave', () => {
  it('a fresh read: "You can park here", and "Don\'t park here" through "Log it anyway"', async () => {
    expect((await saveThrough(answer())).record.saved_answer).toBe('can_park')
    const stop = await saveThrough(answer(STOP), { way: 'override' })
    expect(stop.record.saved_answer).toBe('dont_park')
    // No expiry on the record (this stop answer has no until, and one with an until keeps none either: below),
    // the case the PDF got wrong.
    expect(stop.record.expires_at).toBeNull()
  })

  it('a clarify pick: the side the driver picked', async () => {
    const base = answer({
      clarification: {
        question: 'Where are you parked?',
        options: [
          { label: 'Left side', rules: '2P', observations: [], can_park_now: true, until: LATER(), duration_minutes: 120 },
          { label: 'Right side', rules: 'No Stopping', observations: [], can_park_now: false, until: null, duration_minutes: null },
        ],
      },
    })
    const left = await saveThrough(mergeChosenVariant(base, base.clarification!.options[0]))
    expect(left.record.saved_answer).toBe('can_park')
    expect(left.record.chosen_label).toBe('Left side')
    const right = await saveThrough(mergeChosenVariant(base, base.clarification!.options[1]), { way: 'override' })
    expect(right.record.saved_answer).toBe('dont_park')
  })

  it('a re-check: the fresh answer over the record\'s reading', async () => {
    const earlier = {
      id: 'r-earlier', arrived_at: EARLIER(), location: null, sign_photo: null, car_photo: null,
      rules: '2P 8am-6pm', observations: [], expires_at: EARLIER(), confidence: 'high' as const, sign_status: 'readable' as const,
    }
    const go = { ...applyRefreshOverride(answer(), earlier), is_refresh: true }
    expect((await saveThrough(go)).record.saved_answer).toBe('can_park')
    const stop = { ...applyRefreshOverride(answer(STOP), earlier), is_refresh: true }
    expect((await saveThrough(stop, { way: 'override' })).record.saved_answer).toBe('dont_park')
  })

  it('an unclear sign: "You can probably park here", or the strictest reading\'s "Don\'t park here"', async () => {
    for (const sign_status of ['partially_obscured', 'contradictory'] as const) {
      const issues = { sign_status, sign_issues: ['The bottom plate is covered by a branch'] }
      expect((await saveThrough(answer(issues))).record.saved_answer, sign_status).toBe('can_park')
      expect((await saveThrough(answer({ ...issues, ...STOP }), { way: 'override' })).record.saved_answer, sign_status).toBe('dont_park')
    }
  })

  it('a time that has already passed: still the answer the card gave', async () => {
    const { record } = await saveThrough(answer({ until: EARLIER() }))
    expect(record.saved_answer).toBe('can_park')
    expect(Date.parse(record.expires_at!)).toBeLessThan(Date.now())
  })

  it('paying: "You can park if you pay"', async () => {
    const { record } = await saveThrough(answer({ requires_ticket: true, payment_methods: ['meter'] }), {
      act: () => tick(t('result.payRequired.ack')),
    })
    expect(record.saved_answer).toBe('can_park')
  })

  it('a permit zone: a holder\'s "You can park here", and the red line for anyone else', async () => {
    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    const ack = t('result.permitZone.ackWithArea', { area: '25' })
    // A saved permit for Area 25, Yes to its question.
    expect((await saveThrough(zone, { permits: [RESIDENT_25], act: () => yes(t('result.permit.forThisCarQuestion')) })).record.saved_answer).toBe('can_park')
    // No zone permit saved: the tick makes a holder.
    expect((await saveThrough(zone, { act: () => tick(ack) })).record.saved_answer).toBe('can_park')
    // Every saved zone permit for another area: the tick opens Save, and the card keeps its red line.
    const other = await saveThrough(zone, { permits: [RESIDENT_12], act: () => tick(ack) })
    expect(other.record.saved_answer).toBe('dont_park')
    expect(other.record.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
  })

  it('an accessible bay: the saved permit\'s Yes, or the tick box alone and the red line', async () => {
    const bay = answer({ requires_disabled_permit: true, until: null, duration_minutes: null })
    expect((await saveThrough(bay, { permits: [ACCESSIBLE], act: () => yes(t('result.permit.accessibleHolderQuestion')) })).record.saved_answer).toBe('can_park')
    expect((await saveThrough(bay, { act: () => tick(t('result.permitRequired.ack')) })).record.saved_answer).toBe('dont_park')
  })

  it('never in anything signed: link 0\'s request and link 1\'s arrival_context', async () => {
    const { record, answers } = await saveThrough(answer(STOP), { way: 'override' })
    expect(record.saved_answer).toBe('dont_park')
    const draft = withResultAnswers(emptyLogDraft(), answers)
    expect(draft.saved_answer).toBe('dont_park')
    const prepared = await prepareNewRecord(record)
    expect(prepared.saved_answer).toBe('dont_park')
    const request = await buildArrivalRequest(prepared)
    expect(request).not.toBeNull()
    expect(JSON.stringify(request)).not.toMatch(/saved_answer|dont_park|can_park/)
    expect(JSON.stringify(buildArrivalContext(prepared, draft))).not.toMatch(/saved_answer|dont_park|can_park/)
  })
})

// The expiry the record keeps (savedExpiry in src/lib/saved-answer.ts): the reading's until only when the card let
// the driver park. A stop answer can carry an until anyway (the reader breaking the prompt's rule, a stop option in a
// clarify list, a re-check), and a permit condition's red line sits over a reading with one, which the card hid from
// this driver. Kept, it read as leave to park until then everywhere the record goes.
describe('the expiry the record keeps', () => {
  const AUTH: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }
  const TZ = 'Australia/Melbourne'
  const BUNDLE: SignatureBundle = {
    schema: 'parkproof-evidence-v2',
    signed_at: new Date().toISOString(),
    algorithm: 'ECDSA_SHA_256',
    key_alias: 'alias/parkproof-evidence-signing',
    canonical_payload: '{"schema":"parkproof-evidence-v2"}',
    signature_base64: 'MEUCIQDabc+/def==',
  }
  const EXPIRES_INTRO = t('reminders.intro').split('<strong>')[0]
  const CHECK_IN_CHIP = t('reminders.noSign.chipHour', { count: 1 })

  /** The reminder screen the record lands on after Save. Nothing is tapped there, so nothing is booked. */
  function renderReminders(record: ParkingSession) {
    saveSession(record)
    render(
      <AuthContext.Provider value={AUTH}>
        <ReminderOptions session={record} onDone={vi.fn()} />
      </AuthContext.Provider>,
    )
  }

  /** A record with no expiry, everywhere its expiry would show. */
  async function expectNoExpiryAnywhere(record: ParkingSession) {
    expect(record.expires_at).toBeNull()
    // Link 0 signs no expiry.
    expect((await buildArrivalRequest(await prepareNewRecord(record)))?.expires_at).toBeNull()
    // No Home card counting down (a record with no end time has none at all, R3-04).
    expect(isActiveRecord(record)).toBe(false)
    // The PDF: "Expires at" is a dash, and no "ParkProof Guidance" row.
    const rows = sessionRows(record, TZ, t)
    expect(rows.find(([label]) => label === t('pdf.evidence.field.expiresAt'))?.[1]).toBe(t('pdf.common.dash'))
    expect(rows.some(([label]) => label === t('pdf.evidence.field.guidance'))).toBe(false)
    // No calendar file that says the parking expires.
    expect(() => downloadIcs(record, [0], t)).toThrow(t('reminders.noExpiry'))
    // A share carries no limit of the sender's either.
    expect(buildSharePayload({ ...record, signature: BUNDLE })?.standard_until).toBeNull()
    // The reminder screen is the check-in picker, with no "Parking expires at".
    renderReminders(record)
    expect(screen.getByRole('button', { name: CHECK_IN_CHIP })).toBeTruthy()
    expect(document.body.textContent).not.toContain(EXPIRES_INTRO)
    expect(screen.queryByRole('button', { name: t('reminders.chipAtExpiry') })).toBeNull()
    cleanup()
  }

  it('a stop answer whose reply carries an until keeps no expiry, and lands on the check-in picker', async () => {
    const stopWithUntil = answer({ can_park_now: false, until: LATER(), duration_minutes: 60 })
    const { record } = await saveThrough(stopWithUntil, { way: 'override' })
    expect(record.saved_answer).toBe('dont_park')
    await expectNoExpiryAnywhere(record)
  })

  it('a stop option in a clarify list, and a re-check that says stop, keep none either', async () => {
    const base = answer({
      clarification: {
        question: 'Where are you parked?',
        options: [
          { label: 'Left side', rules: '2P', observations: [], can_park_now: true, until: LATER(), duration_minutes: 120 },
          { label: 'Right side', rules: 'No Stopping 4pm-6pm', observations: [], can_park_now: false, until: LATER(), duration_minutes: null },
        ],
      },
    })
    const right = await saveThrough(mergeChosenVariant(base, base.clarification!.options[1]), { way: 'override' })
    expect(right.record.saved_answer).toBe('dont_park')
    expect(right.record.expires_at).toBeNull()
    const earlier = {
      id: 'r-earlier', arrived_at: EARLIER(), location: null, sign_photo: null, car_photo: null,
      rules: '2P 8am-6pm', observations: [], expires_at: EARLIER(), confidence: 'high' as const, sign_status: 'readable' as const,
    }
    const recheck = { ...applyRefreshOverride(answer({ can_park_now: false, until: LATER() }), earlier), is_refresh: true }
    const stop = await saveThrough(recheck, { way: 'override' })
    expect(stop.record.saved_answer).toBe('dont_park')
    expect(stop.record.expires_at).toBeNull()
  })

  it('the red line over a reading with an until keeps none: an accessible bay ticked with no saved accessible permit', async () => {
    const { record } = await saveThrough(answer({ requires_disabled_permit: true }), { act: () => tick(t('result.permitRequired.ack')) })
    expect(record.saved_answer).toBe('dont_park')
    expect(record.gate_acks).toEqual({ meter_ticket: null, permit_zone: null, accessible_permit: true })
    await expectNoExpiryAnywhere(record)
  })

  it('the red line keeps none at a zone too: every saved zone permit for another area, or the accessible Yes where the sign excepts it', async () => {
    const ack = t('result.permitZone.ackWithArea', { area: '25' })
    const other = await saveThrough(answer({ is_permit_zone: true, permit_area: '25' }), { permits: [RESIDENT_12], act: () => tick(ack) })
    expect(other.record.saved_answer).toBe('dont_park')
    expect(other.record.expires_at).toBeNull()

    const excepting = answer({
      is_permit_zone: true,
      permit_area: '25',
      permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS EXCEPTED' }],
    })
    const accessibleYes = await saveThrough(excepting, { permits: [ACCESSIBLE], act: () => yes(t('result.permit.accessibleHolderQuestion')) })
    expect(accessibleYes.record.saved_answer).toBe('dont_park')
    // As App saves it: the draft's permit context goes on the record, with its salt.
    const saved = await prepareNewRecord(applyLogDraftDefaults(accessibleYes.record, withResultAnswers(emptyLogDraft(), accessibleYes.answers)))
    // The permit context still records the zone permit holders' time the card hid (only its commitment is signed)...
    expect(saved.permit_context?.standard_until).toBe(new Date(excepting.until!).toISOString())
    // ...but the record keeps no expiry, and nothing shares that time (expectNoExpiryAnywhere checks the share).
    await expectNoExpiryAnywhere(saved)
  })

  it('an answer that let the driver park keeps its time: a plain go answer, a zone holder, the zone tick with no zone permit saved, an accessible holder, paying', async () => {
    const plain = answer()
    const go = await saveThrough(plain)
    expect(go.record.saved_answer).toBe('can_park')
    expect(go.record.expires_at).toBe(plain.until)
    expect((await buildArrivalRequest(await prepareNewRecord(go.record)))?.expires_at).toBe(plain.until)
    expect(isActiveRecord(go.record)).toBe(true)
    // Its reminder screen counts down to that time.
    renderReminders(go.record)
    expect(document.body.textContent).toContain(EXPIRES_INTRO)
    expect(screen.queryByRole('button', { name: CHECK_IN_CHIP })).toBeNull()
    cleanup()

    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    const holder = await saveThrough(zone, { permits: [RESIDENT_25], act: () => yes(t('result.permit.forThisCarQuestion')) })
    expect(holder.record.saved_answer).toBe('can_park')
    expect(holder.record.expires_at).toBe(zone.until)
    const ticked = await saveThrough(zone, { act: () => tick(t('result.permitZone.ackWithArea', { area: '25' })) })
    expect(ticked.record.saved_answer).toBe('can_park')
    expect(ticked.record.expires_at).toBe(zone.until)

    const bay = answer({ requires_disabled_permit: true })
    const accessible = await saveThrough(bay, { permits: [ACCESSIBLE], act: () => yes(t('result.permit.accessibleHolderQuestion')) })
    expect(accessible.record.saved_answer).toBe('can_park')
    expect(accessible.record.expires_at).toBe(bay.until)

    const pay = answer({ requires_ticket: true, payment_methods: ['meter'] })
    const paid = await saveThrough(pay, { act: () => tick(t('result.payRequired.ack')) })
    expect(paid.record.expires_at).toBe(pay.until)
  })
})

describe('the no-sign logger', () => {
  it('saves no answer: there was none, even with a draft that carries one', async () => {
    const onComplete = vi.fn<(s: ParkingSession) => void>()
    render(
      <SessionLogger
        mode="no-sign"
        rules={null}
        signPhoto={null}
        draft={{ ...emptyLogDraft(), saved_answer: 'can_park' }}
        onComplete={onComplete}
        onCancel={vi.fn()}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('logger.saveSession') }))
    })
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    const record = onComplete.mock.calls[0][0]
    expect(record.no_sign).toBe(true)
    expect('saved_answer' in record).toBe(false)
  })
})
