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
// A holder keeps that time even when it is the same moment as the
// reading's own heads-up (next_transition.when). That moment can be the
// window's end (the reading above repeats its 11 pm as "Permit Zone ends,
// anyone can park freely") or the start of a later restriction, a tow-away
// clearway from the moment the window ends, which the prompt asks for as
// until and as the heads-up alike. Nothing in the answer tells the two
// apart, and dropping the time hid a real leave-by time: a holder read
// "You can park here" with no time, and with the heads-up more than three
// hours away, no time anywhere on the screen (delta review of December
// 2026, D1).
//
// A holder is a driver the card can say "With your permit: You can park
// here" to (the reviews of December 2026, and the owner's rule after the
// fourth review): at an accessible bay, the saved accessible permit the
// gate asks about. At a permit zone, either a saved zone permit whose area
// the code matched to the sign's, or the driver's own word: the zone's tick
// box ("Yes, I hold a valid permit for Permit Area 25") is their statement
// that they hold a valid permit for this zone, and where the app can't
// check the area itself (the saved permit names none, the sign's area
// wasn't read, or no zone permit is saved at all) that tick makes them a
// holder, exactly as a matched area does. Where every saved zone permit is
// for another area, the tick doesn't: the app can see the permit it knows
// isn't for this zone. No to the permit's question takes its permit away
// (it isn't for this car, or the holder isn't here). Under that No the
// zone's tick box shows again for another valid permit, and a tick there is
// the same statement about a permit the app hasn't saved, so the line names
// no permit. Anyone else gets "Don't park here without a permit." The gate
// itself still asks its question and ticks nothing, and Save waits on the
// same answers. Before the owner's rule, a resident permit saved with no
// area was never a holder, so ticking the zone's box left that driver on
// the red line with no time anywhere, the reminder screen aside (the fourth
// review, R4-UI-2).
//
// The accessible permit's Yes at a zone whose sign excepts accessible
// permit holders meets the zone's condition (ParkingResult then needs no
// zone tick for Save), but it doesn't make a holder here: the answer's
// until is the zone permit holders' time, and what the exception allows an
// accessible permit holder ("DISABLED PERMIT HOLDERS 2P", say) is only in
// the sign's own words, which the "With your permit" card below quotes.
//
// An accessible bay inside a permit zone keeps both gates (T4: one permit
// per park), and its holder line waits for the zone's tick. Before the
// tick the card said "With your permit: You can park here" and the time on
// the accessible permit alone, while the zone's block in the same card
// still said the driver may park only with a valid permit for the zone and
// Save waited on it (the review's R1-03). The tick never makes a zone
// holder there: the holder is the accessible permit's, as the headline is.
//
// The gates, gate_acks and permit_context stay as they were. The record
// keeps one thing more, unsigned: the answer the card gave when the driver
// saved (savedAnswerFor, the record's saved_answer), which the PDFs and the
// reminder screen read. That answer also decides the record's expiry: the
// reading's until is saved, and signed in link 0, only for 'can_park', so a
// record saved after "Don't park here" or the red line keeps no time the
// card didn't show (savedExpiry in saved-answer.ts), and its reminders are
// check-ins.
import type { ParkingRules, SavedAnswer, SavedPermit } from '../types'
import {
  matchPermitArea,
  permitAnswerFor,
  printedExceptions,
  type PermitAnswer,
  type PermitCheck,
} from './permit-answer'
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
   * whose question the gate asks (permitAnswerFor) and no "No" to it, at a
   * zone one whose area matches the sign's or one the driver ticked the
   * zone's box for, and at an accessible bay inside a zone only once the
   * zone's box is ticked; or, at a zone, the driver's tick for a permit the
   * app hasn't saved (see the top of this file). Null otherwise, and for
   * any headline that isn't a permit condition.
   */
  holder: 'accessible' | 'permitZone' | null
  /**
   * The saved permit the holder's line names ("Resident parking permit ·
   * Area 25"): the one the gate asks about, when the holder came through
   * it. Null for a holder whose tick is for a permit the app hasn't saved
   * (none saved, or the tick under No to the saved one's question), and
   * whenever holder is null.
   */
  holderPermit: SavedPermit | null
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

