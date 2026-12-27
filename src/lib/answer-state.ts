// The answer card's state (design audit F1, F2 and F6, December 2026): what
// the result screen's headline says, which conditions it names, whether the
// reading is unsure, and where a leave-by time may show. Pure: no storage,
// no network, no clock. ParkingResult renders the card from it, and
// redesign A can reuse it.
//
// The sign reader's can_park_now says whether a car can park here now, and
// the prompt sets it true for an accessible bay or a permit zone in force:
// a permit holder can park there. A headline that only read can_park_now
// told everyone "You can park here", sometimes with an "Until" time that
// was really when the permit zone ends, while the condition sat a screen
// further down (F1). So the card has four states:
// - stop: can_park_now is false. "Don't park here".
// - condition: parking is allowed now only with an accessible parking
//   permit, only with a permit for the zone, or only if you pay. The
//   headline names the condition ("Permit Area 25 holders only") and the
//   card holds its question or tick box. Accessible comes first, then the
//   permit zone, then paying: the first is the headline's.
// - unsure: parking is allowed, but part of the sign is hard to read, two
//   parts disagree, or the reading is low confidence (F6). Never for medium
//   confidence alone: that is the model's usual hedge on a readable sign. A
//   re-check is unsure only through the sign status the record kept
//   (applyRefreshOverride sets its confidence to high).
// - go: parking is allowed, the reading is sure, and nothing else applies.
//
// The leave-by time, in a permit condition, shows to nobody without a
// usable saved permit, and to a holder only on the "With your permit" line.
// No field of the answer tells a time limit from the end of the permit
// window: a real reading of a weekend permit zone gave its 11 pm end as
// until (e2e/recordings/sign-translate/parking-sign.json). Shown to a
// driver without a permit, that reads as permission until 11 pm. A holder's
// time is at worst earlier than they need, and it is the time the saved
// record and its reminders use. Paying and go keep the time pill.
//
// A holder is a driver the card can say "With your permit: You can park
// here" to (the reviews of December 2026): their saved permit is the one
// the headline's gate asks about, a zone permit's area is the sign's (the
// code compared the two labels; an area it couldn't compare, because the
// sign or the saved permit names none, is no match), and they haven't
// answered No to the permit's question. Anyone else gets "Don't park here
// without a permit." The gate itself still asks its question and ticks
// nothing, and Save waits on the same answers.
//
// Nothing here changes what is saved or signed: the gates, gate_acks,
// permit_context, expires_at (until) and the reminders stay as they were.
import type { ParkingRules, SavedPermit } from '../types'
import { permitAnswerFor, printedExceptions, type PermitAnswer, type PermitCheck } from './permit-answer'
import { signStatusOf } from './sign-result'

export type AnswerKind = 'stop' | 'go' | 'unsure' | 'condition'

/** What parking now depends on. The answer card names the first in its headline. */
export type AnswerCondition = 'accessible' | 'permitZone' | 'pay'

/** Why a reading that allows parking is unsure. */
export type UnsureReason = 'obscured' | 'contradictory' | 'lowConfidence'

/**
 * Where the card may show the leave-by time (`until`):
 * - pill: the time pill and its countdown under the headline;
 * - probably: the same pill, as "Probably until ..." with a dashed line;
 * - holderLine: only on the "With your permit" line, with its countdown;
 * - none: no time and no countdown anywhere in the card.
 */
export type AnswerTime = 'pill' | 'probably' | 'holderLine' | 'none'

export interface AnswerState {
  kind: AnswerKind
  /** accessible, permitZone, pay, in that order. [] unless kind is 'condition'. */
  conditions: AnswerCondition[]
  /** Set for 'unsure', and as a note on 'condition'. Null for 'go' and 'stop'. */
  unsure: UnsureReason | null
  /**
   * The headline's permit condition has a holder: a usable saved permit
   * whose question the gate asks (permitAnswerFor), for a zone one whose
   * area matches the sign's, and no "No" to that question. Null otherwise,
   * and for any headline that isn't a permit condition.
   */
  holder: 'accessible' | 'permitZone' | null
  time: AnswerTime
  /**
   * "Without a permit" above the headline, which replaces "Standard
   * answer": the sign prints an exception for one of the driver's saved
   * permit types, and the headline is the answer for everyone else. Never
   * over a permit condition, whose headline already says who may park.
   */
  withoutPermitKicker: boolean
}

