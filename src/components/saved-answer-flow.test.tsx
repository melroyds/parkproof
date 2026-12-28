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
// 0's request nor the arrival_context of link 1.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { buildArrivalContext, emptyLogDraft } from '../lib/evidence-chain'
import { withResultAnswers, type ResultAnswers } from '../lib/permit-answer'
import { applyRefreshOverride, mergeChosenVariant } from '../lib/sign-result'
import { buildArrivalRequest, prepareNewRecord } from '../lib/signing'
import type { ParkingRules, ParkingSession, SavedPermit } from '../types'
import ParkingResult from './ParkingResult'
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
    // The stop answer's until is null: the record has no expiry, the case the PDF got wrong.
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
