// Record and replay for the AI routes, so the suite can read signs and
// notices on the live site without paying for a model call on every run.
//
// The app sends POST /sign-translate, /read-notice or /draft-appeal, gets
// 202 { job_id } and polls GET <route>/status/{job_id} until the job is
// done (postJsonAndPoll in src/lib/api.ts). A re-check (a /sign-translate
// body with prior_rules) answers at once with the result instead.
//
// Replay answers the same way production does. A recorded fresh read,
// notice read or appeal draft is a job: the POST gets 202 and a job id, and
// the app's first poll gets { status: 'done', result } (or, for a recorded
// job error, { status: 'error' }). A re-check's result answers its POST at
// once. So every replayed read goes through the app's polling, and the app
// shows exactly what it showed when the answer was recorded. holdJobs keeps
// replayed jobs pending for a while, as a real read takes seconds.
//
// Recordings live in e2e/recordings/<kind>/<name>.json. The kind comes from
// the request (sign-translate, sign-refresh, read-notice, draft-appeal);
// the name comes from the test (ai.use('parking-sign')).
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Request, Response, Route } from '@playwright/test'
import type { E2EMode } from './env'
import type { Problems } from './safety'

export type AiKind = 'sign-translate' | 'sign-refresh' | 'read-notice' | 'draft-appeal'
export const AI_KINDS: readonly AiKind[] = ['sign-translate', 'sign-refresh', 'read-notice', 'draft-appeal']

/** The route, and the job id when the request is a status poll. */
const AI_PATH_RE = /\/(sign-translate|read-notice|draft-appeal)(?:\/status\/([^/]+))?$/

/** A recording name: letters, digits, dot, dash and underscore. It becomes a file name. */
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i

export const RECORDING_FORMAT = 'parkproof-e2e-recording-v1'

/** What the request asked, kept with the recording so a mismatched replay is caught. */
export interface RequestSummary {
  media_type?: string | null
  image_kb?: number | null
  has_coords?: boolean
  /** The saved permits the app sent: they change the answer. */
  user_permits?: Array<{ type: string; area?: string }> | null
  parking_state?: string | null
  prior_chosen_label?: string | null
  prior_sign_status?: string | null
  prior_rules_sha256?: string | null
  /** draft-appeal: the letter was drafted with a record. */
  has_session?: boolean
}

export interface Recording {
  format: typeof RECORDING_FORMAT
  kind: AiKind
  name: string
  /** When the answer came back. Replay shifts sign answers' times by the time since. */
  recorded_at: string
  base_url: string
  request: RequestSummary
  /**
   * result: the job finished, or a re-check answered at once.
   * job-error: the job finished with an ERR code (ERR_NOT_A_NOTICE...).
   * http-error: the POST itself was refused with a 400 and an ERR code.
   */
  outcome: 'result' | 'job-error' | 'http-error'
  result?: unknown
  error?: string | null
  http?: { status: number; body: unknown }
}

export interface AiCall {
  kind: AiKind
  /** The recording name the test gave (ai.use), in every mode; null when it gave none. */
  name: string | null
  /** replay: from a recording. recorded: went to the AI and was saved. live: went to the AI, not saved. blocked: stopped. */
  source: 'replay' | 'recorded' | 'live' | 'blocked'
  url: string
  at: string
}

/**
 * An answer the app got from an AI route, whichever mode gave it: a
 * replayed recording (sign answers with their times moved, as the app saw
 * them), a call being recorded, or a live call. `result` is the finished
 * answer (a sign reading, the notice's fields, the appeal draft); `error`
 * the ERR code a job or the route ended with instead.
 */
export interface AiAnswer {
  kind: AiKind
  result?: Record<string, unknown>
  error?: string | null
  at: string
}

/** The request kind: the route, and for /sign-translate whether it's a re-check. */
export function kindOf(routeName: string, body: Record<string, unknown> | null): AiKind {
  if (routeName === 'sign-translate') return body && 'prior_rules' in body ? 'sign-refresh' : 'sign-translate'
  return routeName as AiKind
}

