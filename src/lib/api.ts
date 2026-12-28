/**
 * Endpoint routing + retry layer.
 *
 * Two front-doors:
 *
 *  1. **CloudFront → Lambda Function URL (OAC, sigv4-signed)** for the SLOW
 *     anonymous routes (sign-translate, draft-appeal, sign-session, feedback).
 *     CloudFront sits at the same origin as the SPA, so requests to
 *     `www.parkproof.com.au/api/*` are same-origin (no CORS), and CloudFront
 *     forwards them sigv4-signed via OAC to a Lambda Function URL with
 *     AuthType=AWS_IAM. The CloudFront origin-response timeout is 60 seconds,
 *     bypassing API Gateway's hard 30-second cap — which is what was breaking
 *     complex multi-variant signs that took the model 30–50s to read. The
 *     Lambda's own 60s timeout is now the effective ceiling.
 *
 *  2. **API Gateway HTTP API (VITE_API_URL)** still fronts the 6 JWT-gated
 *     routes (`/sessions/*`, `/photos/*`, `/me/*`). 30s timeout is fine here
 *     — those calls are DDB queries + presigned-URL minting, all fast. The
 *     gateway also gives us the Cognito JWT authorizer for free, which
 *     CloudFront would require Lambda@Edge to replicate.
 *
 * In dev, both front-doors fall through to the Vite middleware at /api/*.
 *
 * `postJsonWithRetry` retains the single retry-on-5xx layer so any transient
 * gateway hiccup still produces a friendly localised message rather than the
 * raw HTTP detail. The new architecture should make 5xx essentially extinct
 * on the slow routes, but the safety net costs nothing.
 *
 * Earlier attempt note: I tried Lambda Function URL with AuthType=NONE +
 * a Principal:"*" resource policy. Persistent 403 in this account despite
 * no SCPs/RCPs/PAB visible — known AWS quirk. CloudFront OAC sidesteps it
 * entirely by signing requests server-side.
 */

const API_GATEWAY_URL = import.meta.env.VITE_API_URL as string | undefined

/**
 * Resolve the correct URL for a given endpoint.
 *
 * - VITE_API_URL set → API Gateway, with the last URL segment swapped for
 *   the target path (the env var is baked per-route by deploy.sh).
 * - VITE_API_URL unset → /api/<path> for the dev middleware.
 */
export function endpointUrl(path: string): string {
  if (API_GATEWAY_URL) {
    if (API_GATEWAY_URL.endsWith(path)) return API_GATEWAY_URL
    return API_GATEWAY_URL.replace(/\/[^/]*$/, path)
  }
  return `/api${path}`
}

/**
 * Custom error class so callers can branch on "the request never got a real
 * response" vs "the server returned an explicit error message". The App.tsx
 * error view renders the message directly to the user, so the .message field
 * is the user-facing string.
 */
export class ApiError extends Error {
  status: number
  isTimeout: boolean
  /** The server's ERR code when it gave one (ERR_SIGN_UNREADABLE and the like), else null. */
  code: string | null
  constructor(message: string, status: number, isTimeout: boolean, code: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.isTimeout = isTimeout
    this.code = code
  }
}

/** The ERR code in a server's error text, or null for anything else (a raw message, an empty body). */
function errCodeOf(raw: string | null | undefined): string | null {
  return typeof raw === 'string' && /^ERR_[A-Z_]+$/.test(raw) ? raw : null
}

/**
 * The codes that say the photo itself is the trouble: the sign in it can't
 * be read, or the file is too big or of the wrong kind. Sending the same
 * photo again would only fail again, and a read is paid, so the error
 * screen's Try again opens the camera for these. For anything else (an
 * outage, a timeout, the connection, a busy server) Try again sends the
 * same photo again (design audit F13).
 */
const PHOTO_PROBLEM_CODES = new Set(['ERR_SIGN_UNREADABLE', 'ERR_IMAGE_TOO_LARGE', 'ERR_IMAGE_TYPE'])

/** True when a failed sign reading failed because of its photo (see PHOTO_PROBLEM_CODES). */
export function isPhotoProblem(err: unknown): boolean {
  return err instanceof ApiError && err.code !== null && PHOTO_PROBLEM_CODES.has(err.code)
}

/**
 * Status codes that indicate the request didn't really fail in a way the
 * user could fix. Any 5xx falls in here — we retry once and surface a
 * friendly message rather than the raw HTTP detail. AWS API Gateway has
 * been observed returning 500 with body `{"message":"Service Unavailable"}`
 * when Lambda is slow OR when an integration upstream times out, so we
 * treat the whole 5xx range as transient. A second one in a row is a
 * timeout when it is a 504 (nothing answered in time) and an outage
 * otherwise: neither is the driver's photo (design audit F13).
 */
