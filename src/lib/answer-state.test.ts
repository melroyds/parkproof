// The answer card's four states (design audit F1, F2 and F6), one row of
// the audit plan's state table at a time:
//   1 stop, 2 and 3 an accessible bay with and without a usable accessible
//   permit, 4 and 5 a permit zone with and without a usable permit, 6 pay
//   only, 7 unsure, 8 go, 9 a condition with an unsure reason;
// each with and without saved permits, a permit area that matches the sign,
// one that doesn't and one that can't be compared, an accessible bay in a
// permit zone (accessible wins the headline, and its holder waits for the
// zone's tick), paying with each condition, a re-check's answer and an
// answer from a server older than T3; then the driver's answer to the
// permit's question, a holder's time that is also the reading's heads-up,
// and the zone's tick box where the app can't check the area (the owner's
// rule after the fourth review).
import { describe, expect, it } from 'vitest'
import type { ParkingRules, ParkingSession, PermitException, SavedPermit } from '../types'
import { accessibleGateShows, permitZoneGateShows } from './permit-answer'
import { applyRefreshOverride } from './sign-result'
import {
  answerConditionsOf,
  answerHeadlineFor,
  answerStateFor,
  permitConditionWithoutHolder,
  savedAnswerFor,
  unsureCheckKey,
  unsureReasonOf,
  type AnswerState,
} from './answer-state'

const UNTIL = '2026-12-06T23:00:00+11:00'

const ACCESSIBLE: SavedPermit = { id: 'p-acc', type: 'accessible', state: 'VIC', area: null, expires_on: null }
const RESIDENT_25: SavedPermit = { id: 'p-res', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: null }
const RESIDENT_12: SavedPermit = { ...RESIDENT_25, id: 'p-res-12', area: 'Area 12' }
const RESIDENT_NO_AREA: SavedPermit = { ...RESIDENT_25, id: 'p-res-x', area: null }
const BUSINESS_25: SavedPermit = { id: 'p-bus', type: 'business', state: 'VIC', area: 'Zone 25', expires_on: null }

/** A T3 answer: a readable 2P sign, parking allowed until 11 pm. */
function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P',
    observations: [{ scope: 'Whole sign', items: ['2P'] }],
    can_park_now: true,
    until: UNTIL,
    duration_minutes: 82,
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

/** The same answer from a server older than T3: no sign status, no exceptions. */
function preT3(over: Partial<ParkingRules> = {}): ParkingRules {
  const { sign_status: _s, sign_issues: _i, is_area_sign: _a, permit_exception: _p, recurring_restrictions: _r, ...old } = answer(over)
  void [_s, _i, _a, _p, _r]
  return old
}

const exception = (permit_type: PermitException['permit_type'], text = 'PERMIT HOLDERS EXCEPTED'): PermitException => ({
  applies: true,
  permit_type,
  text,
})

const state = (over: Partial<AnswerState>): AnswerState => ({
  kind: 'go',
  conditions: [],
  unsure: null,
  holder: null,
  holderPermit: null,
  time: 'pill',
  withoutPermitKicker: false,
  ...over,
})

interface Row {
  name: string
  result: ParkingRules
  permits: SavedPermit[]
  /** The zone's tick box, ticked (answerStateFor's fourth argument). Default false. */
  zoneTicked?: boolean
  want: AnswerState
  headline: string
  area?: string
}