function permitsOf(body: Record<string, unknown>): RequestSummary['user_permits'] {
  const permits = body.user_permits
  if (!Array.isArray(permits)) return null
  return permits
    .map((p) => {
      const o = (p ?? {}) as { type?: unknown; area?: unknown }
      return typeof o.area === 'string' ? { type: String(o.type), area: o.area } : { type: String(o.type) }
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}

const kb = (b64: unknown) => (typeof b64 === 'string' ? Math.round((b64.length * 3) / 4 / 1024) : null)

export function summarize(kind: AiKind, body: Record<string, unknown>): RequestSummary {
  switch (kind) {
    case 'sign-translate':
      return {
        media_type: (body.media_type as string) ?? null,
        image_kb: kb(body.image_base64),
        has_coords: typeof body.lat === 'number' && typeof body.lng === 'number',
        user_permits: permitsOf(body),
        parking_state: (body.parking_state as string) ?? null,
      }
    case 'sign-refresh':
      return {
        has_coords: typeof body.lat === 'number' && typeof body.lng === 'number',
        user_permits: permitsOf(body),
        parking_state: (body.parking_state as string) ?? null,
        prior_chosen_label: (body.prior_chosen_label as string) ?? null,
        prior_sign_status: (body.prior_sign_status as string) ?? null,
        prior_rules_sha256:
          typeof body.prior_rules === 'string' ? createHash('sha256').update(body.prior_rules).digest('hex').slice(0, 16) : null,
      }
    case 'read-notice':
      return { media_type: (body.media_type as string) ?? null, image_kb: kb(body.image_base64) }
    case 'draft-appeal':
      return {
        media_type: (body.ticket_media_type as string) ?? null,
        image_kb: kb(body.ticket_image_base64),
        has_session: !!body.session,
      }
  }
}

/**
 * The parts of a request that change the answer and that a test controls.
 * A replay whose request differs in one of these is refused: the recording
 * would be the answer to a different question. (Coordinates and the
 * parking state are left out: they depend on how fast the phone's location
 * arrives, not on the test.)
 */
export function summaryMismatch(kind: AiKind, recorded: RequestSummary, now: RequestSummary): string | null {
  const fields: Array<keyof RequestSummary> =
    kind === 'sign-translate'
      ? ['user_permits']
      : kind === 'sign-refresh'
        ? ['user_permits', 'prior_chosen_label']
        : kind === 'draft-appeal'
          ? ['has_session']
          : []
  for (const field of fields) {
    const a = JSON.stringify(recorded[field] ?? null)
    const b = JSON.stringify(now[field] ?? null)
    if (a !== b) return `${field} was ${a} when recorded and is ${b} now`
  }
  return null
}

// ─── Time shifting ─────────────────────────────────────────────────────────

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/
const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/**
 * The same instant moved by `deltaMs`, written the way the original was:
 * the same offset, and seconds and fractions only when it had them. Any
 * string that isn't an ISO date-time with an offset comes back unchanged.
 */
export function shiftIso(value: string, deltaMs: number): string {
  const m = ISO_RE.exec(value)
  if (!m) return value
  const [, y, mo, d, h, mi, s, frac, offset] = m
  const fracMs = frac ? Math.round(Number(`0${frac}`) * 1000) : 0
  // The wall time in the original's fixed offset, held in UTC fields.
  const wall = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, s ? +s : 0, fracMs) + deltaMs)
  let out = `${pad(wall.getUTCFullYear(), 4)}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`
  if (s !== undefined) {
    out += `:${pad(wall.getUTCSeconds())}`
    if (frac) out += `.${pad(wall.getUTCMilliseconds(), 3)}`.slice(0, frac.length)
  }
  return out + offset
}