const TRANSIENT_STATUSES = new Set([500, 502, 503, 504, 529])
const TIMEOUT_STATUS = 504

/** An i18n key and its English fallback (identical to en.json). */
export type CopyKey = [key: string, fallback: string]

/**
 * Copy for a route whose failures shouldn't be described as a sign scan
 * (the defaults talk about reading signs and "your scan").
 */
export interface ErrorCopy {
  /** A second 504 in a row: nothing answered in time. Default: errors.heavyLoad. */
  timeout?: CopyKey
  /** A second 500, 502, 503 or 529 in a row: the server is failing. Default: errors.signOutage. */
  outage?: CopyKey
  /** A job past its deadline, or polling that ran out. Default: errors.heavyLoad. */
  heavyLoad?: CopyKey
  /** Per ERR code, in place of the shared ERROR_CODE_KEYS entry. */
  codes?: Readonly<Record<string, CopyKey>>
}

/** POST JSON with one automatic retry on transient failures. */
export async function postJsonWithRetry<T>(
  path: string,
  body: unknown,
  opts: { authHeader?: string; signal?: AbortSignal; copy?: ErrorCopy } = {},
): Promise<T> {
  const url = endpointUrl(path)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.authHeader) headers.Authorization = opts.authHeader

  let lastErr: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: opts.signal,
      })

      if (resp.ok) {
        return (await resp.json()) as T
      }

      // Transient → retry once
      if (TRANSIENT_STATUSES.has(resp.status) && attempt === 0) {
        await sleep(1500)
        continue
      }

      // Rate limited by the per-IP guard — surface a friendly localised message
      // rather than the raw "RATE_LIMITED" code. Not retried.
      if (resp.status === 429) {
        throw new ApiError(rateLimitedMessage(), 429, false)
      }

      // A second 5xx in a row: a timeout (504) or an outage (the rest),
      // never the photo's fault. It used to read "This sign took too long
      // ... Try a clearer photo" whatever had failed (design audit F13).
      if (TRANSIENT_STATUSES.has(resp.status)) {
        const timedOut = resp.status === TIMEOUT_STATUS
        const copy = timedOut ? opts.copy?.timeout : opts.copy?.outage
        throw new ApiError(
          copy ? tr(...copy) : timedOut ? heavyLoadMessage() : outageMessage(),
          resp.status,
          timedOut,
        )
      }

      // Permanent failure → throw with a useful message, and its ERR code
      const detail = await safeReadDetail(resp)
      throw new ApiError(friendlyErrorFor(detail, opts.copy?.codes), resp.status, false, errCodeOf(detail))
    } catch (err) {
      lastErr = err
      if (err instanceof ApiError) throw err
      // Network errors (TypeError on fetch) → also retry once
      if (attempt === 0) {
        await sleep(1500)
        continue
      }
      // Never surface a raw fetch/TypeError string ("Failed to fetch"). A true
      // offline state is detected separately in App.tsx (navigator.onLine).
      throw new ApiError(friendlyErrorFor(null), 0, false)
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unreachable')
}

/**
 * How long a job's status polls may go without an answer before the read is
 * given up. A poll gets no answer when its request fails (a dead spot, a
 * dropped connection, a phone gone offline) or when what comes back isn't
 * JSON (a captive portal's sign-in page, answered with a 200). Either way
 * the job runs on: the read is already paid for, and the job keeps its
 * result for 10 minutes, so sending the poll again costs nothing, while
 * giving up leaves the driver with Try again, a second paid read.
 *
 * 30 s is about 20 polls in a row at the poll's pace when each fails at
 * once: enough for the dead spots between a sign and the car (a lift, a
 * stairwell, a car park ramp, a cell handover), and well inside the 75 s
 * budget, so a phone that has lost its connection for good hears so sooner.
 * It is a time and not only a count because a request on a dead connection
 * can take many seconds to fail: a count alone would multiply that wait.
 * navigator.onLine doesn't change it: it stays true on a captive portal or
 * a Wi-Fi with no internet, and is false in a tunnel the phone leaves a few
 * seconds later, so it can't tell whether the next poll gets through.
 */
export const POLL_NO_ANSWER_LIMIT_MS = 30_000

/** What one status poll got. */
type PollAnswer =
  /** The request failed, or what came back isn't JSON: no answer from the status route. */
  | { kind: 'none' }
  /** A transient 5xx (see TRANSIENT_STATUSES): the route is there, keep polling. */
  | { kind: 'busy' }
  /** Any other error status, with the route's own JSON body. */
  | { kind: 'refused'; status: number; body: unknown }
  /** The job's status, as JSON. */
  | { kind: 'status'; body: unknown }