const ROWS: Row[] = [
  // ── Row 1: stop ──
  {
    name: '1 stop, no permits',
    result: answer({ can_park_now: false, until: null }),
    permits: [],
    want: state({ kind: 'stop', time: 'none' }),
    headline: 'result.cantPark',
  },
  {
    name: '1 stop, the flags of a condition ignored: no gate is asked when parking is not allowed',
    result: answer({ can_park_now: false, requires_disabled_permit: true, is_permit_zone: true, requires_ticket: true }),
    permits: [ACCESSIBLE, RESIDENT_25],
    want: state({ kind: 'stop', time: 'none' }),
    headline: 'result.cantPark',
  },
  {
    name: '1 stop, the sign prints an exception for a saved permit: "Without a permit" above',
    result: answer({ can_park_now: false, until: null, permit_exception: [exception('resident')] }),
    permits: [RESIDENT_25],
    want: state({ kind: 'stop', time: 'none', withoutPermitKicker: true }),
    headline: 'result.cantPark',
  },
  {
    name: '1 stop on an unclear sign: still stop, the banner below says why',
    result: answer({ can_park_now: false, until: null, sign_status: 'contradictory', confidence: 'low' }),
    permits: [],
    want: state({ kind: 'stop', time: 'none' }),
    headline: 'result.cantPark',
  },

  // ── Row 2: accessible bay, usable accessible permit ──
  {
    name: '2 accessible bay, a saved accessible permit, a time: only on the holder line',
    result: answer({ requires_disabled_permit: true }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'condition', conditions: ['accessible'], holder: 'accessible', holderPermit: ACCESSIBLE, time: 'holderLine' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '2 accessible bay at all times (no time): no time anywhere',
    result: answer({ requires_disabled_permit: true, until: null, duration_minutes: null }),
    permits: [ACCESSIBLE, RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['accessible'], holder: 'accessible', holderPermit: ACCESSIBLE, time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '2 accessible bay that prints its own exception: no "Without a permit" kicker over a permit condition',
    result: answer({ requires_disabled_permit: true, until: null, permit_exception: [exception('accessible', 'ONLY')] }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'condition', conditions: ['accessible'], holder: 'accessible', holderPermit: ACCESSIBLE, time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },

  // ── Row 3: accessible bay, no usable accessible permit ──
  {
    name: '3 accessible bay, no saved permit: no time, even with one in the answer',
    result: answer({ requires_disabled_permit: true }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['accessible'], time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '3 accessible bay, only a resident permit saved',
    result: answer({ requires_disabled_permit: true }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['accessible'], time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },

  // ── Row 4: permit zone, usable resident or business permit ──
  {
    name: '4 permit zone Area 25, a saved permit for Area 25 (match): the area in the headline',
    result: answer({ is_permit_zone: true, permit_area: '25', until: null, duration_minutes: null }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: RESIDENT_25, time: 'none' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  {
    name: '4 permit zone Area 25 with a time, a saved permit for Zone 25: the time on the holder line',
    result: answer({ is_permit_zone: true, permit_area: '25' }),
    permits: [BUSINESS_25],
    want: state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: BUSINESS_25, time: 'holderLine' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  {
    name: '4 permit zone, one permit for another area and one that matches: the match is the holder',
    result: answer({ is_permit_zone: true, permit_area: '25' }),
    permits: [RESIDENT_12, RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: RESIDENT_25, time: 'holderLine' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },

  // ── Row 5: permit zone, no usable permit ──
  {
    name: '5 permit zone with a time (the zone ends at 11 pm), no saved permit: no time anywhere',
    result: answer({ is_permit_zone: true }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }),
    headline: 'result.answer.permitHoldersOnly',
  },
  {
    name: '5 permit zone Area 25, the saved permit is for Area 12 (mismatch): not a holder',
    result: answer({ is_permit_zone: true, permit_area: '25' }),
    permits: [RESIDENT_12],
    want: state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  {
    name: '5 permit zone, only an accessible permit saved: it is no permit for the zone',
    result: answer({ is_permit_zone: true, permit_area: '25' }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  // A zone permit whose area the code couldn't compare with the sign's is
  // no match (code review R3): the card can't tell this driver they may park.
  {
    name: '5 permit zone Area 25 with a time, a saved permit with no area: not compared, so no holder and no time',
    result: answer({ is_permit_zone: true, permit_area: '25' }),
    permits: [RESIDENT_NO_AREA],
    want: state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  {
    name: '5 permit zone naming no area, a saved permit for Zone 25: nothing to compare, so no holder',
    result: answer({ is_permit_zone: true }),
    permits: [BUSINESS_25],
    want: state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }),
    headline: 'result.answer.permitHoldersOnly',
  },

  // ── Accessible bay in a permit zone: accessible wins the headline ──
  // Both gates stay (T4: one permit per park), so the accessible holder's line waits for the zone's tick: until
  // then the zone's block in the card says the driver may park only with a valid permit for the zone, and Save
  // waits on it (the review's R1-03, which changed this row on purpose: it used to have the holder before the tick).
  {
    name: '3 with a zone: an accessible permit and a resident one, accessible is the headline, and no holder until the zone is ticked',
    result: answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }),
    permits: [ACCESSIBLE, RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['accessible', 'permitZone'], time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '2 with a zone, the zone ticked: the accessible permit is the holder, with the time on its line',
    result: answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }),
    permits: [ACCESSIBLE, RESIDENT_25],
    zoneTicked: true,
    want: state({
      kind: 'condition',
      conditions: ['accessible', 'permitZone'],
      holder: 'accessible',
      holderPermit: ACCESSIBLE,
      time: 'holderLine',
    }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '3 with a zone: only a resident permit, the accessible headline has no holder (the zone block asks)',
    result: answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['accessible', 'permitZone'], time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },

  // ── Paying with each condition ──
  {
    name: '2 with pay: accessible first, paying after it',
    result: answer({ requires_disabled_permit: true, requires_ticket: true, payment_methods: ['meter'] }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'condition', conditions: ['accessible', 'pay'], holder: 'accessible', holderPermit: ACCESSIBLE, time: 'holderLine' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '5 with pay: the zone first, no time without a permit',
    result: answer({ is_permit_zone: true, requires_ticket: true }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['permitZone', 'pay'], time: 'none' }),
    headline: 'result.answer.permitHoldersOnly',
  },
  {
    name: 'all three: accessible, the zone, then paying',
    result: answer({ requires_disabled_permit: true, is_permit_zone: true, requires_ticket: true }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['accessible', 'permitZone', 'pay'], time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },

  // ── Row 6: pay only ──
  {
    name: '6 pay only, with a time: the pill',
    result: answer({ requires_ticket: true, payment_methods: ['meter'] }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['pay'], time: 'pill' }),
    headline: 'result.answer.payToPark',
  },
  {
    name: '6 pay only, no time',
    result: answer({ requires_ticket: true, until: null }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['pay'], time: 'none' }),
    headline: 'result.answer.payToPark',
  },
  {
    name: '6 pay only, the sign excepts the saved permit: "Without a permit" above',
    result: answer({ requires_ticket: true, permit_exception: [exception('resident')] }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['pay'], time: 'pill', withoutPermitKicker: true }),
    headline: 'result.answer.payToPark',
  },

  // ── Row 7: unsure ──
  {
    name: '7 partly obscured, medium confidence, a time: probably',
    result: answer({ sign_status: 'partially_obscured', sign_issues: ['Faded'], confidence: 'medium' }),
    permits: [],
    want: state({ kind: 'unsure', unsure: 'obscured', time: 'probably' }),
    headline: 'result.answer.probably',
  },
  {
    name: '7 contradictory, no time',
    result: answer({ sign_status: 'contradictory', until: null }),
    permits: [],
    want: state({ kind: 'unsure', unsure: 'contradictory', time: 'none' }),
    headline: 'result.answer.probably',
  },
  {
    name: '7 readable, low confidence',
    result: answer({ confidence: 'low' }),
    permits: [],
    want: state({ kind: 'unsure', unsure: 'lowConfidence', time: 'probably' }),
    headline: 'result.answer.probably',
  },
  {
    name: '7 unsure with a printed exception for a saved permit: "Without a permit" above',
    result: answer({ confidence: 'low', permit_exception: [exception('accessible')] }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'unsure', unsure: 'lowConfidence', time: 'probably', withoutPermitKicker: true }),
    headline: 'result.answer.probably',
  },

  // ── Row 8: go ──
  {
    name: '8 readable, high confidence, a time',
    result: answer(),
    permits: [],
    want: state({ kind: 'go', time: 'pill' }),
    headline: 'result.canPark',
  },
  {
    name: '8 medium confidence alone is never unsure',
    result: answer({ confidence: 'medium' }),
    permits: [RESIDENT_25],
    want: state({ kind: 'go', time: 'pill' }),
    headline: 'result.canPark',
  },
  {
    name: '8 no time limit',
    result: answer({ until: null, duration_minutes: null }),
    permits: [],
    want: state({ kind: 'go', time: 'none' }),
    headline: 'result.canPark',
  },
  {
    name: '8 a time that does not parse is no time',
    result: answer({ until: 'soon' }),
    permits: [],
    want: state({ kind: 'go', time: 'none' }),
    headline: 'result.canPark',
  },
  {
    name: '8 an exception for a saved accessible permit: "Without a permit" replaces "Standard answer"',
    result: answer({ permit_exception: [exception('accessible', 'DISABLED PERMIT HOLDERS 4P')] }),
    permits: [ACCESSIBLE],
    want: state({ kind: 'go', time: 'pill', withoutPermitKicker: true }),
    headline: 'result.canPark',
  },
  {
    name: '8 an exception printed for a permit type the driver has not saved: no kicker',
    result: answer({ permit_exception: [exception('business')] }),
    permits: [RESIDENT_25],
    want: state({ kind: 'go', time: 'pill' }),
    headline: 'result.canPark',
  },
  {
    name: '8 an exception for the saved permit type, but the saved permit is for another area: no kicker',
    result: answer({ permit_area: '25', permit_exception: [exception('resident')] }),
    permits: [RESIDENT_12],
    want: state({ kind: 'go', time: 'pill' }),
    headline: 'result.canPark',
  },

  // ── Row 9: a condition with an unsure reason ──
  {
    name: '9 = 2 unsure: the holder line keeps its time, with the reason',
    result: answer({ requires_disabled_permit: true, sign_status: 'partially_obscured' }),
    permits: [ACCESSIBLE],
    want: state({
      kind: 'condition',
      conditions: ['accessible'],
      holder: 'accessible',
      holderPermit: ACCESSIBLE,
      unsure: 'obscured',
      time: 'holderLine',
    }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '9 = 3 unsure: still no time',
    result: answer({ requires_disabled_permit: true, confidence: 'low' }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['accessible'], unsure: 'lowConfidence', time: 'none' }),
    headline: 'result.answer.accessibleOnly',
  },
  {
    name: '9 = 4 unsure',
    result: answer({ is_permit_zone: true, permit_area: '25', sign_status: 'contradictory' }),
    permits: [RESIDENT_25],
    want: state({
      kind: 'condition',
      conditions: ['permitZone'],
      holder: 'permitZone',
      holderPermit: RESIDENT_25,
      unsure: 'contradictory',
      time: 'holderLine',
    }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
  {
    name: '9 = 5 unsure: still no time',
    result: answer({ is_permit_zone: true, sign_status: 'partially_obscured' }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['permitZone'], unsure: 'obscured', time: 'none' }),
    headline: 'result.answer.permitHoldersOnly',
  },
  {
    name: '9 = 6 unsure: the pay-only pill becomes probably',
    result: answer({ requires_ticket: true, confidence: 'low' }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['pay'], unsure: 'lowConfidence', time: 'probably' }),
    headline: 'result.answer.payToPark',
  },
  {
    name: '9 = 6 unsure, no time',
    result: answer({ requires_ticket: true, until: null, sign_status: 'contradictory' }),
    permits: [],
    want: state({ kind: 'condition', conditions: ['pay'], unsure: 'contradictory', time: 'none' }),
    headline: 'result.answer.payToPark',
  },

  // ── Answers from a server older than T3 ──
  {
    name: 'pre-T3, high confidence: go (no sign status is not unsure)',
    result: preT3(),
    permits: [],
    want: state({ kind: 'go', time: 'pill' }),
    headline: 'result.canPark',
  },
  {
    name: 'pre-T3, low confidence: unsure',
    result: preT3({ confidence: 'low' }),
    permits: [],
    want: state({ kind: 'unsure', unsure: 'lowConfidence', time: 'probably' }),
    headline: 'result.answer.probably',
  },
  {
    name: 'pre-T3 permit zone with a saved permit: the gate still finds the holder',
    result: preT3({ is_permit_zone: true, permit_area: '25' }),
    permits: [RESIDENT_25],
    want: state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: RESIDENT_25, time: 'holderLine' }),
    headline: 'result.answer.permitAreaOnly',
    area: '25',
  },
]

describe('answerStateFor: the state table', () => {
  it.each(ROWS.map((r) => [r.name, r] as const))('%s', (_name, row) => {
    const got = answerStateFor(row.result, row.permits, null, row.zoneTicked ?? false)
    expect(got).toEqual(row.want)
    const headline = answerHeadlineFor(got, row.result)
    expect(headline.key).toBe(row.headline)
    expect(headline.vars).toEqual(row.area === undefined ? undefined : { area: row.area })
  })

  it('covers every row of the table, and every kind, condition, reason and time', () => {
    const rows = new Set(ROWS.map((r) => r.name.match(/^(\d)/)?.[1]).filter(Boolean))
    expect([...rows].sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
    const states = ROWS.map((r) => r.want)
    expect(new Set(states.map((s) => s.kind))).toEqual(new Set(['stop', 'go', 'unsure', 'condition']))
    expect(new Set(states.flatMap((s) => s.conditions))).toEqual(new Set(['accessible', 'permitZone', 'pay']))
    expect(new Set(states.map((s) => s.unsure))).toEqual(new Set([null, 'obscured', 'contradictory', 'lowConfidence']))
    expect(new Set(states.map((s) => s.time))).toEqual(new Set(['pill', 'probably', 'holderLine', 'none']))
    expect(new Set(states.map((s) => s.holder))).toEqual(new Set([null, 'accessible', 'permitZone']))
  })
})

describe('the leave-by time in a permit condition (F1)', () => {
  it('never shows to a driver without a usable permit, whatever the answer says', () => {
    for (const flags of [{ requires_disabled_permit: true }, { is_permit_zone: true }, { is_permit_zone: true, permit_area: '25' }]) {
      for (const permits of [[], [RESIDENT_12], [ACCESSIBLE]]) {
        const s = answerStateFor(answer({ ...flags, permit_area: flags.is_permit_zone ? '25' : null }), permits)
        if (s.holder === null) expect(s.time, JSON.stringify({ flags, permits })).toBe('none')
      }
    }
  })

  it('shows to a holder only on the holder line, never in the pill', () => {
    const s = answerStateFor(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_25])
    expect(s.time).toBe('holderLine')
    expect(s.holder).toBe('permitZone')
  })

  // The delta review's D1: until and the reading's own heads-up at the same
  // moment can be the permit window's end (parking-sign.json repeats its
  // 11 pm as "Permit Zone ends, anyone can park freely") or the start of a
  // later restriction, a clearway from the moment the window ends, which the
  // prompt asks for as until and as the heads-up alike. Nothing tells the two
  // apart, so the holder keeps the time: earlier than needed at worst.
  it("stays on a holder's line when until is also the reading's heads-up: it may be a clearway's start", () => {
    const holderLine = (over: Partial<ParkingRules>, permits: SavedPermit[]) => answerStateFor(answer(over), permits).time
    const clearway = {
      rules: 'Permit Zone Area 25 Mon-Fri 8am-4:30pm; Clearway 4:30pm-6:30pm Mon-Fri, Tow Away Area',
      next_transition: { when: UNTIL, change: 'Clearway starts, tow-away area' },
    }
    expect(answerStateFor(answer({ ...clearway, is_permit_zone: true, permit_area: '25' }), [RESIDENT_25])).toEqual(
      state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: RESIDENT_25, time: 'holderLine' }),
    )
    expect(holderLine({ ...clearway, requires_disabled_permit: true }, [ACCESSIBLE])).toBe('holderLine')
    // The same moment written with another offset, and the window's own end: the time stays too.
    const utc = { when: new Date(Date.parse(UNTIL)).toISOString(), change: 'Clearway starts' }
    expect(holderLine({ is_permit_zone: true, permit_area: '25', next_transition: utc }, [RESIDENT_25])).toBe('holderLine')
    const zoneEnds = { when: UNTIL, change: 'Permit Zone ends, anyone can park freely' }
    expect(holderLine({ is_permit_zone: true, permit_area: '25', next_transition: zoneEnds }, [RESIDENT_25])).toBe('holderLine')
    // Without a holder there is still no time, heads-up or not.
    expect(holderLine({ ...clearway, is_permit_zone: true, permit_area: '25' }, [])).toBe('none')
  })
})

// The UI review's must-2: after No to the permit's question ("Is this permit
// for this car?", "The permit holder is in the car with me..."), the card
// kept "With your permit: You can park here" in large type, and the red
// answer to No sat under the question, below the fold in Greek.
describe("the driver's answer to the permit's question", () => {
  const zone = answer({ is_permit_zone: true, permit_area: '25' })
  const bay = answer({ requires_disabled_permit: true })

  it('No takes the holder away: the card says not to park without a permit, with no time', () => {
    expect(answerStateFor(zone, [RESIDENT_25], 'no')).toEqual(state({ kind: 'condition', conditions: ['permitZone'], time: 'none' }))
    expect(answerStateFor(bay, [ACCESSIBLE], 'no')).toEqual(state({ kind: 'condition', conditions: ['accessible'], time: 'none' }))
    expect(permitConditionWithoutHolder(answerStateFor(zone, [RESIDENT_25], 'no'))).toBe(true)
  })

  it('Yes, or no answer yet, keeps the holder and the time on their line', () => {
    for (const check of [null, 'yes'] as const) {
      expect(answerStateFor(zone, [RESIDENT_25], check)).toEqual(
        state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: RESIDENT_25, time: 'holderLine' }),
      )
      expect(answerStateFor(bay, [ACCESSIBLE], check).holder).toBe('accessible')
    }
  })

  it('changes nothing outside a permit condition', () => {
    const excepted = answer({ permit_exception: [exception('resident')] })
    expect(answerStateFor(excepted, [RESIDENT_25], 'no')).toEqual(answerStateFor(excepted, [RESIDENT_25]))
    expect(answerStateFor(answer({ requires_ticket: true }), [], 'no').time).toBe('pill')
  })
})

