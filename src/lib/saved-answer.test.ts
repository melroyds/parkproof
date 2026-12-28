// The answer the result screen's card gave when the driver saved a record
// (`saved_answer`, src/lib/saved-answer.ts), worked out from the card's own
// state (savedAnswerFor in answer-state.ts): every card that tells the
// driver they can park is 'can_park', "Don't park here" and a permit
// condition's red line are 'dont_park'. The server keeps the same list of
// values (lambda/cloud-sync.js).
import { describe, expect, it } from 'vitest'
import type { ParkingRules, SavedPermit } from '../types'
import { SAVED_ANSWERS as SERVER_SAVED_ANSWERS } from '../../lambda/cloud-sync.js'
import { answerStateFor, savedAnswerFor } from './answer-state'
import { SAVED_ANSWERS, isSavedAnswer, savedAnswerOf, savedExpiry } from './saved-answer'
import { applyRefreshOverride, mergeChosenVariant } from './sign-result'

const NOW = Date.parse('2026-12-28T01:00:00.000Z')
const LATER = new Date(NOW + 2 * 60 * 60_000).toISOString()
const EARLIER = new Date(NOW - 10 * 60_000).toISOString()

function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P 8am-6pm',
    observations: [{ scope: 'Whole sign', items: ['2P', '8am-6pm'] }],
    can_park_now: true,
    until: LATER,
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

const permit = (over: Partial<SavedPermit>): SavedPermit => ({
  id: 'p1',
  type: 'resident',
  state: 'VIC',
  area: 'Area 25',
  expires_on: null,
  ...over,
})
const ACCESSIBLE = permit({ id: 'acc', type: 'accessible', area: null })
const RESIDENT_25 = permit({ id: 'r25' })
const RESIDENT_12 = permit({ id: 'r12', area: 'Area 12' })

/** The saved answer for a reading, the driver's saved permits and their answers so far. */
const saved = (result: ParkingRules, permits: SavedPermit[] = [], check: 'yes' | 'no' | null = null, zoneTicked = false) =>
  savedAnswerFor(answerStateFor(result, permits, check, zoneTicked))

describe('the values', () => {
  it('are the two the server keeps', () => {
    expect([...SAVED_ANSWERS]).toEqual(['can_park', 'dont_park'])
    expect([...SAVED_ANSWERS]).toEqual([...SERVER_SAVED_ANSWERS])
  })

  it('anything else counts as none', () => {
    expect(isSavedAnswer('can_park')).toBe(true)
    expect(isSavedAnswer('dont_park')).toBe(true)
    for (const v of [undefined, null, '', 'stop', 'go', 'CAN_PARK', true, 1, {}]) expect(isSavedAnswer(v), String(v)).toBe(false)
    expect(savedAnswerOf({ saved_answer: 'dont_park' })).toBe('dont_park')
    expect(savedAnswerOf({})).toBeNull()
    expect(savedAnswerOf({ saved_answer: 'maybe' as never })).toBeNull()
  })
})