/** The answer card's headline: a locale key and its variables. */
export interface AnswerHeadline {
  key:
    | 'result.cantPark'
    | 'result.canPark'
    | 'result.answer.probably'
    | 'result.answer.accessibleOnly'
    | 'result.answer.permitAreaOnly'
    | 'result.answer.permitHoldersOnly'
    | 'result.answer.payToPark'
  vars?: { area: string }
}

/**
 * What parking now depends on, in headline order. The same flags the result
 * screen's gates read, with the same truthiness (ParkingResult's mustPay,
 * mustHavePermit and isPermitZone), so a condition shows exactly when its
 * gate does. [] when parking isn't allowed now: no gate is asked then.
 */
export function answerConditionsOf(
  result: Pick<ParkingRules, 'can_park_now' | 'requires_disabled_permit' | 'is_permit_zone' | 'requires_ticket'>,
): AnswerCondition[] {
  if (!result.can_park_now) return []
  const out: AnswerCondition[] = []
  if (result.requires_disabled_permit) out.push('accessible')
  if (result.is_permit_zone) out.push('permitZone')
  if (result.requires_ticket) out.push('pay')
  return out
}

/**
 * Why a reading is unsure: part of the sign is hard to read, parts of it
 * disagree, or else the model's confidence is low. Null for a sure reading,
 * medium confidence included. A pre-T3 answer has no sign status, so only
 * its confidence counts.
 */
export function unsureReasonOf(result: Pick<ParkingRules, 'sign_status' | 'confidence'>): UnsureReason | null {
  const status = signStatusOf(result)
  if (status === 'partially_obscured') return 'obscured'
  if (status === 'contradictory') return 'contradictory'
  return result.confidence === 'low' ? 'lowConfidence' : null
}

/** A leave-by time the card can show: an ISO time that parses. */
function hasLeaveByTime(until: unknown): boolean {
  return typeof until === 'string' && Number.isFinite(Date.parse(until))
}

/**
 * Who the headline's permit condition has as a holder: the saved permit
 * the condition's gate asks about, a zone permit only when its area
 * matches the sign's, and nobody once the driver has answered No to that
 * permit's question (it isn't for this car, or the holder isn't here).
 * Without these two checks, a resident permit saved with no area was told
 * "You can park here" at a Permit Area 25 zone, and after No the card kept
 * saying it, with the red answer to No below the fold.
 */
function holderFor(
  condition: 'accessible' | 'permitZone',
  answer: PermitAnswer | null,
  check: PermitCheck,
): AnswerState['holder'] {
  if (!answer || check === 'no') return null
  if (condition === 'accessible') return answer.gate === 'accessible' ? 'accessible' : null
  return answer.gate === 'permit_zone' && answer.areaMatch === 'match' ? 'permitZone' : null
}

/**
 * The reading's leave-by time is its own heads-up: `until` and
 * `next_transition.when` are the same moment. The prompt never puts a
 * transition at `until` (it would only repeat the answer), but an older
 * reading did exactly that with a permit zone's end: until and the heads-up
 * "Permit Zone ends, anyone can park" both at 11 pm (parking-sign.json).
 * Under a permit condition that time is the end of the window, which is
 * no leave-by time for a holder, so their line shows none. The heads-up
 * below the card still gives the time, when it is within three hours.
 */
function untilIsItsOwnHeadsUp(result: Pick<ParkingRules, 'until' | 'next_transition'>): boolean {
  const until = typeof result.until === 'string' ? Date.parse(result.until) : NaN
  const when = typeof result.next_transition?.when === 'string' ? Date.parse(result.next_transition.when) : NaN
  return Number.isFinite(until) && until === when
}

/**
 * The answer card's state for an answer, the driver's usable saved permits
 * (in saved order) and their answer so far to the permit's question (null
 * until they answer). Every row of the state table in the audit plan:
 *
 * | When                                           | kind      | time                  |
 * |------------------------------------------------|-----------|-----------------------|
 * | can_park_now false                             | stop      | none                  |
 * | accessible bay, a holder                       | condition | holderLine with until |
 * | accessible bay, no holder                      | condition | none                  |
 * | permit zone (no accessible), a holder          | condition | holderLine with until |
 * | permit zone, no holder (no permit, wrong or    | condition | none                  |
 * |   unchecked area, or No to its question)       |           |                       |
 * | pay only                                       | condition | pill (probably)       |
 * | nothing else, unsure                           | unsure    | probably with until   |
 * | nothing else, sure                             | go        | pill with until       |
 *
 * A holder's line shows no time when the answer's until is its own
 * heads-up (untilIsItsOwnHeadsUp). A condition can carry an unsure reason
 * too: the card adds the reason and a line to check the sign, and a
 * pay-only pill becomes "Probably until".
 */