// The owner's rule after the fourth review (R4-UI-2): the zone's tick box is the driver's own statement that they
// hold a valid permit for the zone. Where the app can't check the area, it makes them a holder, as a matched area
// does; where every saved zone permit is for another area, it doesn't. answerStateFor's fourth argument is the tick
// where it shows (ParkingResult's zoneTicked: above the permit's question, or under its No for another permit).
describe("the zone's tick box (the owner's rule)", () => {
  const zone = (over: Partial<ParkingRules> = {}) => answer({ is_permit_zone: true, permit_area: '25', ...over })
  const holder = (permit: SavedPermit | null) =>
    state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', holderPermit: permit, time: 'holderLine' })
  const noHolder = state({ kind: 'condition', conditions: ['permitZone'], time: 'none' })

  it('a saved permit with no area: the tick makes a holder with the time, naming the permit; no tick, none', () => {
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA])).toEqual(noHolder)
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA], null, true)).toEqual(holder(RESIDENT_NO_AREA))
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA], 'yes', true)).toEqual(holder(RESIDENT_NO_AREA))
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA], 'yes')).toEqual(noHolder)
  })

  it("a sign whose area wasn't read: the saved permit can't be compared, so the tick makes a holder", () => {
    const unread = zone({ permit_area: null })
    expect(answerStateFor(unread, [RESIDENT_25])).toEqual(noHolder)
    expect(answerStateFor(unread, [RESIDENT_25], null, true)).toEqual(holder(RESIDENT_25))
  })

  it('no zone permit saved, or only an accessible one: the tick makes a holder whose line names no permit', () => {
    expect(answerStateFor(zone(), [], null, true)).toEqual(holder(null))
    expect(answerStateFor(zone(), [ACCESSIBLE], null, true)).toEqual(holder(null))
    expect(answerStateFor(zone({ permit_area: null }), [], null, true)).toEqual(holder(null))
  })

  it('every saved zone permit for another area: the tick makes no holder', () => {
    expect(answerStateFor(zone(), [RESIDENT_12], null, true)).toEqual(noHolder)
    expect(answerStateFor(zone(), [RESIDENT_12, { ...RESIDENT_12, id: 'p-bus-9', type: 'business', area: 'Zone 9' }], null, true)).toEqual(noHolder)
    // One for another area and one with no area: the gate asks about the second, which the tick makes a holder.
    expect(answerStateFor(zone(), [RESIDENT_12, RESIDENT_NO_AREA], null, true)).toEqual(holder(RESIDENT_NO_AREA))
  })

  it("No takes the saved permit away; the tick under it, for another permit, makes a holder naming none", () => {
    // ParkingResult hides the tick above the question after No, so it passes the tick under the answer.
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA], 'no', false)).toEqual(noHolder)
    expect(answerStateFor(zone(), [RESIDENT_NO_AREA], 'no', true)).toEqual(holder(null))
    expect(answerStateFor(zone(), [RESIDENT_25], 'no', false)).toEqual(noHolder)
    expect(answerStateFor(zone(), [RESIDENT_25], 'no', true)).toEqual(holder(null))
  })

  it('a matched area needs no tick, and a permit zone without a time keeps no time', () => {
    expect(answerStateFor(zone(), [RESIDENT_25], null, false)).toEqual(holder(RESIDENT_25))
    expect(answerStateFor(zone({ until: null, duration_minutes: null }), [], null, true)).toEqual(
      state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone', time: 'none' }),
    )
  })

  it("the accessible permit's Yes at a zone that excepts it makes no holder: the exception's terms are the sign's words", () => {
    const excepted = zone({ permit_exception: [exception('accessible', 'DISABLED PERMIT HOLDERS 2P')] })
    expect(answerStateFor(excepted, [ACCESSIBLE], 'yes')).toEqual(noHolder)
  })

  it('makes no zone holder outside a permit zone headline, and changes nothing with no permit headline', () => {
    // At an accessible bay inside a zone the tick only lets an accessible holder's line show (next describe):
    // with no saved accessible permit there is still no holder.
    const bayInZone = answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' })
    expect(answerStateFor(bayInZone, [RESIDENT_NO_AREA], null, true)).toEqual(answerStateFor(bayInZone, [RESIDENT_NO_AREA]))
    for (const result of [answer(), answer({ requires_ticket: true }), answer({ can_park_now: false, until: null })]) {
      expect(answerStateFor(result, [], null, true)).toEqual(answerStateFor(result, []))
    }
  })
})

