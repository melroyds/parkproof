// Types for the plain-JS Lambda handler so the Vite config can import it
// during dev without TS complaining about implicit `any`.

import type {
  AppLanguageCode,
  CheckedUserPermit,
  JurisdictionCode,
  ModelParkingRules,
  NormalizeContext,
  SignStatusName,
  UserPermitInput,
} from './sign-reading.js'

export type {
  AppLanguageCode,
  CheckedUserPermit,
  JurisdictionCode,
  ModelParkingRules,
  ModelRuleVariant,
  PermitExceptionShape,
  RecurringRestrictionShape,
  SignStatusName,
  UserPermitInput,
  UserPermitType,
} from './sign-reading.js'

/**
 * A /sign-translate body. Fresh mode sends `image_base64`; refresh mode
 * sends `prior_rules` (and the other `prior_*` fields) instead.
 */
export interface TranslateSignInput {
  image_base64?: string
  media_type?: string
  lat?: number
  lng?: number
  current_datetime?: string
  prior_rules?: string
  prior_observations?: Array<{ scope: string; items: string[] }>
  prior_chosen_label?: string
  /** Refresh mode echoes these three from the record (build spec T3). */
  prior_sign_status?: SignStatusName | null
  prior_sign_issues?: string[] | null
  prior_is_area_sign?: boolean | null
  /**
   * The user's saved permits, at most 3, each exactly `{ type, area? }`.
   * `area` at most 60 characters after trimming, with no control or bidi
   * characters. Anything else is a 400. Both modes.
   */
  user_permits?: UserPermitInput[] | null
  /** The state or territory the car is parked in. Both modes. */
  parking_state?: JurisdictionCode | null
  /**
   * The language the app is set to (audit F4), one of APP_LANGUAGES' codes.
   * The question, the position labels, the notes and the heads-up come back
   * in it; anything else, or nothing, means English. Never a 400. Both modes.
   */
  app_language?: string | null
}

/** Throws Error('ERR_...') codes, or SignInputError (status 400) for bad permits or state. */
export function translateSign(input: TranslateSignInput): Promise<ModelParkingRules>

/** The sign reader's system prompt (exported for prompt guard tests and the accuracy harness). */
export const SYSTEM_PROMPT: string
/**
 * The structured-output JSON schema sent with every sign reading: the
 * model's raw shape, kept small enough for the API to compile (flat
 * permit_exception_type and permit_exception_text, days and week_of_month
 * as strings). normalizeModelOutput maps it to ModelParkingRules.
 */
export const RESPONSE_SCHEMA: Record<string, unknown>
/** The structured-output JSON schema sent with every appeal draft. */
export const APPEAL_RESPONSE_SCHEMA: Record<string, unknown>
export function normalizeModelOutput(raw: unknown, context?: NormalizeContext): ModelParkingRules
export function validateTranslateExtras(body: unknown): {
  user_permits: CheckedUserPermit[]
  parking_state: JurisdictionCode | null
  app_language: AppLanguageCode
}

/**
 * For the accuracy harness only: wraps the model client translateSign
 * creates, to record requests and usage or to answer offline. Pass null to
 * restore the real client.
 */
export function setSignClientWrapper(wrap: ((client: unknown) => unknown) | null): void

interface LambdaEvent {
  body?: string | Record<string, unknown>
  requestContext?: {
    http?: { method?: string; path?: string }
    /**
     * API Gateway HTTP API JWT-authorizer claims, mirrored in dev by the
     * Vite middleware that decodes the bearer token without verification.
     * Production: API Gateway validates the JWT before invoking Lambda.
     */
    authorizer?: { jwt?: { claims?: Record<string, unknown> } }
  }
  httpMethod?: string
  rawPath?: string
}

interface LambdaResponse {
  statusCode: number
  headers: Record<string, string>
  body: string
}

export function handler(event: LambdaEvent): Promise<LambdaResponse>

/**
 * Overrides for /sign-session, used only by the local dev server and tests.
 * The Lambda dispatcher never passes them: production signs with KMS under
 * 'alias/parkproof-evidence-signing' and trusts only the published key.
 */
export interface SignSessionOptions {
  /** Returns the DER ECDSA P-256 signature over `message` (sha256 = `digest`). */
  signer?: (input: { digest: Uint8Array; message: Uint8Array }) => Uint8Array | Promise<Uint8Array>
  /** Written into the bundle's key_alias. */
  keyAlias?: string
  /** PEM public keys a parent link may be signed with. */
  parentPublicKeys?: string[]
}

export interface SignatureBundleShape {
  schema: string
  signed_at: string
  algorithm: string
  key_alias: string
  canonical_payload: string
  signature_base64: string
}

/** The published evidence-signing public key (public/parkproof-public-key.pem). */
export const PARKPROOF_PUBLIC_KEY_PEM: string

export function canonicalize(value: unknown): string
export function chainKeyHash(chain_key: string): string
export function buildEvidenceV1Payload(body: Record<string, unknown>, signed_at: string): Record<string, unknown>
export function buildEvidenceV2Payload(body: Record<string, unknown>, signed_at: string): Record<string, unknown>

/** Sign one link (v1, v2 or addendum). Throws AddendumValidationError (400) or Error (500). */
export function handleSignSession(event: LambdaEvent, options?: SignSessionOptions): Promise<SignatureBundleShape>

/** The /sign-session HTTP response: 200 bundle, 400 `{ error: code, field, detail }`, or 500. */
export function handleSignSessionRequest(event: LambdaEvent, options?: SignSessionOptions): Promise<LambdaResponse>

/**
 * The `session.evidence` object in a /draft-appeal body (build spec T1b),
 * built by src/lib/record-times.ts appealEvidence. Every time is
 * pre-formatted in the record's zone with the zone name.
 */