/** One GET of a job's status route. Never throws. */
async function pollStatus(url: string): Promise<PollAnswer> {
  let resp: Response
  try {
    resp = await fetch(url, { method: 'GET' })
  } catch {
    return { kind: 'none' }
  }
  // Status endpoint is also fronted by API Gateway; a transient blip on a
  // poll shouldn't fail the whole flow.
  if (!resp.ok && TRANSIENT_STATUSES.has(resp.status)) return { kind: 'busy' }
  let body: unknown
  try {
    body = JSON.parse(await resp.text())
  } catch {
    // Not JSON (the route answers in JSON, its errors too), or the
    // connection dropped while the body came.
    return { kind: 'none' }
  }
  return resp.ok ? { kind: 'status', body } : { kind: 'refused', status: resp.status, body }
}

/**
 * Async-polling helper. Some endpoints (sign-translate, draft-appeal) take
 * 30–50s on complex inputs — past API Gateway's hard 30s HTTP timeout. The
 * Lambda enqueues a job and returns 202 + job_id; we then poll the status
 * endpoint until the job finishes.
 *
 * Polling interval is intentionally aggressive (1500ms) because Claude
 * returns in a fairly tight window and a snappier user experience matters
 * more than the few extra DDB reads (cents per million).
 *
 * A poll that gets no answer (see POLL_NO_ANSWER_LIMIT_MS) is sent again at
 * the same pace, within the same budget. Once polls have had no answer for
 * that long, or the budget runs out while they have none, the read fails
 * with the generic retry line (errors.genericRetry), never the browser's
 * own words ("Failed to fetch", "Load failed").
 */
export async function postJsonAndPoll<T>(
  path: string,
  body: unknown,
  opts: { copy?: ErrorCopy } = {},
): Promise<T> {
  const copy = opts.copy
  const heavyLoad = () => (copy?.heavyLoad ? tr(...copy.heavyLoad) : heavyLoadMessage())
  // Step 1: enqueue the job. Returns 202 with { job_id }.
  type EnqueueResp = { job_id: string; status: string }
  const enqueueResp = await postJsonWithRetry<EnqueueResp>(path, body, { copy })
  if (!enqueueResp.job_id) {
    // If the server happened to return the result synchronously (e.g., the
    // refresh-mode path on /sign-translate), it isn't shaped like an enqueue
    // response — return as-is. The caller cast handles the type.
    return enqueueResp as unknown as T
  }

  // Step 2: poll the status endpoint until status is 'done' or 'error'.
  // Cap at ~70 seconds total (Lambda's own timeout is 60s) to avoid infinite
  // polling if the work somehow goes missing.
  const POLL_INTERVAL_MS = 1500
  const MAX_POLLS = 50 // 50 × 1500ms = 75s ceiling
  // Never the browser's own words for a failed request ("Failed to fetch").
  const noAnswer = () => new ApiError(friendlyErrorFor(null), 0, false)
  // When the first of the polls in a row with no answer was sent, or null
  // while the last poll had one.
  let noAnswerSince: number | null = null

  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    await sleep(POLL_INTERVAL_MS)
    const statusUrl = `${endpointUrl(path)}/status/${enqueueResp.job_id}`
    const sentAt = Date.now()
    const answer = await pollStatus(statusUrl)
    if (answer.kind === 'none') {
      // The job runs on and keeps its result: ask again, unless the polls
      // have had no answer for too long (POLL_NO_ANSWER_LIMIT_MS).
      noAnswerSince ??= sentAt
      if (Date.now() - noAnswerSince >= POLL_NO_ANSWER_LIMIT_MS) throw noAnswer()
      continue
    }
    noAnswerSince = null
    if (answer.kind === 'busy') continue
    if (answer.kind === 'refused') {
      const detail = errorDetailOf(answer.body)
      throw new ApiError(friendlyErrorFor(detail, copy?.codes), answer.status, false, errCodeOf(detail))
    }
    const payload = (answer.body ?? {}) as {
      status: 'pending' | 'done' | 'error'
      result: T | null
      error: string | null
    }
    if (payload.status === 'done' && payload.result) {
      return payload.result
    }
    if (payload.status === 'error') {
      // The server flips a dropped/stuck job to this code once it's past its
      // deadline — that's heavy-load / never-ran, NOT "your sign was too
      // complex". Map it to the honest message.
      if (payload.error === 'JOB_TIMED_OUT') {
        throw new ApiError(heavyLoad(), 504, true)
      }
      throw new ApiError(friendlyErrorFor(payload.error, copy?.codes), 500, false, errCodeOf(payload.error))
    }
    // 'pending' — keep polling
  }
  // The budget ran out while the polls had no answer: the connection, not
  // the server, as above.
  if (noAnswerSince !== null) throw noAnswer()
  // Exhausted the poll budget still 'pending'. The work didn't finish in time,
  // which under load is heavy-load, not a too-complex sign.
  throw new ApiError(heavyLoad(), 504, true)
}