const NO_HOLDER: Pick<AnswerState, 'holder' | 'holderPermit'> = { holder: null, holderPermit: null }

/**
 * Every saved resident or business permit is for another area than the
 * sign's, as the code compared the two labels (at least one is saved, and
 * none matches or names no area). The app can then see the zone permit it
 * knows isn't for this zone, so the zone's tick box makes no holder.
 */
function zonePermitsAllOtherArea(result: Pick<ParkingRules, 'permit_area'>, permits: readonly SavedPermit[]): boolean {
  const zone = permits.filter((p) => p.type !== 'accessible')
  return zone.length > 0 && zone.every((p) => matchPermitArea(p.area, result.permit_area) === 'mismatch')
}

/**
 * Who the headline's permit condition has as a holder, and the saved
 * permit their line names (see the top of this file):
 * - an accessible bay: the saved accessible permit its gate asks about,
 *   unless the driver answered No to its question;
 * - a permit zone: the saved zone permit its gate asks about, unless the
 *   driver answered No to its question, when its area matches the sign's
 *   or the driver ticked the zone's box (an area the code couldn't compare);
 *   else the zone's tick box alone, for a permit the app hasn't saved,
 *   unless every saved zone permit is for another area.
 * Without the area check, a resident permit saved with no area was told
 * "You can park here" at a Permit Area 25 zone before its driver said
 * anything about the zone; without the No, the card kept saying it after
 * No, with the red answer to No below the fold. At an accessible bay inside
 * a permit zone, answerStateFor keeps the accessible holder back until the
 * zone's box is ticked.
 */
function holderFor(
  condition: 'accessible' | 'permitZone',
  answer: PermitAnswer | null,
  check: PermitCheck,
  zone: { ticked: boolean; allOtherArea: boolean },
): Pick<AnswerState, 'holder' | 'holderPermit'> {
  if (condition === 'accessible') {
    return answer?.gate === 'accessible' && check !== 'no' ? { holder: 'accessible', holderPermit: answer.permit } : NO_HOLDER
  }
  if (answer?.gate === 'permit_zone' && check !== 'no' && (answer.areaMatch === 'match' || zone.ticked)) {
    return { holder: 'permitZone', holderPermit: answer.permit }
  }
  return zone.ticked && !zone.allOtherArea ? { holder: 'permitZone', holderPermit: null } : NO_HOLDER
}

/**
 * The answer card's state for an answer, the driver's usable saved permits
 * (in saved order), their answer so far to the permit's question (null
 * until they answer) and whether the zone's own tick box is ticked where it
 * shows (ParkingResult's: above the saved permit's question, or under its
 * No for another valid permit; false when it doesn't show). Every row of the
 * state table in the audit plan, with the owner's rule for the zone's tick:
 *
 * | When                                           | kind      | time                  |
 * |------------------------------------------------|-----------|-----------------------|
 * | can_park_now false                             | stop      | none                  |
 * | accessible bay, a holder (inside a permit      | condition | holderLine with until |
 * |   zone, only once the zone's box is ticked)    |           |                       |
 * | accessible bay, no holder (inside a permit     | condition | none                  |
 * |   zone, the accessible permit's holder too,    |           |                       |
 * |   until the zone's box is ticked)              |           |                       |
 * | permit zone (no accessible), a holder: a       | condition | holderLine with until |
 * |   matched area, or the zone's tick where the   |           |                       |
 * |   app can't check the area                     |           |                       |
 * | permit zone, no holder (no tick and no match,  | condition | none                  |
 * |   every saved permit for another area, or No   |           |                       |
 * |   to its question with no tick under it)       |           |                       |
 * | pay only                                       | condition | pill (probably)       |
 * | nothing else, unsure                           | unsure    | probably with until   |
 * | nothing else, sure                             | go        | pill with until       |
 *
 * A holder's line keeps the time when it is also the reading's heads-up
 * (see the top of this file). A condition can carry an unsure reason too:
 * the card adds the reason and a line to check the sign, and a pay-only
 * pill becomes "Probably until".
 */