describe('savedAnswerFor: the answer the card gave', () => {
  it('"You can park here" and "Don\'t park here"', () => {
    expect(saved(answer())).toBe('can_park')
    expect(saved(answer({ can_park_now: false, until: null, duration_minutes: null }))).toBe('dont_park')
  })

  it('a time that has already passed is still "You can park here", with its time', () => {
    expect(answerStateFor(answer({ until: EARLIER }), []).kind).toBe('go')
    expect(saved(answer({ until: EARLIER }))).toBe('can_park')
  })

  it('an unclear sign: the most restrictive reading decides', () => {
    for (const sign_status of ['partially_obscured', 'contradictory'] as const) {
      // Still parkable on the strictest reading: "You can probably park here".
      expect(answerStateFor(answer({ sign_status }), []).kind).toBe('unsure')
      expect(saved(answer({ sign_status }))).toBe('can_park')
      // The strictest reading says no.
      expect(saved(answer({ sign_status, can_park_now: false, until: null }))).toBe('dont_park')
    }
    expect(saved(answer({ confidence: 'low' }))).toBe('can_park')
  })

  it('a clarify pick: the side the driver picked', () => {
    const base = answer({
      can_park_now: true,
      clarification: {
        question: 'Where are you parked?',
        options: [
          { label: 'Left side', rules: '2P', observations: [], can_park_now: true, until: LATER, duration_minutes: 120 },
          { label: 'Right side', rules: 'No Stopping', observations: [], can_park_now: false, until: null, duration_minutes: null },
        ],
      },
    })
    expect(saved(mergeChosenVariant(base, base.clarification!.options[0]))).toBe('can_park')
    expect(saved(mergeChosenVariant(base, base.clarification!.options[1]))).toBe('dont_park')
  })

  it('a re-check: the fresh answer over the record\'s own reading', () => {
    const record = {
      id: 'r', arrived_at: EARLIER, location: null, sign_photo: null, car_photo: null,
      rules: '2P 8am-6pm', observations: [], expires_at: EARLIER, confidence: 'high' as const, sign_status: 'readable' as const,
    }
    expect(saved({ ...applyRefreshOverride(answer(), record), is_refresh: true })).toBe('can_park')
    expect(saved({ ...applyRefreshOverride(answer({ can_park_now: false, until: null }), record), is_refresh: true })).toBe('dont_park')
  })

  it('paying is "You can park if you pay"', () => {
    expect(saved(answer({ requires_ticket: true, payment_methods: ['meter'] }))).toBe('can_park')
  })

  it('an accessible bay: a holder only through the saved accessible permit, and not after No', () => {
    const bay = answer({ requires_disabled_permit: true })
    expect(saved(bay, [ACCESSIBLE], 'yes')).toBe('can_park')
    expect(saved(bay, [ACCESSIBLE], 'no')).toBe('dont_park')
    // No saved accessible permit: the card's red line stays, whatever the driver ticks.
    expect(saved(bay, [])).toBe('dont_park')
    expect(saved(bay, [RESIDENT_25])).toBe('dont_park')
  })

  it('a permit zone: with a holder "You can park here", without one the red line', () => {
    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    // The saved permit's area matches the sign's.
    expect(saved(zone, [RESIDENT_25], 'yes')).toBe('can_park')
    // No zone permit saved: the zone's tick makes a holder (the owner's rule).
    expect(saved(zone, [], null, true)).toBe('can_park')
    expect(saved(zone, [], null, false)).toBe('dont_park')
    // Every saved zone permit is for another area: the tick makes no holder.
    expect(saved(zone, [RESIDENT_12], null, true)).toBe('dont_park')
    // No to the matched permit, then the tick for another valid permit.
    expect(saved(zone, [RESIDENT_25], 'no', true)).toBe('can_park')
    expect(saved(zone, [RESIDENT_25], 'no', false)).toBe('dont_park')
  })

  it('a zone whose sign excepts accessible permits: the accessible Yes alone leaves the red line', () => {
    const zone = answer({
      is_permit_zone: true,
      permit_area: '25',
      permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS EXCEPTED' }],
    })
    expect(saved(zone, [ACCESSIBLE], 'yes', false)).toBe('dont_park')
    expect(saved(zone, [ACCESSIBLE], 'yes', true)).toBe('can_park')
  })
})

// The expiry a record read from a sign keeps (`expires_at`, which link 0 signs): the reading's until only when the
// card let the driver park. A stop answer can carry an until anyway, and a permit condition's red line sits over a
// reading with one that the card hid from this driver.
describe('savedExpiry: the expiry the record keeps', () => {
  it("'can_park' keeps the reading's until as it came, a holder's time included", () => {
    expect(savedExpiry(LATER, 'can_park')).toBe(LATER)
    expect(savedExpiry(EARLIER, 'can_park')).toBe(EARLIER)
    expect(savedExpiry('2026-12-28T14:00:00+11:00', 'can_park')).toBe('2026-12-28T14:00:00+11:00')
    expect(savedExpiry(null, 'can_park')).toBeNull()
    expect(savedExpiry(undefined, 'can_park')).toBeNull()
    // The holder's card shows the time on their line, and Save hands 'can_park'.
    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    expect(savedExpiry(zone.until, saved(zone, [RESIDENT_25], 'yes'))).toBe(LATER)
    expect(savedExpiry(zone.until, saved(zone, [], null, true))).toBe(LATER)
  })

  it("'dont_park' keeps none, whatever the reading's until", () => {
    expect(savedExpiry(LATER, 'dont_park')).toBeNull()
    expect(savedExpiry(null, 'dont_park')).toBeNull()
    // A stop answer whose reply carries an until anyway.
    const stop = answer({ can_park_now: false })
    expect(savedExpiry(stop.until, saved(stop))).toBeNull()
    // The red line over a reading with an until: no saved accessible permit, every zone permit for another area.
    const bay = answer({ requires_disabled_permit: true })
    expect(savedExpiry(bay.until, saved(bay, []))).toBeNull()
    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    expect(savedExpiry(zone.until, saved(zone, [RESIDENT_12], null, true))).toBeNull()
  })

  it('no answer, or a value that is not one, keeps none: only the result screen hands one over', () => {
    for (const answerValue of [undefined, null, '', 'CAN_PARK', 'go', true]) {
      expect(savedExpiry(LATER, answerValue), String(answerValue)).toBeNull()
    }
  })
})