export interface AppealEvidenceInput {
  time_zone?: string
  arrival_phone?: string | null
  arrival_signed?: string | null
  arrival_signing?: 'signed' | 'dev_key' | 'pending' | 'rejected'
  expires?: string | null
  departure_tapped?: string | null
  departure_signed?: string | null
  departure_signing?: 'signed' | 'dev_key' | 'pending' | 'rejected' | 'none' | null
  location_source?: 'gps' | 'manual' | null
}

/** The `session` object in a /draft-appeal body. */
export interface AppealSessionInput {
  arrived_at?: string
  expires_at?: string | null
  location?: { lat: number; lng: number; address?: string | null; source?: string; accuracy_meters?: number } | null
  rules?: string
  observations?: Array<{ scope: string; items: string[] }>
  chosen_label?: string
  confidence?: string
  /** A record logged without a sign reading (T3: sent by appealSessionBody). */
  no_sign?: boolean
  /** What the reading made of the sign in the photo (T3); null when not recorded. */
  sign_status?: SignStatusName | null
  /** The reading's notes on the sign (T3); [] when none. */
  sign_issues?: string[]
  evidence?: AppealEvidenceInput | null
}

/**
 * A /draft-appeal body. `notice_date` ('YYYY-MM-DD') and `notice_time`
 * ('HH:MM') are the notice's date and time as the driver left them on the
 * notice screen. Each is optional, and ignored unless it is a real date or
 * time: the letter then takes it from the photo.
 */
export interface DraftAppealInput {
  ticket_image_base64?: string
  ticket_media_type?: string
  session?: AppealSessionInput | null
  notice_date?: string
  notice_time?: string
}

/** The appeal drafter's system prompt (exported for prompt guard tests). */
export const APPEAL_SYSTEM_PROMPT: string

/** An ISO time formatted as the client's formatInZone does (year and zone name), or null when it doesn't parse. */
export function appealZonedTime(value: unknown, timeZone: string): string | null

/** The record as labelled lines for the appeal drafter: phone-clock and server-clock times kept apart. */
export function buildAppealEvidenceText(session: AppealSessionInput): string

/** The notice's date and time for the appeal drafter, written out from a request's `notice_date` and `notice_time`, or null for neither. */
export function buildAppealNoticeWhenText(body: Pick<DraftAppealInput, 'notice_date' | 'notice_time'>): string | null

/** The line above the letter (`ticket_summary`): the model's own, or a short one with the driver's date and time when the model's has any other. */
export function appealSummary(summary: string, body: Pick<DraftAppealInput, 'notice_date' | 'notice_time'>): string

/** Draft an appeal letter (the async /draft-appeal worker). The body is a DraftAppealInput. */
export function handleDraftAppeal(event: LambdaEvent): Promise<unknown>

// ── Notice reader (build spec T8) ──

/** The async job kind for POST /read-notice and its status route. */
export const READ_NOTICE_KIND: 'read-notice'
/** The notice reader's output cap (no thinking). */
export const NOTICE_MAX_TOKENS: number

export type NoticeLegibility = 'clear' | 'partly_readable' | 'unreadable' | 'not_a_notice'
export const NOTICE_LEGIBILITY: readonly NoticeLegibility[]

/**
 * What /read-notice returns: what is printed on a parking infringement
 * notice, each text field a single line or null. There is no registration
 * field. `offence_datetime_local` is the model's 'YYYY-MM-DDTHH:MM' reading
 * (local wall-clock time, no offset), or null; the app re-reads the date
 * from `offence_date_raw` day first (src/lib/notice-match.ts).
 */
export interface NoticeFields {
  legibility: NoticeLegibility
  notice_number: string | null
  issuing_authority: string | null
  offence_date_raw: string | null
  offence_time_raw: string | null
  offence_datetime_local: string | null
  location_text: string | null
  offence_code: string | null
  offence_description: string | null
  amount: string | null
  due_date: string | null
}

/** The JSON schema the model's answer is held to. */
export const NOTICE_SCHEMA: {
  type: 'object'
  properties: Record<keyof NoticeFields, Record<string, unknown>>
  required: Array<keyof NoticeFields>
  additionalProperties: false
}
export const NOTICE_SYSTEM_PROMPT: string
/** Per-field caps for the text fields. A value over its cap is dropped, never cut short. */
export const NOTICE_TEXT_CAPS: Readonly<Record<Exclude<keyof NoticeFields, 'legibility' | 'offence_datetime_local'>, number>>

export interface ReadNoticeInput {
  image_base64: string
  media_type?: string
}

/** A /read-notice request refused before any work: HTTP 400 with the code as `message`. */
export class NoticeRequestError extends Error {
  statusCode: 400
  constructor(code: string)
}

/** The image of a /read-notice body. Throws NoticeRequestError (ERR_BAD_REQUEST, ERR_IMAGE_TOO_LARGE, ERR_IMAGE_TYPE). */
export function validateNoticeBody(body: unknown): { image_base64: string; media_type: string }

/** The model's answer reduced to exactly NoticeFields. */
export function normalizeNoticeOutput(raw: unknown): NoticeFields

/** Read one notice photo. Throws an Error whose message is an ERR code (ERR_NOT_A_NOTICE, ERR_NOTICE_UNREADABLE, ...). */
export function readNotice(body: ReadNoticeInput): Promise<NoticeFields>

/**
 * Run an async job kind synchronously for the local dev server: 200 with the
 * result, 400 `{ error: ERR_CODE }`, 404 for an unknown kind, or 500.
 */
export function runJobNow(
  kind: 'sign-translate' | 'draft-appeal' | 'read-notice' | string,
  rawBody: string | Record<string, unknown> | null | undefined,
): Promise<LambdaResponse>