export function answerStateFor(
  result: ParkingRules,
  permits: readonly SavedPermit[],
  check: PermitCheck = null,
  zoneTicked = false,
): AnswerState {
  const exceptions = printedExceptions(result, permits).length > 0
  if (!result.can_park_now) {
    return { kind: 'stop', conditions: [], unsure: null, ...NO_HOLDER, time: 'none', withoutPermitKicker: exceptions }
  }
  const unsure = unsureReasonOf(result)
  const timed = hasLeaveByTime(result.until)
  const conditions = answerConditionsOf(result)
  const headline = conditions[0]
  if (headline === 'accessible' || headline === 'permitZone') {
    const found = holderFor(headline, permitAnswerFor(result, permits), check, {
      ticked: zoneTicked,
      allOtherArea: zonePermitsAllOtherArea(result, permits),
    })
    // An accessible bay inside a permit zone keeps both gates (T4: one
    // permit per park), so its accessible holder's line waits for the zone's
    // tick: until then the zone's block in the same card still says the
    // driver may park only with a valid permit for the zone, and Save waits.
    const holder = headline === 'accessible' && conditions.includes('permitZone') && !zoneTicked ? NO_HOLDER : found
    return {
      kind: 'condition',
      conditions,
      unsure,
      ...holder,
      time: holder.holder !== null && timed ? 'holderLine' : 'none',
      withoutPermitKicker: false,
    }
  }
  if (headline === 'pay') {
    return {
      kind: 'condition',
      conditions,
      unsure,
      ...NO_HOLDER,
      time: timed ? (unsure ? 'probably' : 'pill') : 'none',
      withoutPermitKicker: exceptions,
    }
  }
  if (unsure) {
    return { kind: 'unsure', conditions: [], unsure, ...NO_HOLDER, time: timed ? 'probably' : 'none', withoutPermitKicker: exceptions }
  }
  return { kind: 'go', conditions: [], unsure: null, ...NO_HOLDER, time: timed ? 'pill' : 'none', withoutPermitKicker: exceptions }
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
 * whose area isn't the sign's, or one whose area couldn't be compared and
 * whose driver hasn't ticked the zone's box), it meets only one of two (an
 * accessible permit at an accessible bay inside a permit zone, until the
 * zone's box is ticked), or they have just said it can't be used here.
 */
export function permitConditionWithoutHolder(state: Pick<AnswerState, 'conditions' | 'holder'>): boolean {
  const first = state.conditions[0]
  return (first === 'accessible' || first === 'permitZone') && state.holder === null
}

/**
 * The answer the card gives this driver, for the record they save
 * (`saved_answer`, src/lib/saved-answer.ts): 'dont_park' for "Don't park
 * here" and for a permit condition with no holder ("Don't park here without
 * a permit."), 'can_park' for every other card: go, unsure ("You can
 * probably park here"), paying, and a permit condition with a holder ("With
 * your permit: You can park here"). Read from the state the card is drawn
 * from, the driver's answers so far included, so the record can't say what
 * the card didn't. A driver at an accessible bay who ticks its box without a
 * saved accessible permit, or who meets a zone's condition with the
 * accessible permit's Yes, still reads the red line, so theirs is
 * 'dont_park': the card never told them "You can park here".
 */
export function savedAnswerFor(state: Pick<AnswerState, 'kind' | 'conditions' | 'holder'>): SavedAnswer {
  return state.kind === 'stop' || permitConditionWithoutHolder(state) ? 'dont_park' : 'can_park'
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