/** The error text in a JSON error body: its `error`, else the whole body (as safeReadDetail gives it). */
function errorDetailOf(parsed: unknown): string {
  const error = (parsed as { error?: unknown } | null)?.error
  return typeof error === 'string' && error ? error : JSON.stringify(parsed)
}

async function safeReadDetail(resp: Response): Promise<string> {
  try {
    const parsed = await resp.json()
    return parsed.error || JSON.stringify(parsed)
  } catch {
    try {
      return await resp.text()
    } catch {
      return ''
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms))
}

/**
 * The outage line, for a second 500, 502, 503 or 529 in a row on a sign
 * reading: ParkProof can't read signs right now, and it isn't the photo.
 * Read through the i18n instance on globalThis (this module stays free of
 * React), with the English of en.json before it loads.
 */
function outageMessage(): string {
  return tr('errors.signOutage', "ParkProof can't read signs right now. It isn't your photo. Try again in a few minutes.")
}

/**
 * Localised "we're under heavy load" message: a job dropped or stuck, and
 * a second 504 in a row (a sign reading's timeout).
 */
function heavyLoadMessage(): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const i18n = (globalThis as any).__parkproof_i18n
  if (i18n && typeof i18n.t === 'function') {
    const m = i18n.t('errors.heavyLoad') as string
    if (m && m !== 'errors.heavyLoad') return m
  }
  return "ParkProof is busy right now and your scan didn't finish in time. Please wait a minute and try again."
}

/** Localised rate-limit message — surfaced on a 429 from the per-IP guard. */
function rateLimitedMessage(): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const i18n = (globalThis as any).__parkproof_i18n
  if (i18n && typeof i18n.t === 'function') {
    const m = i18n.t('errors.rateLimited') as string
    if (m && m !== 'errors.rateLimited') return m
  }
  return 'Too many requests from your connection. Please wait a minute, then try again.'
}

// Map a server error string to a friendly, localised message. Known error CODES
// (ERR_*) thrown by the Lambda resolve to specific i18n copy; ANY other string
// (a raw AWS/SDK/validation message, or an empty body) resolves to the generic
// retry line — so a raw system error can never become the user-facing body.
const ERROR_CODE_KEYS: Record<string, [string, string]> = {
  ERR_SIGN_UNREADABLE: ['errors.signUnreadable', "We couldn't read that sign clearly. Try a clearer, closer photo."],
  ERR_IMAGE_TOO_LARGE: ['errors.imageTooLarge', 'That photo is too large. Retake it a little smaller, or closer to the sign.'],
  ERR_IMAGE_TYPE: ['errors.imageType', "That image type isn't supported. Use a JPEG or PNG photo."],
  ERR_APPEAL_UNDRAFTABLE: ['errors.appealUndraftable', "We couldn't draft an appeal from that photo. Try a clearer photo of the notice."],
  // Reading a fine notice (/read-notice, build spec T8).
  ERR_NOTICE_UNREADABLE: [
    'errors.noticeUnreadable',
    "We couldn't read that notice. Try a clearer photo of the whole notice, flat and in good light.",
  ],
  ERR_NOT_A_NOTICE: [
    'errors.notANotice',
    "That photo doesn't look like a parking fine notice. Take a photo of the infringement notice itself.",
  ],
}
function tr(key: string, fallback: string): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const i18n = (globalThis as any).__parkproof_i18n
  if (i18n && typeof i18n.t === 'function') {
    const m = i18n.t(key) as string
    if (m && m !== key) return m
  }
  return fallback
}
export function friendlyErrorFor(raw: string | null | undefined, codes?: Readonly<Record<string, CopyKey>>): string {
  const own = raw && codes && Object.prototype.hasOwnProperty.call(codes, raw) ? codes[raw] : null
  if (own) return tr(...own)
  if (raw && ERROR_CODE_KEYS[raw]) {
    const [key, fallback] = ERROR_CODE_KEYS[raw]
    return tr(key, fallback)
  }
  return tr('errors.genericRetry', 'Something went wrong. Please try again in a moment.')
}
