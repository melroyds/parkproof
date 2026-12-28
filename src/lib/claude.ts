import type {
  AppealDraft,
  Jurisdiction,
  NoticeFields,
  ObservationGroup,
  ParkingRules,
  ParkingSession,
  SignStatus,
  UserPermitType,
} from '../types'
import { postJsonAndPoll, type ErrorCopy } from './api'
import i18n, { supportedLanguageFor } from './i18n'
import { appealEvidence, deviceRecordContext } from './record-times'
import { savedAnswerOf } from './saved-answer'
import { signIssuesOf, signStatusOf } from './sign-result'

/**
 * The language the app shows, as one of its 9 codes ('zh-CN' stays
 * 'zh-CN'), the same one <html lang> carries (applyDocumentLanguage). Every
 * sign reading sends it (design audit F4): the side question, its options,
 * the notes on what stops the sign being read and the heads-up come back
 * in it, while what describes the sign stays English. A server that doesn't
 * know the field, or the code, answers in English as before.
 */
function appLanguage(): string {
  return supportedLanguageFor(i18n.resolvedLanguage ?? i18n.language)
}

/**
 * What the sign reader may be told besides the photo (build spec T3 item 3;
 * T4 sends the driver's saved permits and the parking state). The server
 * rejects anything outside its contract with HTTP 400 (validateUserPermits
 * in lambda/sign-reading.js): at most 3 permits, each exactly
 * `{ type, area? }`, `area` at most 60 characters with no control
 * characters. Left out of the request when not given.
 */
export interface SignReaderExtras {
  user_permits?: Array<{ type: UserPermitType; area?: string | null }> | null
  parking_state?: Jurisdiction | null
}

function addExtras(body: Record<string, unknown>, extras: SignReaderExtras | undefined): void {
  if (!extras) return
  if (extras.user_permits && extras.user_permits.length > 0) {
    body.user_permits = extras.user_permits.map((p) => (p.area ? { type: p.type, area: p.area } : { type: p.type }))
  }
  if (extras.parking_state) body.parking_state = extras.parking_state
}

/**
 * Read a `dev_time` URL parameter and return it as an ISO 8601 string the
 * Lambda's `current_datetime` field will accept. Lets the user spoof "what
 * time is it?" for testing — e.g. visiting www.parkproof.com.au/?dev_time=
 * 2026-05-21T10:30 lets a meter-zone scan run as if it were Thursday morning,
 * even when the real wall-clock time is well outside any paid window.
 *
 * Returns undefined when no dev_time is set OR the value doesn't parse — the
 * Lambda then falls back to its own `new Date()`. The check is intentionally
 * loose; this is a debug shim, not a security boundary.
 *
 * Accepts:
 *   ?dev_time=2026-05-21T10:30          → assumed +10:00 / +11:00 (spot tz)
 *   ?dev_time=2026-05-21T10:30:00+10:00 → passed through as-is
 */
function readDevTimeFromUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    const raw = new URLSearchParams(window.location.search).get('dev_time')
    if (!raw) return undefined
    // If the user already supplied a timezone offset, pass through verbatim.
    if (/[+-]\d{2}:?\d{2}$/.test(raw) || raw.endsWith('Z')) return raw
    // Otherwise normalise common short forms to a parseable shape. The Lambda
    // resolves the proper offset from lat/lng anyway — supplying a naive
    // local time is fine and arguably more honest (the model uses it as
    // "what time it currently is in the parking spot's local timezone").
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/)
    if (m) {
      const [, y, mo, d, h, mi, s = '00'] = m
      // Append seconds + a placeholder offset; Lambda treats current_datetime
      // as a string label, not a Date — the offset is decorative for the
      // model. Use +10:00 (Melbourne winter / Brisbane year-round) as the
      // pragmatic default for an AU-focused app.
      return `${y}-${mo}-${d}T${h}:${mi}:${s}+10:00`
    }
    return raw // last-ditch: let the model parse whatever the user typed
  } catch {
    return undefined
  }
}

/**
 * Fresh sign translate from an image. Server-side this enqueues a job and
 * polls — see src/lib/api.ts for the async-job flow. Takes ~7-20s on
 * normal signs, up to ~50s on monstrous multi-variant signs (the kind
 * that previously hit API Gateway's 30s ceiling and 503'd).
 */