/** Every ISO date-time with an offset in a JSON value, moved by `deltaMs`. */
export function shiftTimes<T>(value: T, deltaMs: number): T {
  if (typeof value === 'string') return shiftIso(value, deltaMs) as T
  if (Array.isArray(value)) return value.map((v) => shiftTimes(v, deltaMs)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = shiftTimes(v, deltaMs)
    return out as T
  }
  return value
}

/** Sign answers carry times relative to the read ("until 3:15 pm"); notices and letters carry printed facts. */
const SHIFTED_KINDS: ReadonlySet<AiKind> = new Set(['sign-translate', 'sign-refresh'])

// ─── The router ────────────────────────────────────────────────────────────

/**
 * A job the router is following: one it is recording, or a replayed one
 * (a result or a job error), answered once `readyAt` has passed.
 */
type Job =
  | { type: 'recording'; kind: AiKind; name: string; request: RequestSummary }
  | { type: 'replayed'; recording: Recording; readyAt: number }

export interface AiRouterOptions {
  mode: E2EMode
  recordingsDir: string
  baseUrl: string
  problems: Problems
  /**
   * Replay sign answers with their times moved by the time since they were
   * recorded, so "until" stays as far ahead as it was. Default true.
   */
  shiftTimes?: boolean
}

const LOCK_STALE_MS = 5 * 60_000
const LOCK_WAIT_MS = 3 * 60_000

export class AiRouter {
  readonly mode: E2EMode
  /** Every AI request this test made, in order. */
  readonly calls: AiCall[] = []
  /**
   * Every answer the app got from the AI routes, in order, in every mode
   * (see AiAnswer). Read it with lastResult(kind): a test that checks the
   * screen against what the AI said then works on a replay and on the
   * live AI alike, where a recording's own words would only fit a replay.
   */
  readonly answers: AiAnswer[] = []
  /** Replay sign answers with shifted times (see AiRouterOptions). A test may turn it off. */
  shiftTimes: boolean

  private readonly dir: string
  private readonly baseUrl: string
  private readonly problems: Problems
  private readonly names = new Map<AiKind | '*', string>()
  private readonly holds = new Map<AiKind | '*', number>()
  private readonly jobs = new Map<string, Job>()
  private readonly heldLocks = new Set<string>()
  private readonly waiters = new Set<{ kind: AiKind | null; resolve: (call: AiCall) => void }>()
  private readonly answerWaiters = new Set<{ kind: AiKind; resolve: (answer: AiAnswer) => void }>()
  private readonly reading = new Set<Promise<void>>()

  constructor(options: AiRouterOptions) {
    this.mode = options.mode
    this.dir = options.recordingsDir
    this.baseUrl = options.baseUrl
    this.problems = options.problems
    this.shiftTimes = options.shiftTimes ?? true
  }

  /**
   * The recording the next AI calls use: for every kind, or for one kind.
   * It stays until it's changed. A sign read and a later re-check under one
   * name are two recordings (sign-translate/<name>, sign-refresh/<name>).
   * Give a new name to anything that changes the answer: another photo,
   * other saved permits, another clarify choice.
   */
  use(name: string, kind?: AiKind): void {
    if (!NAME_RE.test(name)) {
      throw new Error(`Recording name "${name}": use letters, digits, ".", "-" and "_" (at most 80)`)
    }
    if (kind !== undefined && !AI_KINDS.includes(kind)) throw new Error(`Unknown AI kind "${kind}"`)
    this.names.set(kind ?? '*', name)
  }

  /**
   * Keep replayed jobs pending for `ms` after the app sends them (for every
   * kind, or for one), as a real read takes seconds: the app's polls get
   * { status: 'pending' } until then. The default, 0, answers on the first
   * poll. A re-check is no job, and answers at once whatever this says.
   */
  holdJobs(ms: number, kind?: AiKind): void {
    if (!Number.isFinite(ms) || ms < 0) throw new Error(`holdJobs(${ms}): give a time in ms, 0 or more`)
    if (kind !== undefined && !AI_KINDS.includes(kind)) throw new Error(`Unknown AI kind "${kind}"`)
    this.holds.set(kind ?? '*', ms)
  }