export function answerStateFor(
  result: ParkingRules,
  permits: readonly SavedPermit[],
  check: PermitCheck = null,
): AnswerState {
  const exceptions = printedExceptions(result, permits).length > 0
  if (!result.can_park_now) {
    return { kind: 'stop', conditions: [], unsure: null, holder: null, time: 'none', withoutPermitKicker: exceptions }
  }
  const unsure = unsureReasonOf(result)
  const timed = hasLeaveByTime(result.until)
  const conditions = answerConditionsOf(result)
  const headline = conditions[0]
  if (headline === 'accessible' || headline === 'permitZone') {
    const holder = holderFor(headline, permitAnswerFor(result, permits), check)
    return {
      kind: 'condition',
      conditions,
      unsure,
      holder,
      time: holder !== null && timed && !untilIsItsOwnHeadsUp(result) ? 'holderLine' : 'none',
      withoutPermitKicker: false,
    }
  }
  if (headline === 'pay') {
    return {
      kind: 'condition',
      conditions,
      unsure,
      holder: null,
      time: timed ? (unsure ? 'probably' : 'pill') : 'none',
      withoutPermitKicker: exceptions,
    }
  }
  if (unsure) {
    return { kind: 'unsure', conditions: [], unsure, holder: null, time: timed ? 'probably' : 'none', withoutPermitKicker: exceptions }
  }
  return { kind: 'go', conditions: [], unsure: null, holder: null, time: timed ? 'pill' : 'none', withoutPermitKicker: exceptions }
}

/**
 * The headline for a state: "Don't park here", "You can park here", "You
 * can probably park here", or the condition ("Accessible permit holders
 * only", "Permit Area 25 holders only", "Permit holders only", "You can
 * park if you pay"). The area is the sign's, as the permit zone's own
 * lines show it.
 */
export function answerHeadlineFor(state: AnswerState, result: Pick<ParkingRules, 'permit_area'>): AnswerHeadline {
  switch (state.kind) {
    case 'stop':
      return { key: 'result.cantPark' }
    case 'go':
      return { key: 'result.canPark' }
    case 'unsure':
      return { key: 'result.answer.probably' }
    case 'condition':
      switch (state.conditions[0]) {
        case 'accessible':
          return { key: 'result.answer.accessibleOnly' }
        case 'permitZone':
          return result.permit_area
            ? { key: 'result.answer.permitAreaOnly', vars: { area: result.permit_area } }
            : { key: 'result.answer.permitHoldersOnly' }
        default:
          return { key: 'result.answer.payToPark' }
      }
  }
}

/**
 * The headline is a permit condition with no holder: the card says "Don't
 * park here without a permit." Then nothing below it may suggest the
 * driver's saved permit gets them more time ("Your permit may allow more
 * time"): it can't meet the condition in force (a resident permit at an
 * accessible bay, an accessible permit at a permit zone, a zone permit
 * whose area isn't the sign's or couldn't be compared), or they have just
 * said it can't be used here.
 */
export function permitConditionWithoutHolder(state: Pick<AnswerState, 'conditions' | 'holder'>): boolean {
  const first = state.conditions[0]
  return (first === 'accessible' || first === 'permitZone') && state.holder === null
}

/** The line that says why an unsure answer is unsure. */
export const UNSURE_REASON_KEYS: Readonly<Record<UnsureReason, string>> = {
  obscured: 'unclearSign.obscuredTitle',
  contradictory: 'unclearSign.contradictoryTitle',
  lowConfidence: 'result.answer.reasonLowConfidence',
}

/** Under the reason: check the end time when the card shows one, else the sign. */
export function unsureCheckKey(state: Pick<AnswerState, 'time'>): 'result.answer.checkEndTime' | 'result.answer.checkSign' {
  return state.time === 'none' ? 'result.answer.checkSign' : 'result.answer.checkEndTime'
}