export async function translateSign(
  imageBase64: string,
  mediaType = 'image/jpeg',
  coords?: { lat: number; lng: number } | null,
  extras?: SignReaderExtras,
): Promise<ParkingRules> {
  const body: Record<string, unknown> = {
    image_base64: imageBase64,
    media_type: mediaType,
  }
  if (coords) {
    body.lat = coords.lat
    body.lng = coords.lng
  }
  addExtras(body, extras)
  body.app_language = appLanguage()
  const devTime = readDevTimeFromUrl()
  if (devTime) body.current_datetime = devTime
  return postJsonAndPoll<ParkingRules>('/sign-translate', body)
}

/**
 * Smart re-scan path. Skips the vision call entirely — sends the
 * previously-read sign rules to Claude and asks it to compute current-time
 * fields (can_park_now / until / duration_minutes) only. Roughly 3× faster
 * and 3–4× cheaper per scan vs the full translate path.
 *
 * Server-side this branches inside /sign-translate: if `prior_rules` is
 * present the Lambda runs it synchronously (fast enough to fit the 30s
 * gateway window), so the 202+poll flow degrades gracefully into a
 * normal sync response. `postJsonAndPoll` handles both shapes.
 */
export async function refreshInterpretation(
  prior: {
    rules: string
    observations: ObservationGroup[]
    chosen_label?: string
    /**
     * What the first reading saw (T3), echoed back by the server: a
     * re-check reads no photo, so it can't change them. Null or absent for
     * a record saved before T3 (not sent).
     */
    sign_status?: SignStatus | null
    sign_issues?: string[] | null
    is_area_sign?: boolean | null
  },
  coords?: { lat: number; lng: number } | null,
  extras?: SignReaderExtras,
): Promise<ParkingRules> {
  const body: Record<string, unknown> = {
    prior_rules: prior.rules,
    prior_observations: prior.observations,
  }
  if (prior.chosen_label) body.prior_chosen_label = prior.chosen_label
  if (prior.sign_status) {
    body.prior_sign_status = prior.sign_status
    body.prior_sign_issues = prior.sign_issues ?? []
  }
  if (typeof prior.is_area_sign === 'boolean') body.prior_is_area_sign = prior.is_area_sign
  if (coords) {
    body.lat = coords.lat
    body.lng = coords.lng
  }
  addExtras(body, extras)
  // A re-check's heads-up comes back in it too. The notes and the side are
  // the record's own, echoed as recorded.
  body.app_language = appLanguage()
  const devTime = readDevTimeFromUrl()
  if (devTime) body.current_datetime = devTime
  const fresh = await postJsonAndPoll<ParkingRules>('/sign-translate', body)
  // Marks the answer as a re-check for the feedback telemetry.
  return { ...fresh, is_refresh: true }
}

/**
 * The record as the appeal drafter receives it. `evidence` carries the
 * separately labelled times (build spec T1b): when the record was logged and
 * when I've left was tapped (phone clock), and when ParkProof's server signed
 * each part (server clock), each pre-formatted in the record's zone with the
 * zone name, plus `location_source` (gps or manual). The Lambda turns them
 * into labelled lines and never presents a phone time as signed.
 *
 * The expiry goes only with a record whose result screen told the driver
 * they could park (`saved_answer` 'can_park'). The Lambda puts it to the
 * model as "The sign reading said parking would end at", which is true only
 * then: after "Don't park here", after a permit condition's red line (its
 * until is the permit holders' time, which the card never showed), and on a
 * record that doesn't say what it was told (saved before the field, a
 * shared copy, a no-sign record), it is null, so the letter has no reading
 * that allowed parking to draw on. The saved answer itself never goes.
 */