// The review's R1-03: at an accessible bay inside a permit zone, the holder line ("With your permit: Accessible
// parking permit, You can park here, Until ...") showed while the zone's block in the same card still said "You can
// park here only if you hold a valid permit for Permit Area 25" and Save waited on the zone. The accessible holder
// now counts only with the zone's tick (ParkingResult's zoneTicked: at an accessible bay the zone's box always shows).
describe("an accessible bay inside a permit zone: the holder line waits for the zone's tick", () => {
  const bayInZone = (over: Partial<ParkingRules> = {}) =>
    answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25', ...over })
  const holder = state({
    kind: 'condition',
    conditions: ['accessible', 'permitZone'],
    holder: 'accessible',
    holderPermit: ACCESSIBLE,
    time: 'holderLine',
  })
  const redLine = state({ kind: 'condition', conditions: ['accessible', 'permitZone'], time: 'none' })

  it('a saved accessible permit: the red line until the tick, then the holder with the time; Yes alone is not enough', () => {
    for (const check of [null, 'yes'] as const) {
      expect(answerStateFor(bayInZone(), [ACCESSIBLE], check, false)).toEqual(redLine)
      expect(answerStateFor(bayInZone(), [ACCESSIBLE], check, true)).toEqual(holder)
    }
    expect(permitConditionWithoutHolder(answerStateFor(bayInZone(), [ACCESSIBLE], 'yes', false))).toBe(true)
    expect(savedAnswerFor(answerStateFor(bayInZone(), [ACCESSIBLE], 'yes', false))).toBe('dont_park')
    expect(savedAnswerFor(answerStateFor(bayInZone(), [ACCESSIBLE], 'yes', true))).toBe('can_park')
  })

  it('No still takes the holder away, tick or not; and the tick never makes a zone holder there', () => {
    expect(answerStateFor(bayInZone(), [ACCESSIBLE], 'no', true)).toEqual(redLine)
    // A matched resident permit doesn't make a holder either: one permit per park, the accessible one's.
    expect(answerStateFor(bayInZone(), [RESIDENT_25], null, true)).toEqual(redLine)
    expect(answerStateFor(bayInZone(), [], null, true)).toEqual(redLine)
  })

  it('a time-less bay keeps no time either way, and an unsure reading keeps its reason', () => {
    const allTimes = bayInZone({ until: null, duration_minutes: null })
    expect(answerStateFor(allTimes, [ACCESSIBLE], null, true)).toEqual({ ...holder, time: 'none' })
    expect(answerStateFor(allTimes, [ACCESSIBLE], null, false)).toEqual(redLine)
    expect(answerStateFor(bayInZone({ sign_status: 'partially_obscured' }), [ACCESSIBLE], null, false)).toEqual({
      ...redLine,
      unsure: 'obscured',
    })
  })

  it('an accessible bay with no zone is unchanged: the saved permit is the holder with no tick', () => {
    const bay = answer({ requires_disabled_permit: true })
    expect(answerStateFor(bay, [ACCESSIBLE], null, false)).toEqual(
      state({ kind: 'condition', conditions: ['accessible'], holder: 'accessible', holderPermit: ACCESSIBLE, time: 'holderLine' }),
    )
  })
})

