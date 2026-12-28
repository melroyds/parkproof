import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Jurisdiction, ParkingRules, SavedPermit } from '../types'
import Icon from './Icon'
import SignWords from './SignWords'
import Button from './ui/Button'
import BackButton from './ui/BackButton'
import Card from './ui/Card'
import Input from './ui/Input'
import VerifiedSeal from './VerifiedSeal'
import {
  buildPermitContext,
  laterPermitTime,
  permitAnswerFor,
  printedExceptions,
  showsMayAllowMore,
  zoneAreaCheck,
  type AreaMatch,
  type PermitAnswer,
  type PermitCheck,
  type ResultAnswers,
} from '../lib/permit-answer'
import {
  UNSURE_REASON_KEYS,
  answerHeadlineFor,
  answerStateFor,
  permitConditionWithoutHolder,
  savedAnswerFor,
  unsureCheckKey,
} from '../lib/answer-state'
import { PERMIT_TYPE_KEYS, STATE_NAME_KEYS } from '../lib/profile'
import { submitFeedback } from '../lib/feedback'
import { PARKING_APPS, launchUrlFor, type ParkingApp } from '../lib/parking-apps'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import { useNow } from '../lib/use-now'
import { formatCountdownLocalized } from '../lib/countdown'
import { formatExpiryAbsolute, hourInZone } from '../lib/time-format'
import { useAppLanguage } from '../lib/use-app-language'
import { timezoneForCoords } from '../lib/timezone'
import { hasWeeklyRestriction, isUnclearSign, signIssuesOf, signReadingTelemetry, signStatusOf } from '../lib/sign-result'
import { isWholeSign, plainDashes, scopeLabel } from '../lib/model-text'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  result: ParkingRules
  signPhoto: string
  /** Coords from the scan that produced this result — used to pin the displayed timezone. */
  coords: { lat: number; lng: number } | null
  /**
   * "Scan another sign". Not passed for a workday stop (T6b item 5): that
   * scan is the stop, and its way out is Back.
   */
  onScanAnother?: () => void
  /**
   * A "← Back" link above the answer, for a workday stop (T6b item 6):
   * backing out of the stop's scan returns home with the workday as it was.
   */
  onBack?: () => void
  /**
   * Go on to log the park, with what the driver answered here (T4): the
   * gate answers and the permit they confirmed, for the logging draft. The
   * gate answers are saved and signed as the record's `gate_acks`: true for
   * a gate the driver ticked, null for a gate this screen didn't ask. With
   * them, the answer the card gave at the tap (`saved_answer`, unsigned).
   */
  onLogSession: (answers: ResultAnswers) => void
  onRetake: () => void
  /**
   * True on the user's first-ever scan (no saved sessions yet). Surfaces the
   * evidence-chain payoff beside the save CTA so a first-timer understands why
   * a free, anonymous user would bother saving.
   */
  isFirstSave?: boolean
  /** The driver's usable saved permits (Settings, not expired), in saved order. */
  permits?: readonly SavedPermit[]
  /** The state or territory the car is parked in, when the scan's place shows it for sure. */
  parkingState?: Jurisdiction | null
}

const NO_PERMITS: readonly SavedPermit[] = []

const FIELD_LABEL = 'text-xs uppercase tracking-widest font-semibold text-ink-600'

/**
 * A permit question with "Yes" and "No" (T4 item 5), asked in the gate it
 * belongs to (in the answer card) or, with no gate showing, in the permit
 * card. Nothing ever answers it for the driver. "No" says why the permit
 * can't be used. Keyboard focus rings the chosen label in brand-800, with a
 * gap: these two answers decide whether the driver may park, and the old
 * translucent ring was 2:1 (audit A11Y-02).
 */