  /** The file a recording lives in. */
  recordingPath(kind: AiKind, name: string): string {
    return path.join(this.dir, kind, `${name}.json`)
  }

  hasRecording(kind: AiKind, name: string): boolean {
    return existsSync(this.recordingPath(kind, name))
  }

  /** A recording as saved, or null. */
  readRecording(kind: AiKind, name: string): Recording | null {
    const file = this.recordingPath(kind, name)
    if (!existsSync(file)) return null
    return JSON.parse(readFileSync(file, 'utf8')) as Recording
  }

  /** Resolves with the next AI call of `kind` (any kind when omitted) made from now on. */
  nextCall(kind?: AiKind): Promise<AiCall> {
    return new Promise((resolve) => {
      this.waiters.add({ kind: kind ?? null, resolve })
    })
  }

  /**
   * The latest answer of `kind` the app got (see AiAnswer), once every
   * answer already on its way has been read. When there is none yet, waits
   * up to `timeout` for one.
   */
  async lastAnswer(kind: AiKind, timeout = 15_000): Promise<AiAnswer> {
    await Promise.allSettled([...this.reading])
    const found = [...this.answers].reverse().find((answer) => answer.kind === kind)
    if (found) return found
    let entry: { kind: AiKind; resolve: (answer: AiAnswer) => void } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<AiAnswer>((resolve, reject) => {
        entry = { kind, resolve }
        this.answerWaiters.add(entry)
        timer = setTimeout(
          () => reject(new Error(`The app got no ${kind} answer within ${Math.round(timeout / 1000)} s`)),
          timeout,
        )
      })
    } finally {
      if (entry) this.answerWaiters.delete(entry)
      if (timer) clearTimeout(timer)
    }
  }

  /** The latest finished answer of `kind` the app got (a sign reading, a notice's fields, an appeal draft). Throws when it was an error. */
  async lastResult<T = Record<string, unknown>>(kind: AiKind, timeout?: number): Promise<T> {
    const answer = await this.lastAnswer(kind, timeout)
    if (answer.result === undefined) throw new Error(`The last ${kind} answer was an error (${answer.error ?? 'no code'}), not a result`)
    return answer.result as T
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route(
      (url) => AI_PATH_RE.test(url.pathname),
      (route) => this.handle(route),
    )
    // What the app got back, in every mode: replays and recordings pass
    // through the route above, live calls don't, and the browser sees both.
    context.on('response', (response) => this.noteAnswer(response))
  }

  /** Keep the answer an AI route gave the app: a finished job, a re-check, a replay, or an error. */
  private noteAnswer(response: Response): void {
    let pathname: string
    try {
      pathname = new URL(response.url()).pathname
    } catch {
      return
    }
    const match = AI_PATH_RE.exec(pathname)
    if (!match) return
    const [, routeName, jobId] = match
    const request = response.request()
    if (request.method() !== (jobId === undefined ? 'POST' : 'GET')) return
    let kind: AiKind
    if (jobId === undefined) {
      let body: Record<string, unknown> | null
      try {
        body = request.postDataJSON() as Record<string, unknown> | null
      } catch {
        body = null
      }
      kind = kindOf(routeName, body)
    } else {
      // Only a fresh sign read runs as a job; a re-check answers at once.
      kind = routeName as AiKind
    }
    const status = response.status()
    const reading = response
      .json()
      .then((json: unknown) => {
        if (!json || typeof json !== 'object' || Array.isArray(json)) return
        const body = json as Record<string, unknown>
        if (jobId === undefined) {
          if (typeof body.job_id === 'string') return // 202: the answer comes with a poll
          if (status >= 200 && status < 300) this.keepAnswer({ kind, result: body })
          else if (status === 400 && typeof body.error === 'string') this.keepAnswer({ kind, error: body.error })
        } else if (body.status === 'done' && body.result && typeof body.result === 'object') {
          this.keepAnswer({ kind, result: body.result as Record<string, unknown> })
        } else if (body.status === 'error') {
          this.keepAnswer({ kind, error: typeof body.error === 'string' ? body.error : null })
        }
      })
      .catch(() => {
        // A body the browser couldn't keep (the page went away): nothing to note.
      })
    this.reading.add(reading)
    void reading.finally(() => this.reading.delete(reading))
  }

  private keepAnswer(answer: Omit<AiAnswer, 'at'>): void {
    const kept: AiAnswer = { ...answer, at: new Date().toISOString() }
    this.answers.push(kept)
    for (const waiter of [...this.answerWaiters]) {
      if (waiter.kind === kept.kind) {
        this.answerWaiters.delete(waiter)
        waiter.resolve(kept)
      }
    }
  }

  /** Release any recording lock this test still holds (a job that never finished). */
  dispose(): void {
    for (const key of this.heldLocks) this.releaseLock(key)
  }

  // ── Routing ──

  private async handle(route: Route): Promise<void> {
    const request = route.request()
    const match = AI_PATH_RE.exec(new URL(request.url()).pathname)
    if (!match) return route.fallback()
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders(request, true) })
    }
    const [, routeName, jobId] = match
    try {
      if (jobId !== undefined) {
        if (request.method() !== 'GET') return route.fallback()
        return await this.handleStatus(route, decodeURIComponent(jobId))
      }
      if (request.method() !== 'POST') return route.fallback()
      return await this.handleEnqueue(route, routeName)
    } catch (err) {
      this.problems.add(`The AI router failed on ${request.method()} ${request.url()}: ${(err as Error).message}`)
      return route.abort('failed').catch(() => {})
    }
  }

  private async handleEnqueue(route: Route, routeName: string): Promise<void> {
    const request = route.request()
    let body: Record<string, unknown> | null
    try {
      body = request.postDataJSON() as Record<string, unknown> | null
    } catch {
      body = null
    }
    const kind = kindOf(routeName, body)
    const name = this.names.get(kind) ?? this.names.get('*') ?? null

    if (this.mode === 'live') {
      // Logged under the name the test gave, so ai.calls reads the same in every mode.
      this.logCall(kind, name, 'live', request.url())
      return route.continue()
    }

    if (!name) {
      this.logCall(kind, null, 'blocked', request.url())
      this.problems.add(
        `An AI call (${kind}) went out with no recording name. Call ai.use('<name>') before the step that sends it ` +
          `(app.scanSign does it for you). The call was stopped.`,
      )
      return route.abort('blockedbyclient')
    }
    const summary = summarize(kind, body ?? {})

    const recording = this.readRecording(kind, name)
    if (recording) return this.replay(route, recording, summary)

    if (this.mode === 'replay') {
      this.logCall(kind, name, 'blocked', request.url())
      this.problems.add(
        `No recording at ${this.relative(this.recordingPath(kind, name))}. Make it once with ` +
          `"npm run e2e:record -- <this spec>" (one real AI call, which costs money). The call was stopped.`,
      )
      return route.abort('blockedbyclient')
    }

    // Record mode, and no recording yet. Only one worker records a name:
    // another one waits for its file and replays it.
    const lock = await this.acquireLock(kind, name)
    if (lock === 'recorded') {
      const made = this.readRecording(kind, name)
      if (made) return this.replay(route, made, summary)
    }
    if (lock !== 'held') {
      this.logCall(kind, name, 'blocked', request.url())
      this.problems.add(`Gave up waiting for another worker to record ${kind}/${name}. If no run is recording it, delete ${this.relative(this.lockPath(kind, name))}.`)
      return route.abort('blockedbyclient')
    }

    let response
    try {
      response = await route.fetch({ timeout: 90_000 })
    } catch (err) {
      this.releaseLock(this.lockKey(kind, name))
      throw err
    }
    const text = await response.text()
    const json = parseJson(text)
    const status = response.status()
    this.logCall(kind, name, 'recorded', request.url())
    if (json && typeof json.job_id === 'string' && response.ok()) {
      // The job runs; the polls below finish the recording.
      this.jobs.set(json.job_id, { type: 'recording', kind, name, request: summary })
    } else if (response.ok() && json) {
      this.save({ kind, name, request: summary, outcome: 'result', result: json })
    } else if (status === 400 && json && typeof json.error === 'string' && json.error.startsWith('ERR_')) {
      this.save({ kind, name, request: summary, outcome: 'http-error', http: { status, body: json } })
    } else {
      // 429, a 5xx or something unexpected: not an answer to keep.
      this.releaseLock(this.lockKey(kind, name))
    }
    return route.fulfill({ response, body: text })
  }

  private async handleStatus(route: Route, jobId: string): Promise<void> {
    const request = route.request()
    const job = this.jobs.get(jobId)
    if (!job) return route.continue()

    if (job.type === 'replayed') {
      // Production's status answer: { job_id, status, result, error } (handleJobStatus in lambda/index.js).
      let answer: Record<string, unknown>
      if (Date.now() < job.readyAt) {
        answer = { job_id: jobId, status: 'pending', result: null, error: null }
      } else {
        this.jobs.delete(jobId)
        answer =
          job.recording.outcome === 'result'
            ? { job_id: jobId, status: 'done', result: this.replayedResult(job.recording), error: null }
            : { job_id: jobId, status: 'error', result: null, error: job.recording.error ?? null }
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders(request),
        body: JSON.stringify(answer),
      })
    }

    const response = await route.fetch({ timeout: 30_000 })
    const text = await response.text()
    const json = parseJson(text)
    if (response.ok() && json) {
      if (json.status === 'done' && json.result) {
        this.save({ kind: job.kind, name: job.name, request: job.request, outcome: 'result', result: json.result })
        this.jobs.delete(jobId)
      } else if (json.status === 'error') {
        // A job that ran out of time says nothing about the photo: not kept.
        if (json.error === 'JOB_TIMED_OUT') this.releaseLock(this.lockKey(job.kind, job.name))
        else {
          this.save({
            kind: job.kind,
            name: job.name,
            request: job.request,
            outcome: 'job-error',
            error: typeof json.error === 'string' ? json.error : null,
          })
        }
        this.jobs.delete(jobId)
      }
    }
    return route.fulfill({ response, body: text })
  }

  private async replay(route: Route, recording: Recording, summary: RequestSummary): Promise<void> {
    const request = route.request()
    const { kind, name } = recording
    const mismatch = summaryMismatch(kind, recording.request ?? {}, summary)
    if (mismatch) {
      this.logCall(kind, name, 'blocked', request.url())
      this.problems.add(
        `Recording ${kind}/${name} answers a different request: ${mismatch}. Give this request its own name ` +
          `with ai.use('<new name>'). The call was stopped.`,
      )
      return route.abort('blockedbyclient')
    }
    this.logCall(kind, name, 'replay', request.url())
    const headers = corsHeaders(request)
    if (recording.outcome === 'http-error') {
      return route.fulfill({
        status: recording.http?.status ?? 400,
        contentType: 'application/json',
        headers,
        body: JSON.stringify(recording.http?.body ?? {}),
      })
    }
    if (recording.outcome === 'result' && kind === 'sign-refresh') {
      // A re-check is no job: production answers its POST with the result.
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(this.replayedResult(recording)) })
    }
    // A fresh read, a notice read or an appeal draft runs as a job, as in
    // production: 202 and a job id now, the answer on a poll (handleStatus).
    // The id never names a real job: a poll that reached production would be "not found".
    const jobId = `e2e-replay-${randomUUID()}`
    const hold = this.holds.get(kind) ?? this.holds.get('*') ?? 0
    this.jobs.set(jobId, { type: 'replayed', recording, readyAt: Date.now() + hold })
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      headers,
      body: JSON.stringify({ job_id: jobId, status: 'pending' }),
    })
  }

  /**
   * A recording's result as the app gets it now: a sign answer's times moved
   * forward by the time since it was recorded (in whole minutes), so "until"
   * stays as far ahead as it was. Notices and letters carry printed facts.
   */
  private replayedResult(recording: Recording): unknown {
    if (!this.shiftTimes || !SHIFTED_KINDS.has(recording.kind)) return recording.result
    const minute = 60_000
    const delta = Math.round((Date.now() - Date.parse(recording.recorded_at)) / minute) * minute
    return shiftTimes(recording.result, delta)
  }

  // ── Recordings and locks ──

  private save(entry: Omit<Recording, 'format' | 'recorded_at' | 'base_url'>): void {
    const recording: Recording = {
      format: RECORDING_FORMAT,
      kind: entry.kind,
      name: entry.name,
      recorded_at: new Date().toISOString(),
      base_url: this.baseUrl,
      request: entry.request,
      outcome: entry.outcome,
      ...(entry.result !== undefined ? { result: entry.result } : {}),
      ...(entry.error !== undefined ? { error: entry.error } : {}),
      ...(entry.http !== undefined ? { http: entry.http } : {}),
    }
    const file = this.recordingPath(entry.kind, entry.name)
    mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(recording, null, 2) + '\n')
    renameSync(temp, file)
    this.releaseLock(this.lockKey(entry.kind, entry.name))
  }

  private lockKey(kind: AiKind, name: string): string {
    return `${kind}/${name}`
  }

  private lockPath(kind: AiKind, name: string): string {
    return `${this.recordingPath(kind, name)}.lock`
  }

  /** 'held' once this test may record; 'recorded' when another worker finished it meanwhile. */
  private async acquireLock(kind: AiKind, name: string): Promise<'held' | 'recorded' | 'timeout'> {
    const key = this.lockKey(kind, name)
    if (this.heldLocks.has(key)) return 'held'
    const file = this.lockPath(kind, name)
    mkdirSync(path.dirname(file), { recursive: true })
    const started = Date.now()
    while (Date.now() - started < LOCK_WAIT_MS) {
      if (this.hasRecording(kind, name)) return 'recorded'
      try {
        closeSync(openSync(file, 'wx'))
        this.heldLocks.add(key)
        return 'held'
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
      try {
        if (Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS) unlinkSync(file)
      } catch {
        // Gone already: try again.
      }
      await new Promise((r) => setTimeout(r, 1000))
    }
    return this.hasRecording(kind, name) ? 'recorded' : 'timeout'
  }

  private releaseLock(key: string): void {
    if (!this.heldLocks.delete(key)) return
    const [kind, name] = key.split('/') as [AiKind, string]
    try {
      unlinkSync(this.lockPath(kind, name))
    } catch {
      // Already gone.
    }
  }

  private relative(file: string): string {
    return path.relative(process.cwd(), file).split(path.sep).join('/')
  }

  private logCall(kind: AiKind, name: string | null, source: AiCall['source'], url: string): void {
    const call: AiCall = { kind, name, source, url, at: new Date().toISOString() }
    this.calls.push(call)
    for (const waiter of [...this.waiters]) {
      if (waiter.kind === null || waiter.kind === kind) {
        this.waiters.delete(waiter)
        waiter.resolve(call)
      }
    }
  }
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** CORS headers for an answer the browser didn't get from the API itself. */
function corsHeaders(request: Request, preflight = false): Record<string, string> {
  const origin = request.headers()['origin'] ?? '*'
  const headers: Record<string, string> = {
    'access-control-allow-origin': origin,
    vary: 'Origin',
    'x-parkproof-e2e': 'replay',
  }
  if (preflight) {
    headers['access-control-allow-methods'] = 'GET,POST,OPTIONS'
    headers['access-control-allow-headers'] = 'content-type,authorization'
    headers['access-control-max-age'] = '600'
  }
  return headers
}