describe('permitConditionWithoutHolder: the card says not to park without a permit', () => {
  it('a permit condition with no holder, and nothing else', () => {
    expect(permitConditionWithoutHolder(state({ kind: 'condition', conditions: ['accessible'] }))).toBe(true)
    expect(permitConditionWithoutHolder(state({ kind: 'condition', conditions: ['permitZone', 'pay'] }))).toBe(true)
    expect(permitConditionWithoutHolder(state({ kind: 'condition', conditions: ['permitZone'], holder: 'permitZone' }))).toBe(false)
    expect(permitConditionWithoutHolder(state({ kind: 'condition', conditions: ['pay'] }))).toBe(false)
    expect(permitConditionWithoutHolder(state({ kind: 'go' }))).toBe(false)
    expect(permitConditionWithoutHolder(state({ kind: 'stop', time: 'none' }))).toBe(false)
  })
})

describe('a re-check (refresh) answer', () => {
  const record: ParkingSession = {
    id: 'rec-1',
    arrived_at: '2026-12-06T09:00:00.000Z',
    location: null,
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [{ scope: 'Whole sign', items: ['2P'] }],
    expires_at: null,
    confidence: 'low',
  }

  it('is unsure only through the sign status the record kept: its confidence is set to high', () => {
    // The model said low, but a re-check's confidence is always high.
    const fromLow = applyRefreshOverride(answer({ confidence: 'low', is_refresh: true }), { ...record, sign_status: 'readable', sign_issues: [] })
    expect(answerStateFor(fromLow, []).kind).toBe('go')
    // A record whose sign was partly obscured stays unsure on a re-check.
    const obscured = applyRefreshOverride(answer({ is_refresh: true }), { ...record, sign_status: 'partially_obscured', sign_issues: ['Faded'] })
    expect(answerStateFor(obscured, [])).toMatchObject({ kind: 'unsure', unsure: 'obscured', time: 'probably' })
    // A record saved before T3 has no status: a re-check of it is sure.
    const old = applyRefreshOverride(answer({ is_refresh: true }), record)
    expect(answerStateFor(old, []).kind).toBe('go')
  })

  it("keeps the gates' conditions the re-check works out", () => {
    const zone = applyRefreshOverride(answer({ is_permit_zone: true, is_refresh: true }), { ...record, sign_status: 'readable', sign_issues: [] })
    expect(answerStateFor(zone, [])).toMatchObject({ kind: 'condition', conditions: ['permitZone'], time: 'none' })
  })
})