function PermitQuestion({
  question,
  check,
  onCheck,
  noText,
  children,
}: {
  question: string
  check: PermitCheck
  onCheck: (check: 'yes' | 'no') => void
  noText: string
  /** Shown under the answers, e.g. the later permit time once the answer is yes. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const name = useId()
  const option = (value: 'yes' | 'no') => (
    <label
      className={`flex-1 min-h-[44px] inline-flex items-center justify-center rounded-xl border-2 text-sm font-semibold cursor-pointer select-none transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-800 has-[:focus-visible]:ring-offset-2 ${
        check === value ? 'bg-ink-900 border-ink-900 text-white' : 'bg-white border-paper-300 text-ink-900 hover:border-ink-600'
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={check === value}
        onChange={() => onCheck(value)}
        className="sr-only"
      />
      {value === 'yes' ? t('common.yes') : t('common.no')}
    </label>
  )
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-medium text-ink-900 leading-snug">{question}</legend>
      <div className="mt-2 flex gap-2">
        {option('yes')}
        {option('no')}
      </div>
      {check === 'no' && (
        <p role="alert" className="mt-3 text-sm font-semibold text-red-700 leading-relaxed">
          {noText}
        </p>
      )}
      {children}
    </fieldset>
  )
}

/** "Your saved permit for Area 25 matches this zone." (or that it doesn't): a plain label comparison. */
function PermitAreaLine({
  area,
  match,
  zone,
}: {
  area: string | null
  match: AreaMatch | null
  zone: string | null | undefined
}) {
  const { t } = useTranslation()
  if (!match || !area) return null
  return match === 'match' ? (
    <p className="mt-3 text-sm font-semibold text-brand-700 inline-flex items-start gap-1.5">
      <Icon name="check" className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={2.5} />
      <span>{t('result.permit.areaMatch', { area })}</span>
    </p>
  ) : (
    <p className="mt-3 text-sm font-semibold text-amber-800 inline-flex items-start gap-1.5">
      <Icon name="warning" className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={2.25} />
      <span>{t('result.permit.areaMismatch', { area, zone: zone ?? '' })}</span>
    </p>
  )
}

/**
 * The heading over a group of rule chips (design audit F4). The sign reader
 * writes each scope in English from a fixed list ("← Left arrow", "Whole
 * sign", "Bay 12"), and the app shows the arrow (hidden from screen
 * readers, which hear the words) and the words in the app's language. A
 * scope off the list is shown as the reader wrote it, marked as English.
 */
function ScopeHeading({ scope }: { scope: string }) {
  const { t } = useTranslation()
  const label = scopeLabel(scope)
  if (!label) return <span lang="en">{scope}</span>
  return (
    <>
      {label.arrow && <span aria-hidden="true">{label.arrow} </span>}
      {t(label.key, label.vars)}
    </>
  )
}

function formatUntil(iso: string | null, timeZone: string, language: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  // Returns "10:00 am" when expiry is today, "10:00 am, Mon 18/05/2026"
  // when it's a future day — disambiguates 33h-away signs (until 10am
  // could be tomorrow OR Monday, the user shouldn't have to do the math).
  // In the app's language (design audit F25).
  return formatExpiryAbsolute(d, { timeZone, language }).combined
}

const URGENCY_STYLE = {
  normal: 'text-ink-600',
  warning: 'text-ink-700 font-semibold',
  urgent: 'text-brand-700 font-bold',
  expired: 'text-red-700 font-extrabold uppercase tracking-widest',
} as const

const CONFIDENCE_DOT = {
  low: 'bg-amber-400',
  medium: 'bg-accent-400',
  high: 'bg-brand-500',
} as const

/**
 * Snapshot the Layer-2 feedback context from a ParkingRules object. None of
 * the fields here identify a user — they're all model-output metadata about
 * the sign read itself. Kept as a pure function (no useMemo / hooks) so it
 * runs only when the user actually taps the verify buttons.
 */
function buildFeedbackContext(
  result: ParkingRules,
  ticketAcknowledged: boolean,
  disabledAcknowledged: boolean,
  permitZoneAcknowledged: boolean,
  scan: { at: number; timeZone: string },
) {
  return {
    confidence: result.confidence,
    had_clarification:
      result.alternate_variants !== undefined &&
      result.alternate_variants !== null &&
      result.alternate_variants.length > 0,
    chosen_label: result.chosen_label ?? null,
    duration_minutes: result.duration_minutes,
    observations_count: result.observations?.length ?? 0,
    // First 120 chars only — enough to group similar sign-patterns in Logs
    // Insights queries without bloating CloudWatch storage.
    rules_excerpt: (result.rules ?? '').slice(0, 120),
    // The hour at the parking spot, in the zone the answer was read for
    // (the record's zone), not the phone's: lighting failures are about
    // the time where the sign is.
    scanned_hour_local: hourInZone(scan.at, scan.timeZone) ?? undefined,
    // refreshInterpretation marks re-check answers; fresh photo reads have no mark.
    is_refresh: result.is_refresh === true,
    // Paid-parking signals — lets us slice retake rate by paid vs free signs
    // and see whether the acknowledgement gate is real friction or just noise.
    requires_ticket: !!result.requires_ticket,
    ticket_acknowledged: !!result.requires_ticket && ticketAcknowledged,
    // The model's detected payment methods — surfaced ALWAYS, not just when
    // requires_ticket is true. Without this, we can't see from CloudWatch
    // whether the prompt is correctly identifying "meter" / "easypark" on a
    // bay that's currently outside its paid window. The field is a few bytes
    // and additive — old clients without it still log everything else.
    payment_methods: result.payment_methods ?? null,
    // Disability-permit signals — same shape. Slice on retake rate by
    // "did the ♿ gate fire" to catch false positives (e.g. wheelchair
    // symbol on an unrelated adjacent sign mis-attributed).
    requires_disabled_permit: !!result.requires_disabled_permit,
    disabled_permit_acknowledged:
      !!result.requires_disabled_permit && disabledAcknowledged,
    // Permit-zone signals. Slice retake rate by permit-zone detection to
    // catch the inverse problem from disability-permit detection: false
    // negatives (we missed a Permit Zone sign that someone in the comments
    // points out we should've caught).
    is_permit_zone: !!result.is_permit_zone,
    permit_area: result.permit_area ?? null,
    permit_zone_acknowledged:
      !!result.is_permit_zone && permitZoneAcknowledged,
    // T3: the sign's condition, the area flag and the weekly restrictions.
    ...signReadingTelemetry(result),
  }
}

/**
 * Map a model-emitted payment_methods array into the deep-link / hint shape
 * the UI consumes. Falls back to "show both apps as options" when paid is
 * detected but no specific method is named, on the assumption it's better to
 * offer the user something than nothing.
 */
function resolvePaymentActions(methods: string[] | null | undefined, requiresTicket: boolean) {
  const list = (methods ?? []).map((m) => m.toLowerCase())
  const has = (s: string) => list.includes(s)
  // "Unspecified" = paid required but the AI didn't pick out which method.
  const unspecified = requiresTicket && list.length === 0
  // Any other named pay-by-app (e.g. Wilson) gets its own button from the
  // verified registry; Care Park has no verified listing so it falls to the
  // meter hint.
  const extraApps: ParkingApp[] = []
  if (has('wilson')) extraApps.push(PARKING_APPS.wilson)
  return {
    paystay: has('paystay') || unspecified,
    easypark: has('easypark') || unspecified,
    extraApps,
    // The meter / ticket-machine hint is the right fallback when only physical
    // methods are detected and no app applies.
    meterOnly:
      !has('paystay') &&
      !has('easypark') &&
      extraApps.length === 0 &&
      (has('meter') || has('ticket machine') || has('pay-by-plate')),
  }
}

// Platform-aware launch links from the verified parking-apps registry: on iOS
// the App Store / EasyPark universal link, on Android an intent:// keyed by the
// verified package name with a Play fallback, on desktop the website. No AU
// parking app publishes a custom URL scheme, so we never invent one.
const PAYSTAY_URL = launchUrlFor(PARKING_APPS.paystay)
const EASYPARK_URL = launchUrlFor(PARKING_APPS.easypark)

const CONFIDENCE_KEY = {
  low: 'common.lowConfidence',
  medium: 'common.mediumConfidence',
  high: 'common.highConfidence',
} as const

export default function ParkingResult({
  result,
  signPhoto,
  coords,
  onScanAnother,
  onBack,
  onLogSession,
  onRetake,
  isFirstSave,
  permits = NO_PERMITS,
  parkingState = null,
}: Props) {
  const { t } = useTranslation()
  const language = useAppLanguage()
  const [verified, setVerified] = useState(false)
  // T4 items 4 and 5: the one saved permit this park may use (or none), the
  // driver's answer to its question, and the later permit time they may
  // type in from the sign. Nothing here is ever answered for the driver.
  const permitAnswer = useMemo(() => permitAnswerFor(result, permits), [result, permits])
  // Every exception the sign prints for one of the driver's permit types,
  // quoted whichever permit the park goes on to use, and the area line for
  // the permit-zone gate, whichever permit the accessible gate uses.
  const exceptions = useMemo(() => printedExceptions(result, permits), [result, permits])
  const zoneArea = useMemo(() => zoneAreaCheck(result, permits), [result, permits])
  const [permitCheck, setPermitCheck] = useState<PermitCheck>(null)
  const [permitTime, setPermitTime] = useState('')
  const permitTimeId = useId()
  const permitCardId = useId()
  // Paid-parking acknowledgement — gates the "Save session" button when the
  // sign requires payment. Defaults false so the user has to deliberately
  // confirm; "yes I paid (or will pay before walking away)".
  const [ticketAcknowledged, setTicketAcknowledged] = useState(false)
  // Disability-permit acknowledgement — same gate pattern, separate state so
  // a sign that needs BOTH (paid bay AND disabled-only — yes, these exist:
  // some councils mark accessible bays with paid parking on the general
  // side) gates Save on both being ticked. Red-styled callout vs the yellow
  // paid-parking one because the cost of getting this wrong is materially
  // higher ($400+ fine + the social cost of taking a needed bay).
  const [disabledAcknowledged, setDisabledAcknowledged] = useState(false)
  // Permit-zone acknowledgement — same gate pattern. Amber-styled callout
  // (between the red disability-permit callout and the amber pay-gate)
  // because the cost of getting this wrong is real but lower than ♿
  // (~$200 fine for an unpermitted park in a residential permit zone, vs
  // $400+ for misusing an accessibility bay). The amber matches the
  // pay-gate, signalling "are you sure?" rather than "this is forbidden".
  const [permitZoneAcknowledged, setPermitZoneAcknowledged] = useState(false)
  // The zone's tick box again, below the "No" answer to the saved permit's
  // question: the driver may still hold another valid permit for the zone
  // (a visitor permit, say). Its own state, so a tick given before "No"
  // never carries over and passes the gate on its own.
  const [otherZonePermitAcknowledged, setOtherZonePermitAcknowledged] = useState(false)
  // One id per rendering of the result — used to dedupe feedback events server-side
  // without storing anything identifiable.
  const [feedbackId] = useState(() => crypto.randomUUID())
  // When the answer was shown: the scan time for the telemetry, rather
  // than whenever the driver gets round to tapping a verify button.
  const [shownAt] = useState(() => Date.now())
  // Synchronous double-submit guard — a fast double-tap on the verify buttons
  // would otherwise fire submitFeedback twice with the same feedback_id and
  // over-count the accuracy telemetry. A ref, not state, so the second tap in
  // the same gesture sees the flag before React re-renders.
  const feedbackSent = useRef(false)
  // Move focus to the verdict heading when the result mounts so a screen reader
  // announces the answer (the app's core output) on this route-like view
  // change. Programmatic focus, so the ring is suppressed, and the lines under
  // the headline (the time, the labelled answers or the red line, an unsure
  // answer's reason) are wired as the heading's description. Without scrolling:
  // App's scroll memory owns where the page is (lib/use-screen-scroll.ts), and
  // Cancel from the logger puts the result back where the driver left it.
  const verdictRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    verdictRef.current?.focus({ preventScroll: true })
  }, [])
  // "Yes, looks right" leaves with its question, and this line takes its place.
  const confirmedRef = useRef<HTMLParagraphElement>(null)
  useFocusAfterChange(verified, () => confirmedRef.current)
  const now = useNow()
  const {
    observations,
    can_park_now,
    until,
    confidence,
    chosen_label,
    next_transition,
    requires_ticket,
    payment_methods,
    requires_disabled_permit,
    is_permit_zone,
    permit_area,
  } = result
  // Gate the Save button until the user acknowledges payment. Only meaningful
  // when can_park_now is true (we don't show Save at all when it's false).
  const mustPay = !!requires_ticket && can_park_now
  const mustHavePermit = !!requires_disabled_permit && can_park_now
  const isPermitZone = !!is_permit_zone && can_park_now
  // A gate whose saved permit has its own question (T4 item 5) passes only
  // on "Yes"; otherwise the gate's tick box, as before. In a permit zone the
  // question says only that the permit is for this car, so the zone's own
  // tick box ("I hold a valid permit for Permit Area 25") stays as well,
  // unless the code matched the saved permit's area to the sign's. After
  // "No" the saved permit is out, and the zone's tick box shows below the
  // answer (and only there) for another valid permit; no permit is recorded.
  const zoneQuestion = permitAnswer?.gate === 'permit_zone'
  const zoneNo = zoneQuestion && permitCheck === 'no'
  // At a permit zone whose sign excepts accessible permit holders, Yes to
  // the saved accessible permit's question (asked in its "With your permit"
  // card, no gate showing) meets the zone's condition: Save needs no zone
  // tick, and the tick box goes, so nobody ticks "I hold a valid permit for
  // Permit Area 25" only to save, which was then signed as gate_acks
  // .permit_zone. A box already ticked stays, with its tick: the driver's
  // own statement, which they can still take back. Only where no gate asks:
  // at an accessible bay in a zone, the accessible exception may be the
  // bay's own symbol, and the zone keeps its tick box (T4: one permit per
  // park).
  const accessibleMeetsZone =
    isPermitZone &&
    permitAnswer !== null &&
    permitAnswer.gate === null &&
    permitAnswer.permit.type === 'accessible' &&
    permitAnswer.exception !== null &&
    permitCheck === 'yes'
  const zoneTickShows =
    (!zoneQuestion || permitAnswer?.areaMatch !== 'match') && !zoneNo && (!accessibleMeetsZone || permitZoneAcknowledged)
  // The zone's tick box, ticked where it shows: the driver's statement that
  // they hold a valid permit for this zone, which makes them a holder on the
  // answer card where the app can't check the area (answer-state.ts).
  const zoneTicked = zoneNo ? otherZonePermitAcknowledged : zoneTickShows && permitZoneAcknowledged
  const accessibleAck = permitAnswer?.gate === 'accessible' ? permitCheck === 'yes' : disabledAcknowledged
  // What the zone's gate saves and signs (gate_acks.permit_zone): true only
  // for a tick the driver gave, or a matched permit they said Yes to. A box
  // hidden under the accessible Yes is never ticked (it stays while ticked).
  const permitZoneAck = !zoneQuestion
    ? permitZoneAcknowledged
    : zoneNo
      ? otherZonePermitAcknowledged
      : permitCheck === 'yes' && (permitAnswer?.areaMatch === 'match' || permitZoneAcknowledged)
  const blockedByPayGate = mustPay && !ticketAcknowledged
  const blockedByPermitGate = mustHavePermit && !accessibleAck
  const blockedByPermitZoneGate = isPermitZone && !permitZoneAck && !accessibleMeetsZone
  const saveBlocked = blockedByPayGate || blockedByPermitGate || blockedByPermitZoneGate
  const paymentActions = resolvePaymentActions(payment_methods, mustPay)
  const timeZone = timezoneForCoords(coords?.lat, coords?.lng)
  const untilLabel = formatUntil(until, timeZone, language)
  // The sign prints an exception for the permit: its answer shows apart
  // from the answer card, whose can_park_now and until never change for
  // permits.
  const permitException = permitAnswer?.exception ?? null
  // A later permit time can be typed in only against a standard time limit.
  const permitTimeEligible = !!permitException && can_park_now && typeof until === 'string'
  const permitUntilPreview =
    permitTimeEligible && permitTime ? laterPermitTime(permitTime, until, timeZone, new Date(now)) : null
  // The answer card's state (audit F1, F2 and F6, src/lib/answer-state.ts):
  // stop, go, unsure, or go with a condition the headline names. The gates
  // above read the same flags, so a condition's block shows exactly when
  // its gate asks; the gates and what they hand the logger are unchanged.
  // The driver's answer to the permit's question goes in too: after No,
  // the card no longer says "With your permit: You can park here". So does
  // the zone's tick: where the app can't check the area, it makes the
  // driver a holder, with the holder's answer and time (the owner's rule).
  const answerState = useMemo(
    () => answerStateFor(result, permits, permitCheck, zoneTicked),
    [result, permits, permitCheck, zoneTicked],
  )
  // The card says "Don't park here without a permit." (answer-state.ts,
  // permitConditionWithoutHolder): no holder, neither a saved permit it
  // checked nor the zone's tick where it can't check, or No to the permit's
  // question with no tick under it. Then nothing below may read as leave to
  // park with the driver's permit: no "Your permit may allow more time", and
  // no "With your permit" card quoting the sign's exception, unless that card
  // holds the permit's own question (its permit has no gate in the card to
  // ask it).
  const redLine = permitConditionWithoutHolder(answerState)
  const mayAllowMore = showsMayAllowMore(result, permits) && !redLine
  const headline = answerHeadlineFor(answerState, result)
  const headlineId = useId()
  const linesId = useId()
  // The condition the headline names. Its block in the card has no kicker
  // or heading of its own; a second or third condition keeps both.
  const primaryCondition = answerState.conditions[0] ?? null
  // The saved permit on the "With your permit" line: the one the headline's
  // gate asks about, when the holder came through it. None for a holder
  // whose tick is for a permit the app hasn't saved.
  const holderPermit = answerState.holderPermit

  /**
   * Log the park, handing the logging draft what was answered here: the gate
   * acknowledgements (true for a gate the driver ticked or answered yes, null
   * for a gate this screen didn't ask; a gate is asked only when parking is
   * allowed now, so the can't-park override logs with every gate null), the
   * permit they confirmed, and the answer the card gives right now, with
   * those answers in (savedAnswerFor: "Don't park here", and the red line
   * of a permit condition with no holder, are 'dont_park'). The record keeps
   * that answer unsigned as `saved_answer`, and its PDFs read it.
   */
  const logSession = () => {
    const permitUntil =
      permitTimeEligible && permitCheck === 'yes' && permitTime
        ? laterPermitTime(permitTime, until, timeZone, new Date())
        : null
    onLogSession({
      gate_acks: {
        meter_ticket: mustPay ? ticketAcknowledged : null,
        permit_zone: isPermitZone ? permitZoneAck : null,
        accessible_permit: mustHavePermit ? accessibleAck : null,
      },
      permit_context: permitAnswer ? buildPermitContext(permitAnswer, result, permitCheck, permitUntil) : null,
      saved_answer: savedAnswerFor(answerState),
    })
  }

  /**
   * The permit zone's own tick box: "Yes, I hold a valid permit for Permit
   * Area 25". Like the other two gates' tick boxes, its label is at least
   * 46 px tall: py-3 adds 12 px above and below the tick box and its text,
   * and mt-1 and -mb-3 take them back, so both stay where mt-4 put them.
   * Above, that holds only while what sits just above a label has no
   * bottom margin: the two margins collapse into the larger, so mt-4 took
   * in one of up to 16 px and mt-1 takes in only 4 px (an mb-2 there would
   * now put the tick box 4 px lower). Below, it holds while the margin it
   * meets isn't negative: -mb-3 adds to that one, but two negative margins
   * collapse into the more negative.
   */
  const zoneTick = (checked: boolean, onChange: (checked: boolean) => void) => (
    <label className="mt-1 py-3 -mb-3 flex items-start gap-2.5 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 rounded border-2 border-amber-500 accent-amber-600 cursor-pointer shrink-0"
      />
      <span className="text-sm font-medium text-ink-900 leading-tight">
        {permit_area ? t('result.permitZone.ackWithArea', { area: permit_area }) : t('result.permitZone.ack')}
      </span>
    </label>
  )

  /**
   * The permit question, its "No" text and, once the answer is yes, the
   * later permit time. The accessible permit's question is asked from the
   * holder's side (audit F28), so a holder who drives answers it as cleanly
   * as a driver carrying the holder, and it keeps every condition the old
   * carer's question checked: the holder travels in the car, gets out here,
   * and the permit is displayed.
   */
  const permitQuestion = (answer: PermitAnswer, noText: string) => (
    <PermitQuestion
      question={
        answer.permit.type === 'accessible'
          ? t('result.permit.accessibleHolderQuestion')
          : t('result.permit.forThisCarQuestion')
      }
      check={permitCheck}
      onCheck={setPermitCheck}
      noText={noText}
    >
      {permitTimeEligible && permitCheck === 'yes' && (
        <details className="mt-4 group">
          <summary className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
            <Icon name="chevron" className="w-4 h-4 transition-transform group-open:rotate-180" />
            {t('result.permit.timeToggle')}
          </summary>
          <div className="mt-2">
            <label htmlFor={permitTimeId} className={FIELD_LABEL}>
              {t('result.permit.timeLabel')}
            </label>
            <Input
              id={permitTimeId}
              type="time"
              value={permitTime}
              onChange={(e) => setPermitTime(e.target.value)}
              aria-describedby={`${permitTimeId}-hint`}
              className="mt-1 min-h-[44px]"
            />
            <p id={`${permitTimeId}-hint`} className="text-xs text-ink-600 mt-1 leading-relaxed">
              {t('result.permit.timeHint')}
            </p>
            {permitTime && (
              <p role="status" className="text-sm text-ink-900 mt-2 leading-relaxed">
                {permitUntilPreview
                  ? t('result.permit.timeSet', { time: formatUntil(permitUntilPreview.toISOString(), timeZone, language) })
                  : t('result.permit.timeNotLater')}
              </p>
            )}
          </div>
        </details>
      )}
    </PermitQuestion>
  )
  // Localized countdown so the "X min left" / "Xh Ym left" label translates
  // along with the rest of the result card. Was previously the English-only
  // formatCountdown which left the word "left" untranslated for every
  // non-English user. It goes where the time goes: under the pill, or on
  // the holder's line, and nowhere when the card shows no time (a permit
  // condition for a driver without a usable permit, answer-state.ts).
  const countdown =
    answerState.time !== 'none' && until ? formatCountdownLocalized(new Date(until).getTime() - now, t) : null
  const confidenceDot = CONFIDENCE_DOT[confidence] ?? CONFIDENCE_DOT.low
  // T3: part of the sign couldn't be read, or two parts disagree. The
  // answer above is the most restrictive reading; a banner says why, in the
  // reader's words, with the app's punctuation (audit F24). What the record
  // keeps and signs is the reader's own text.
  const unclear = isUnclearSign(result)
  const signIssues = unclear ? signIssuesOf(result).map(plainDashes) : []
  // The card's own lines say why the reading is unsure (a partly obscured
  // or contradictory sign that still lets the driver park), so the banner
  // below doesn't say it again. Never for "Don't park here".
  const reasonInCard = unclear && answerState.unsure !== null
  const weeklyRestriction = hasWeeklyRestriction(result)
  const confidenceText = t(CONFIDENCE_KEY[confidence] ?? CONFIDENCE_KEY.low)

  // Surface the transition banner only when the AI returned one AND it's
  // actually in the near future. Server is told ≤3h but we add a client-side
  // sanity guard in case it returns a stale or duplicate transition.
  const transitionLabel = (() => {
    if (!next_transition) return null
    const whenMs = new Date(next_transition.when).getTime()
    if (!Number.isFinite(whenMs)) return null
    const minutesAway = Math.round((whenMs - now) / 60_000)
    if (minutesAway <= 0 || minutesAway > 180) return null
    return formatUntil(next_transition.when, timeZone, language)
  })()

  // The 80 px circle over the headline: the go tick, the stop warning, an
  // amber warning for an unsure answer or for paying, the wheelchair for an
  // accessible bay and the P tile for a permit zone.
  const headlineIcon: { tone: string; glyph: ReactNode } = (() => {
    if (answerState.kind === 'go') {
      return { tone: 'bg-brand-50 text-brand-700', glyph: <Icon name="check" className="w-12 h-12" strokeWidth={2.5} /> }
    }
    if (answerState.kind === 'stop') {
      return { tone: 'bg-red-50 text-red-600', glyph: <Icon name="warning" className="w-12 h-12" strokeWidth={2.5} /> }
    }
    if (primaryCondition === 'accessible') {
      // The accessible parking symbol, from Icon (it was drawn inline here),
      // as in the sign's words below (audit F23).
      return { tone: 'bg-amber-50 text-amber-700', glyph: <Icon name="accessible" className="w-12 h-12" /> }
    }
    if (primaryCondition === 'permitZone') {
      return {
        tone: 'bg-amber-50',
        glyph: (
          <span
            aria-hidden="true"
            className="w-12 h-12 rounded-lg bg-amber-700 text-white flex items-center justify-center font-display font-extrabold text-3xl"
          >
            P
          </span>
        ),
      }
    }
    return { tone: 'bg-amber-50 text-amber-700', glyph: <Icon name="warning" className="w-12 h-12" strokeWidth={2.5} /> }
  })()

  // Under the headline. In a permit condition: with a holder (the gate's
  // saved permit, for a zone permit one whose area matches the sign's or
  // one the driver ticked the zone's box for, and no No to its question; or
  // the zone's tick alone, for a permit the app hasn't saved), the two
  // answers labelled with whom each is for (audit F2: this replaces
  // "Standard answer"), the time only on the holder's line, which names the
  // saved permit when there is one; without one, the red line and no time
  // anywhere. So No turns the labelled answers into the red line, and the
  // zone's tick turns the red line into them. Otherwise the time pill, as
  // "Probably until" with a dashed line when the answer is unsure.
  const permitHeadline = primaryCondition === 'accessible' || primaryCondition === 'permitZone'
  const answerLines: ReactNode = permitHeadline ? (
    answerState.holder !== null ? (
      <dl className="mt-4 space-y-3">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-ink-600">{t('result.answer.withoutPermit')}</dt>
          <dd className="mt-0.5 font-display text-xl font-bold text-red-700">{t('result.cantPark')}</dd>
        </div>
        <div>
          <dt>
            <span className="block text-xs font-semibold uppercase tracking-widest text-brand-700">
              {t('result.permit.kicker')}
            </span>
            {holderPermit && (
              <span className="block mt-0.5 text-sm font-semibold text-ink-700">
                {t(PERMIT_TYPE_KEYS[holderPermit.type])}
                {holderPermit.area ? ` · ${holderPermit.area}` : ''}
              </span>
            )}
          </dt>
          <dd className="mt-0.5 font-display text-xl font-bold text-ink-900">
            {answerState.conditions.includes('pay') ? t('result.answer.payToPark') : t('result.canPark')}
          </dd>
          {answerState.time === 'holderLine' && untilLabel && (
            <dd className="mt-1 text-base font-display font-bold text-ink-900 tabular-nums tnum">
              {t('result.until', { when: untilLabel })}
            </dd>
          )}
          {answerState.time === 'holderLine' && countdown && (
            <dd className={`text-sm mt-0.5 tabular-nums tnum ${URGENCY_STYLE[countdown.urgency]}`}>{countdown.label}</dd>
          )}
        </div>
      </dl>
    ) : (
      <p className="mt-3 text-lg font-semibold text-red-700 leading-snug">{t('result.answer.noPermitDontPark')}</p>
    )
  ) : (answerState.time === 'pill' || answerState.time === 'probably') && untilLabel ? (
    <>
      <p className="mt-3 flex justify-center">
        <span
          className={`inline-block bg-brand-500 text-white text-lg font-display font-bold tabular-nums tnum rounded-full px-4 py-1.5 shadow-[0_2px_8px_rgba(7,59,37,0.2)] ${
            answerState.time === 'probably' ? 'underline decoration-dashed underline-offset-4' : ''
          }`}
        >
          {answerState.time === 'probably'
            ? t('result.answer.probablyUntil', { when: untilLabel })
            : t('result.until', { when: untilLabel })}
        </span>
      </p>
      {countdown && (
        <p className={`text-sm mt-2 tabular-nums tnum ${URGENCY_STYLE[countdown.urgency]}`}>{countdown.label}</p>
      )}
    </>
  ) : null
  const hasAnswerLines = answerLines !== null || answerState.unsure !== null

  /**
   * The accessible bay's block in the answer card, where its red gate card
   * below the photo used to be. Accessible comes first, so the headline
   * always names it and the block has no kicker or heading of its own.
   * With a saved accessible permit, the safeguard question (T4 item 5): the
   * holder must be in the car and getting out here. Without one, the tick
   * box. Red, as before: the cost of getting it wrong is higher than for the
   * other gates (a fine, and the social cost of taking a needed bay). Its
   * copy names Victoria's fine ($400 or more) only when the car is parked in
   * Victoria for sure (parkingState, which never guesses); anywhere else, or
   * where the state isn't known, it says a fine can follow, with no amount
   * (audit F28: it said "In Victoria the fine is $400 or more" in every state).
   */
  const accessibleBlock = (
    <div key="accessible" className="bg-red-50 px-5 py-5">
      <p className="text-sm text-ink-700 leading-relaxed">
        {parkingState === 'VIC' ? t('result.permitRequired.copy') : t('result.permitRequired.copyNoAmount')}
      </p>
      {permitAnswer?.gate === 'accessible' ? (
        permitQuestion(permitAnswer, t('result.permit.accessibleNo'))
      ) : (
        <label className="mt-1 py-3 -mb-3 flex items-start gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={disabledAcknowledged}
            onChange={(e) => setDisabledAcknowledged(e.target.checked)}
            className="mt-0.5 w-5 h-5 rounded border-2 border-red-500 accent-red-600 cursor-pointer shrink-0"
          />
          <span className="text-sm font-medium text-ink-900 leading-tight">{t('result.permitRequired.ack')}</span>
        </label>
      )}
    </div>
  )

  /**
   * The permit zone's block (a residential or business permit zone in force
   * right now). Amber, between the red accessible block and the amber pay
   * block in severity: "are you sure you hold a permit for this area?". Its
   * kicker and heading show only when the accessible bay is the headline.
   * With a saved resident or business permit: the area match (compared here,
   * never ticking anything), the zone's own tick box unless the areas match,
   * and the question whether the permit is for this car (T4 items 4 and 5).
   * A permit for another area is never offered: the line says so and the
   * tick box stays. After "No" the tick box shows below the answer,
   * unticked, for another valid permit the driver may hold. A tick, where
   * the app can't check the area, puts the holder's answer and time in the
   * card above (answer-state.ts). Yes to the accessible permit's question,
   * at a zone whose sign excepts accessible permit holders, takes the tick
   * box away while it is unticked (accessibleMeetsZone).
   */
  const zoneBlock = (primary: boolean) => {
    const copy = permit_area ? t('result.permitZone.copyWithArea', { area: permit_area }) : t('result.permitZone.copy')
    return (
      <div key="permitZone" className="bg-amber-50 px-5 py-5">
        {primary ? (
          <p className="text-sm text-ink-700 leading-relaxed">{copy}</p>
        ) : (
          <div className="flex items-start gap-3">
            <div
              aria-hidden="true"
              className="w-9 h-9 rounded-lg bg-amber-700 text-white flex items-center justify-center shrink-0 mt-0.5 font-display font-extrabold text-lg"
            >
              P
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">{t('result.permitZone.kicker')}</p>
              <h3 className="font-display font-bold text-ink-900 mt-1">
                {permit_area ? t('result.permitZone.headerWithArea', { area: permit_area }) : t('result.permitZone.header')}
              </h3>
              <p className="text-sm text-ink-700 mt-1 leading-relaxed">{copy}</p>
            </div>
          </div>
        )}
        {zoneArea && <PermitAreaLine area={zoneArea.permit.area} match={zoneArea.match} zone={permit_area} />}
        {zoneTickShows && zoneTick(permitZoneAcknowledged, setPermitZoneAcknowledged)}
        {zoneQuestion && permitAnswer && permitQuestion(permitAnswer, t('result.permit.forThisCarNo'))}
        {zoneNo && zoneTick(otherZonePermitAcknowledged, setOtherZonePermitAcknowledged)}
      </div>
    )
  }

  /**
   * The pay block: paid parking, and the time is inside the paid window.
   * Two jobs: make the payment impossible to miss, and help the driver pay.
   * Save stays blocked until its tick box is ticked. Its kicker and heading
   * show only when another condition is the headline.
   */
  const payBlock = (primary: boolean) => (
    <div key="pay" className="bg-amber-50 px-5 py-5">
      {primary ? (
        <p className="text-sm text-ink-700 leading-relaxed">{t('result.payRequired.copy')}</p>
      ) : (
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Icon name="warning" className="w-4 h-4" strokeWidth={2.5} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">{t('result.payRequired.kicker')}</p>
            <h3 className="font-display font-bold text-ink-900 mt-1">{t('result.payRequired.header')}</h3>
            <p className="text-sm text-ink-700 mt-1 leading-relaxed">{t('result.payRequired.copy')}</p>
          </div>
        </div>
      )}

      {(paymentActions.paystay || paymentActions.easypark || paymentActions.extraApps.length > 0) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {paymentActions.extraApps.map((app) => (
            <a
              key={app.id}
              href={launchUrlFor(app)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-2 bg-white border-2 border-amber-400 hover:bg-amber-100 text-ink-900 font-semibold py-2.5 rounded-xl transition-colors text-sm"
            >
              {t('result.payRequired.openApp', { app: app.name })}
            </a>
          ))}
          {paymentActions.paystay && (
            <a
              href={PAYSTAY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-2 bg-white border-2 border-amber-400 hover:bg-amber-100 text-ink-900 font-semibold py-2.5 rounded-xl transition-colors text-sm"
            >
              {t('result.payRequired.openPaystay')}
            </a>
          )}
          {paymentActions.easypark && (
            <a
              href={EASYPARK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-2 bg-white border-2 border-amber-400 hover:bg-amber-100 text-ink-900 font-semibold py-2.5 rounded-xl transition-colors text-sm"
            >
              {t('result.payRequired.openEasypark')}
            </a>
          )}
        </div>
      )}

      {paymentActions.meterOnly && (
        <p className="mt-3 text-sm text-ink-700 leading-relaxed">{t('result.payRequired.meterHint')}</p>
      )}

      <label className="mt-1 py-3 -mb-3 flex items-start gap-2.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={ticketAcknowledged}
          onChange={(e) => setTicketAcknowledged(e.target.checked)}
          className="mt-0.5 w-5 h-5 rounded border-2 border-amber-500 accent-amber-600 cursor-pointer shrink-0"
        />
        <span className="text-sm font-medium text-ink-900 leading-tight">{t('result.payRequired.ack')}</span>
      </label>
    </div>
  )

  // In the order the headline takes them. Shown by the gates' own flags, so
  // a block is there exactly when Save waits on it.
  const conditionBlocks: ReactNode[] = []
  if (mustHavePermit) conditionBlocks.push(accessibleBlock)
  if (isPermitZone) conditionBlocks.push(zoneBlock(primaryCondition === 'permitZone'))
  if (mustPay) conditionBlocks.push(payBlock(primaryCondition === 'pay'))

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      {onBack && <BackButton onClick={onBack}>{t('common.back')}</BackButton>}
      {/* The answer card (audit F1, F2 and F6): the one emphatic object on
          the screen. Its headline is the answer this driver acts on: stop,
          go, unsure, or the condition parking depends on now ("Permit Area
          25 holders only"), with the condition's question or tick box in
          the card. Go is pine, stop keeps the quarantined red, a condition
          or an unsure reading is amber. A region named by the headline.
          At 200% text (or a larger default size) its padding halves and a
          word too long for a line breaks inside the card: p-8 left 166 px
          at 390 px, and the card's clip cut off what ran past its edge
          (Italian "parcheggiar[e]", review R3-02). */}
      <section
        className="gf-card-lg p-8 max-[18.75em]:p-4 max-[18.75em]:wrap-anywhere text-center bg-white"
        aria-labelledby={headlineId}
      >
        {/* The sign prints an exception for one of the driver's saved
            permit types (its card follows this one): the headline is the
            answer for anyone without a permit. Never over a permit
            condition, whose headline says who may park. */}
        {answerState.withoutPermitKicker && (
          <p className="text-xs font-semibold uppercase tracking-widest text-ink-600 mb-3">
            {t('result.answer.withoutPermit')}
          </p>
        )}
        <div className="flex justify-center mb-3">
          <div className={`w-20 h-20 rounded-full flex items-center justify-center ${headlineIcon.tone}`}>
            {headlineIcon.glyph}
          </div>
        </div>
        {/* The headline's size: 36 px, down to 28 px on a 320 px phone,
            where at 36 px the longer headlines (the conditions, and Italian,
            Greek and Indonesian words) didn't fit a word to a line and broke
            inside it. Korean keeps its words whole, as it writes spaces
            between them; break-words is left only for a word too long for
            any line. No automatic hyphens: they split words that fit on the
            next line, "probably" in English among them (UI review of the
            audit fixes). Hindi, Punjabi and Vietnamese stack marks above
            and below their letters, and at a 1.05 line height a line's
            marks met the next line's (up to 8.8 px of overlap in Hindi, 6.1
            in Punjabi and 3.1 in Vietnamese, measured in the delta review),
            so they get taller lines. text-wrap: pretty keeps the zone's
            number ("... Giấy phép / 25") or a single Chinese character
            ("在此停 / 车") from ending the headline alone, though a short
            last word still can ("Permit holders / only"). A browser without
            it wraps as before. At 200% text (or a larger default size) it is
            1.375rem, which Tailwind writes after the clamp, so it wins: at
            text-2xl the card's 7.2rem line still broke a letter off
            "Accessible", Korean "가능합니다" and Indonesian "pemegang". */}
        <ScreenTitle
          id={headlineId}
          ref={verdictRef}
          tabIndex={-1}
          aria-describedby={hasAnswerLines ? linesId : undefined}
          className={`font-display text-[length:clamp(1.75rem,9vw,2.25rem)] max-[18.75em]:text-[length:1.375rem] font-extrabold tracking-tight leading-[1.05] [&:lang(hi)]:leading-[1.4] [&:lang(pa)]:leading-[1.3] [&:lang(vi)]:leading-[1.2] outline-none break-words text-pretty [&:lang(ko)]:break-keep ${
            answerState.kind === 'stop' ? 'text-red-700' : 'text-ink-900'
          }`}
        >
          {t(headline.key, headline.vars)}
        </ScreenTitle>
        {/* What the headline means for this driver, read out with it: the
            time, the two labelled answers or the red line, and why an
            unsure answer is unsure. */}
        {hasAnswerLines && (
          <div id={linesId}>
            {answerLines}
            {answerState.unsure !== null && (
              <>
                <p className="mt-3 text-sm font-semibold text-amber-800 leading-snug">
                  {t(UNSURE_REASON_KEYS[answerState.unsure])}
                </p>
                <p className="mt-1 text-sm text-ink-700 leading-snug">{t(unsureCheckKey(answerState))}</p>
              </>
            )}
          </div>
        )}
        {/* Each condition's block, in the headline's order: the copy, and
            the question or tick box Save waits for. Edge to edge, as wide
            as the gate cards they used to be below the photo, so their
            margins follow the card's padding at 200% text. They keep their
            own word wrapping there: as wide as the card at either padding,
            a long word runs a little into their own padding, never past the
            card, and the card's breaking anywhere split "membutuhkann / ya.". */}
        {conditionBlocks.length > 0 && (
          <div className="-mx-8 -mb-8 max-[18.75em]:-mx-4 max-[18.75em]:-mb-4 max-[18.75em]:wrap-normal mt-6 flex flex-col gap-1 text-left">
            {conditionBlocks}
          </div>
        )}
      </section>

      {/* Persistent accuracy caveat — this is the screen the driver acts on
          before walking away, so the "it's a machine read, check the real
          sign" framing has to live here, not only on /verify. Shown for every
          result, both can-park and can't-park. */}
      <p className="mt-3 text-center text-xs leading-relaxed px-2" style={{ color: '#A9CFBE' }}>
        {t('result.aiCaveat')}
      </p>

      {/* The permit answer (T4 item 4), apart from the answer card, which
          then answers for anyone without a permit: the sign prints an
          exception for one of the driver's saved permit types. One card per
          type, so a printed exception is never hidden because the park uses
          another permit. Only the sign's own words; ParkProof works nothing
          out. With no gate showing, its question is asked here; a gate in
          the answer card asks it there instead. Under the card's red line
          only a card that asks stays: after No, or for a permit the card
          couldn't check (a resident permit saved with no area, before its
          driver ticks the zone's box), "With your permit" over the sign's
          exception read as leave to park (the delta review's UI-S1). */}
      {exceptions.map(({ type, exception }) => {
        const asks = permitAnswer !== null && permitAnswer.gate === null && permitAnswer.permit.type === type
        if (redLine && !asks) return null
        return (
          <section key={type} className="gf-card mt-4 bg-white p-5" aria-labelledby={`${permitCardId}-${type}`}>
            <p className="text-xs font-semibold uppercase tracking-widest text-brand-700">{t('result.permit.kicker')}</p>
            <h3 id={`${permitCardId}-${type}`} className="font-display font-bold text-ink-900 mt-1">
              {t(PERMIT_TYPE_KEYS[type])}
            </h3>
            <p className="text-sm text-ink-700 mt-2 leading-relaxed">{t('result.permit.signPrints')}</p>
            {exception.text && (
              <blockquote className="mt-2 border-l-4 border-brand-500 bg-brand-50 rounded-r px-3 py-2 text-sm font-semibold text-ink-900 break-words">
                <SignWords text={exception.text} />
              </blockquote>
            )}
            {/* With no gate showing, the card of the permit this park may use asks its question. */}
            {asks && permitAnswer && (
              <>
                <PermitAreaLine area={permitAnswer.permit.area} match={permitAnswer.areaMatch} zone={permit_area} />
                {permitQuestion(permitAnswer, t('result.permit.noStandardApplies'))}
              </>
            )}
            <p className="text-xs text-ink-600 mt-4 leading-relaxed">{t('result.permit.checkConditions')}</p>
          </section>
        )
      })}

      {/* A saved permit, and the sign prints nothing for it (T4 item 4).
          ParkProof never says how much more time, if any. */}
      {mayAllowMore && (
        <p className="gf-card mt-4 bg-white p-4 text-sm text-ink-700 leading-relaxed">
          {parkingState
            ? t('result.permit.mayAllowMore', { state: t(STATE_NAME_KEYS[parkingState]) })
            : t('result.permit.mayAllowMoreNoState')}
        </p>
      )}

      {/* Unclear sign (T3): the answer card shows the most restrictive
          reading; this says why, with the AI's own notes on the sign. When
          the card already says why (an unsure answer: "You can probably
          park here" and "Part of this sign is hard to read" under it), the
          banner's title said the same sentence again right below. Then the
          title goes, and the notes keep a heading a screen reader can reach
          them by, in words the app already has ("What the AI noticed", the
          no-readable-sign screen's), hidden on screen. "Don't park here"
          and every card without a reason keep the banner as it was. */}
      {unclear && (
        <section
          className="gf-card mt-4 bg-amber-50 p-5"
          aria-labelledby={!reasonInCard || signIssues.length > 0 ? 'unclear-sign-title' : undefined}
        >
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="warning" className="w-4 h-4" strokeWidth={2.5} />
            </div>
            <div className="flex-1 min-w-0">
              {!reasonInCard && (
                <h3 id="unclear-sign-title" className="font-display font-bold text-ink-900">
                  {signStatusOf(result) === 'contradictory'
                    ? t('unclearSign.contradictoryTitle')
                    : t('unclearSign.obscuredTitle')}
                </h3>
              )}
              <p className="text-sm text-ink-700 mt-1 leading-relaxed">{t('unclearSign.strictest')}</p>
              {signIssues.length > 0 && (
                <>
                  {reasonInCard && (
                    <h3 id="unclear-sign-title" className="sr-only">
                      {t('unclearSign.notesLabel')}
                    </h3>
                  )}
                  <ul className="mt-2 list-disc pl-5 space-y-0.5 text-sm text-ink-900">
                    {signIssues.map((issue, i) => (
                      <li key={i}>{issue}</li>
                    ))}
                  </ul>
                </>
              )}
              <p className="text-sm text-ink-900 font-medium mt-2 leading-relaxed">
                {t('unclearSign.worthRecording')}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Transition-awareness banner — surfaces approaching rule changes so
          the user can make a smarter decision than "should I start parking
          now or wait 5 minutes for the restriction to lift". */}
      {next_transition && transitionLabel && (
        <div className="mt-4 bg-brand-50 border border-brand-200 rounded-lg p-4 flex items-start gap-3">
          <div className="w-8 h-8 rounded-full bg-brand-500 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Icon name="bell" className="w-4 h-4" strokeWidth={2.5} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">
              {t('result.transitionHeadsUp', { when: transitionLabel })}
            </p>
            <p className="text-sm text-ink-900 mt-1 leading-relaxed">
              {plainDashes(next_transition.change)}
            </p>
          </div>
        </div>
      )}

      {/* Weekly restriction hint (T3 item 7): street cleaning, a clearway
          and the like come back each week. The reminder for it is set on
          the reminder screen after saving (T5a). */}
      {weeklyRestriction && (
        <div className="mt-4 bg-brand-50 border border-brand-200 rounded-lg p-4 flex items-start gap-3">
          <div className="w-8 h-8 rounded-full bg-brand-500 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Icon name="calendar" className="w-4 h-4" strokeWidth={2.5} />
          </div>
          <p className="flex-1 min-w-0 text-sm text-ink-900 leading-relaxed pt-1">
            {t('result.weeklyRestrictionHint')}
          </p>
        </div>
      )}

      {/* On the sign */}
      <Card className="mt-6">
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-display font-bold text-ink-900 text-sm uppercase tracking-widest">
            {t('result.onTheSign')}
          </h3>
          {chosen_label && (
            <span className="text-xs font-semibold text-brand-800 bg-brand-50 border border-brand-200 rounded px-2.5 py-1">
              {plainDashes(chosen_label)}
            </span>
          )}
        </div>

        <div className="space-y-4">
          {observations.map((group, gi) => (
            <div key={gi}>
              {(observations.length > 1 || !isWholeSign(group.scope)) && (
                <h4 className="text-xs font-semibold text-ink-600 uppercase tracking-wide mb-1.5">
                  <ScopeHeading scope={group.scope} />
                </h4>
              )}
              {/* Square-ish chips so each observation reads like a field on a
                  parking ticket. The sign's words, in English as on the sign,
                  with the accessible parking symbol as its icon. */}
              <ul className="flex flex-wrap gap-1.5">
                {group.items.map((item, ii) => (
                  <li
                    key={ii}
                    className="bg-brand-50 border border-brand-200 text-ink-900 text-sm rounded px-2.5 py-1"
                  >
                    <SignWords text={item} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 mt-5 pt-4 border-t border-paper-300">
          <span className={`w-2 h-2 rounded-full ${confidenceDot}`} />
          <span className="text-xs text-ink-600">{confidenceText}</span>
        </div>
      </Card>

      {/* Verification card */}
      {verified ? (
        /* VAULT signed-strip — the premium contrast moment. Dark vault panel
            with banknote guilloché texture, the mint-glowing Verified Seal,
            paper text, and a mono mint short-hash. */
        <div
          className="gf-card mt-4 px-5 py-4 flex items-center gap-4 bg-brand-800 overflow-hidden"
          style={{
            backgroundImage:
              'repeating-linear-gradient(115deg, rgba(123,227,164,0.055) 0 1px, transparent 1px 8px)',
          }}
        >
          {/* Decorative: nothing is signed yet at this point, the driver
              only confirmed the reading, as the text beside it says. */}
          <VerifiedSeal glow size={38} className="shrink-0" />
          <div className="flex-1 min-w-0">
            <p
              ref={confirmedRef}
              tabIndex={-1}
              className="text-sm font-display font-semibold text-paper-50 inline-flex items-center gap-1.5"
            >
              <Icon name="check" className="w-4 h-4 text-[#7BE3A4]" strokeWidth={2.5} />
              {t('result.verifyConfirmed')}
            </p>
            <p className="mt-0.5 font-mono text-xs tracking-wide text-[#7BE3A4]">
              {feedbackId.slice(0, 8)}
            </p>
          </div>
        </div>
      ) : (
        <section className="mt-4 bg-accent-50 border border-accent-200 rounded-lg p-5">
          <h3 className="font-display font-bold text-ink-900 mb-1">{t('result.verifyHeader')}</h3>
          <p className="text-sm text-ink-700 mb-4">
            {t('result.verifyCopy')}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => {
                if (feedbackSent.current) return
                feedbackSent.current = true
                // Layer-2 context: enough metadata to slice failures by mode
                // (high-confidence-but-wrong, stacked sign, night scan) without
                // any PII. The feedback_id is a per-render UUID that ties this
                // event to nothing user-identifiable.
                submitFeedback({
                  verdict: 'correct',
                  feedback_id: feedbackId,
                  context: buildFeedbackContext(result, ticketAcknowledged, accessibleAck, permitZoneAck, {
                    at: shownAt,
                    timeZone,
                  }),
                })
                setVerified(true)
              }}
              className="flex-1 bg-white border border-paper-300 hover:border-brand-500 text-ink-900 font-medium py-2.5 rounded-xl transition-colors"
            >
              {t('result.verifyYes')}
            </button>
            <button
              onClick={() => {
                if (feedbackSent.current) return
                feedbackSent.current = true
                submitFeedback({
                  verdict: 'retake',
                  feedback_id: feedbackId,
                  context: buildFeedbackContext(result, ticketAcknowledged, accessibleAck, permitZoneAck, {
                    at: shownAt,
                    timeZone,
                  }),
                })
                onRetake()
              }}
              className="flex-1 bg-accent-600 hover:bg-accent-700 text-white font-semibold py-2.5 rounded-xl transition-colors"
            >
              {t('result.verifyRetake')}
            </button>
          </div>
        </section>
      )}

      {/* View the photo */}
      <details className="mt-4 bg-white rounded-lg border border-paper-300 overflow-hidden">
        <summary className="px-5 py-3 text-sm font-medium text-ink-700 cursor-pointer select-none">
          {t('result.viewPhoto')}
        </summary>
        <img src={signPhoto} alt={t('clarify.imageAlt')} className="w-full border-t border-paper-300" />
      </details>

      <div className="mt-6 flex flex-col gap-2">
        {can_park_now ? (
          <>
            {/* First-ever scan: reconnect the evidence-chain value at the one
                moment "Save" becomes actionable, so it doesn't read as
                optional busywork next to "Scan another". */}
            {isFirstSave && (
              <p className="text-xs text-center leading-relaxed mb-1" style={{ color: '#A9CFBE' }}>
                {t('result.firstSaveValue')}
              </p>
            )}
            <Button
              onClick={logSession}
              disabled={saveBlocked}
              className="disabled:cursor-not-allowed disabled:shadow-none"
            >
              {blockedByPermitGate
                ? t('result.logCtaBlockedPermit')
                : blockedByPermitZoneGate
                  ? t('result.logCtaBlockedPermitZone')
                  : blockedByPayGate
                    ? t('result.logCtaBlocked')
                    : t('result.logCta')}
            </Button>
          </>
        ) : (
          /* Can't-park override — an AI misread that wrongly says "can't park"
             shouldn't strand the driver with no recourse. Offer to log the
             spot as evidence of a reasonable decision rather than overruling
             them silently. Routes to the same logger as the can-park save. */
          <Card as="div" pad="sm" className="mb-1">
            <p className="text-sm text-ink-700 leading-relaxed mb-3">
              {t('result.cantParkOverride')}
            </p>
            <button
              onClick={logSession}
              className="w-full bg-paper-200 hover:bg-paper-300 text-ink-900 font-medium py-2.5 rounded-xl transition-colors"
            >
              {t('result.cantParkOverrideCta')}
            </button>
          </Card>
        )}
        {onScanAnother && (
          <button
            onClick={onScanAnother}
            className="bg-paper-200 hover:bg-paper-300 text-ink-900 font-medium py-3 rounded-xl transition-colors"
          >
            {t('result.scanAnother')}
          </button>
        )}
      </div>
    </div>
  )
}