export function appealSessionBody(session: ParkingSession, now: number = Date.now()) {
  const toldCanPark = savedAnswerOf(session) === 'can_park'
  const evidence = appealEvidence(session, deviceRecordContext(session.id, now))
  return {
    arrived_at: session.arrived_at,
    expires_at: toldCanPark ? session.expires_at : null,
    location: session.location,
    rules: session.rules,
    observations: session.observations,
    chosen_label: session.chosen_label,
    confidence: session.confidence,
    // T3: whether the sign could be read, and the record's no-sign state, so
    // the letter never quotes rules that weren't read or calls a sign clear
    // when the reading said part of it wasn't. Null and [] when not recorded.
    no_sign: session.no_sign === true,
    sign_status: signStatusOf(session),
    sign_issues: signIssuesOf(session),
    evidence: toldCanPark ? evidence : { ...evidence, expires: null },
  }
}

/**
 * The notice's date and time as the driver left them on the notice screen
 * (NoticeSnapshot): 'YYYY-MM-DD' and 'HH:MM', or '' when unknown.
 */
export interface NoticeWhen {
  date: string
  time: string
}

/**
 * Draft an appeal letter from a notice photo. The Lambda reads the photo
 * again, so `noticeWhen` carries what the driver may have corrected on the
 * notice screen: each value they left filled in goes along, and the letter
 * uses it as the notice's own. An appeal that didn't come through that
 * screen has none, and the letter's date and time come from the photo.
 */
export async function draftAppeal(
  ticketImageBase64: string,
  ticketMediaType: string,
  session: ParkingSession | null,
  noticeWhen?: NoticeWhen | null,
): Promise<AppealDraft> {
  // session is null on the standalone entry — a user who got a ticket but never
  // logged a ParkProof park for the spot. The Lambda drafts from the notice
  // alone and is instructed not to fabricate evidence the user doesn't have.
  const body: Record<string, unknown> = {
    ticket_image_base64: ticketImageBase64,
    ticket_media_type: ticketMediaType,
    session: session ? appealSessionBody(session) : null,
  }
  if (noticeWhen?.date) body.notice_date = noticeWhen.date
  if (noticeWhen?.time) body.notice_time = noticeWhen.time
  return postJsonAndPoll<AppealDraft>('/draft-appeal', body, { copy: APPEAL_ERROR_COPY })
}

/**
 * A second server error in a row on /draft-appeal: the generic line. The
 * shared defaults are the sign scan's ("ParkProof can't read signs right
 * now"), and before them a timeout told the driver to crop the sign's
 * photo. The English fallbacks match en.json.
 */
export const APPEAL_ERROR_COPY: ErrorCopy = {
  timeout: ['errors.genericRetry', 'Something went wrong. Please try again in a moment.'],
  outage: ['errors.genericRetry', 'Something went wrong. Please try again in a moment.'],
}

/**
 * Failures of /read-notice in the notice's own words: the shared defaults
 * talk about reading signs and "your scan". The English fallbacks match
 * en.json.
 */
export const NOTICE_ERROR_COPY: ErrorCopy = {
  timeout: ['errors.genericRetry', 'Something went wrong. Please try again in a moment.'],
  outage: ['errors.genericRetry', 'Something went wrong. Please try again in a moment.'],
  heavyLoad: [
    'errors.noticeHeavyLoad',
    "ParkProof is busy right now and couldn't finish reading the notice in time. Wait a minute and try again.",
  ],
  codes: {
    ERR_IMAGE_TOO_LARGE: ['errors.noticeImageTooLarge', 'That photo is too large. Try another photo of the notice.'],
  },
}

/**
 * Read a parking fine notice from a photo (build spec T8). Server-side this
 * is the /draft-appeal job pattern: 202 + job id, then polling
 * /read-notice/status/{job_id}, whose row is deleted once the result is
 * handed back. In dev the Vite proxy answers synchronously. Errors arrive
 * as ApiError with localised copy (ERR_NOT_A_NOTICE, ERR_NOTICE_UNREADABLE,
 * ERR_IMAGE_TOO_LARGE, ERR_IMAGE_TYPE map to their own messages; a timeout
 * or server error uses NOTICE_ERROR_COPY, never the sign scan's copy).
 */
export async function readNotice(imageBase64: string, mediaType = 'image/jpeg'): Promise<NoticeFields> {
  return postJsonAndPoll<NoticeFields>(
    '/read-notice',
    { image_base64: imageBase64, media_type: mediaType },
    { copy: NOTICE_ERROR_COPY },
  )
}