describe('what decides the state, and what does not', () => {
  it('duration, payment methods, notes, the transition and the picked side change nothing', () => {
    const base = answer({ is_permit_zone: true, permit_area: '25' })
    const busy = answer({
      is_permit_zone: true,
      permit_area: '25',
      duration_minutes: 5,
      payment_methods: ['easypark'],
      next_transition: { when: UNTIL, change: 'Permit zone ends' },
      chosen_label: 'Left side',
      alternate_variants: [],
    })
    expect(answerStateFor(busy, [RESIDENT_25])).toEqual(answerStateFor(base, [RESIDENT_25]))
  })

  it('a condition shows exactly when its gate does (the gates read the same flags)', () => {
    for (const can_park_now of [true, false]) {
      for (const requires_disabled_permit of [true, false]) {
        for (const is_permit_zone of [true, false]) {
          for (const requires_ticket of [true, false]) {
            const result = answer({ can_park_now, requires_disabled_permit, is_permit_zone, requires_ticket })
            const conditions = answerConditionsOf(result)
            expect(conditions.includes('accessible')).toBe(accessibleGateShows(result))
            expect(conditions.includes('permitZone')).toBe(permitZoneGateShows(result))
            // ParkingResult's pay gate: !!requires_ticket && can_park_now.
            expect(conditions.includes('pay')).toBe(requires_ticket && can_park_now)
          }
        }
      }
    }
  })

  it('unsureReasonOf: obscured and contradictory first, then low confidence; medium and high are sure', () => {
    expect(unsureReasonOf({ sign_status: 'partially_obscured', confidence: 'high' })).toBe('obscured')
    expect(unsureReasonOf({ sign_status: 'contradictory', confidence: 'low' })).toBe('contradictory')
    expect(unsureReasonOf({ sign_status: 'readable', confidence: 'low' })).toBe('lowConfidence')
    expect(unsureReasonOf({ sign_status: 'readable', confidence: 'medium' })).toBeNull()
    expect(unsureReasonOf({ confidence: 'high' })).toBeNull()
  })

  it('the check line asks about the end time only when the card shows one', () => {
    expect(unsureCheckKey({ time: 'probably' })).toBe('result.answer.checkEndTime')
    expect(unsureCheckKey({ time: 'holderLine' })).toBe('result.answer.checkEndTime')
    expect(unsureCheckKey({ time: 'none' })).toBe('result.answer.checkSign')
  })
})
