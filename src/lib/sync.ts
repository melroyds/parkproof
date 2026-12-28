import type { ParkingSession, SignatureBundle } from '../types'
import { EVIDENCE_V2_SCHEMA, HEX64_RE } from '../../lambda/addendum-schema.js'
import { getIdToken } from './auth'
import { getSession, loadSessions, mergeCloudEvidence, scheduleRecordsChanged, updateSession } from './storage'
import { getPhotoBytes, putPhoto } from './photo-store'
import { hashDataUrlImage, sha256HexUtf8 } from './hash'
import {
  LEGACY_PHOTO_ROLES,
  legacyPhotoField,
  legacyPhotoValue,
  notifyPhotoSourceChanged,
  photoRefFor,
  type LegacyPhotoRole,
} from './session-photos'
import { cloudLacksEvidence, pulledRecord, sameEvidence, uploadableAddenda, uploadablePhotoRefs } from './evidence-merge'
import { hasPendingAddenda } from './evidence-chain'
import { enqueueSigning, markPulledRecords } from './signing'
import { createLimiter } from './concurrency'
import { removeRecordDeletedElsewhere } from './record-removal'
import { forgetPendingDeletes, notePendingDelete, pendingDeletes } from './pending-deletes'

/**
 * Local↔cloud sync layer.
 *
 * Model: localStorage stays as the source of truth for the current device.
 * The cloud is a mirror that allows multi-device coverage. The record's
 * evidence (its signed chain, end and photos) is merged, never overwritten:
 * the server merges every upload into the stored row (lambda/cloud-sync.js,
 * `mergeSessionRows`), and the first sync after sign-in merges the cloud
 * copy into this device's (`mergeEvidence`, src/lib/evidence-merge.ts).
 * Other fields: this device's copy wins here, and the last upload wins in
 * the cloud. A delete is the one exception: a record the driver deleted
 * leaves a tombstone on the server, and goes from every other device that
 * holds it at its next sync (see "Records deleted on another device"). A
 * delete made offline or signed out is kept until the server confirms it,
 * and sent by the next sync (see "Deletes the server hasn't confirmed").
 *
 * Photos come in two kinds:
 *   - legacy photos (`sign_photo` / `car_photo` / `ambient_photo` data URLs
 *     of records saved before the photo store): uploaded under per-role S3
 *     keys, and "hydrated" by /sessions/list with a fresh presigned URL;
 *   - photo refs (every PhotoRef in `photos`): bytes from the photo store,
 *     uploaded once under a content-addressed key, never hydrated. Missing
 *     bytes are fetched through /photos/materialize by sha256, re-hashed,
 *     and cached in the photo store only when they match.
 * A per-device, per-account set of upload markers records which photos
 * already reached S3, so nothing is uploaded twice.
 *
 * All cloud calls go through fetch directly — the Cognito SDK gives us the
 * JWT and we attach it as the Authorization header. API Gateway's JWT
 * authorizer validates server-side.
 */

function apiBase(): string {
  // Prefer the prod URL baked in at build time. Fall back to /api for local dev.
  const url = import.meta.env.VITE_API_URL as string | undefined
  if (!url) return '/api'
  // VITE_API_URL points at the /sign-translate endpoint; strip the trailing path
  // segment so we can append /sessions/upload etc.
  return url.replace(/\/[^/]*$/, '')
}

/**
 * Fired on `window` when a signed-in call finds the account deleted: the
 * signed-in routes refuse it with HTTP 410 and
 * `{"error":"ERR_ACCOUNT_DELETED"}`. Its detail (AccountDeletedDetail) says
 * which call and which account. The AuthProvider (auth-context.tsx) signs
 * this device out, so it stops syncing, and says the account was deleted.
 * It does the same whichever device ran the delete, this one included when
 * the answer to its Delete forever was lost, and it never clears the
 * records on this device. Never fired for a refusal from this tab's own
 * Delete forever while it runs (see "This tab's own Delete forever"), nor
 * while another account is signed in here (a late refusal for an account
 * this device has switched away from). With no one signed in it still
 * fires, so the notice can say why the device was signed out.
 */
export const ACCOUNT_DELETED_EVENT = 'parkproof:account-deleted'

/** What ACCOUNT_DELETED_EVENT carries. */
export interface AccountDeletedDetail {
  /** The refused call's route. */
  path: string
  /** The refused account (its Cognito sub), or null for a token without one. */
  account: string | null
}

// ─── This tab's own Delete forever ───────────────────────────────────────
// /me/delete writes its deletion marker before it deletes anything, so while
// it runs, this tab's own signed-in calls (a pull on return, a photo fetch)
// are refused with 410 too. Those refusals come from this tab's own delete,
// so they tell the app nothing: a refusal is the delete's own when its call
// went out before the delete ended and was answered after it started. The
// delete starts when deleteAccount does, before it waits for the uploads
// already running, since a call sent then, or just before, can still reach
// the server after the marker. If the delete fails, the server removes its
// marker before it answers: nothing is refused afterwards, and the device
// stays signed in for the retry. This window is kept in this tab's memory
// only, so another tab, or this one after a reload, takes a refusal like any
// other.
//
// The answer can be lost: the connection drops, the app is suspended, or
// API Gateway gives up after 30 s while the Lambda carries on. The server
// may then have deleted everything and kept its marker, while Account says
// the delete failed and that the records on this device are still here.
// The device stays signed in, and its next refused call signs it out like
// any other: its records stay, and the notice says only that the account was
// deleted. Nothing here sends /me/delete again or clears the device on its
// own: the driver may have saved records since that message, and only a
// Delete forever that answered, in Account, clears a device.

/** Signed-in calls going out and this tab's deletes ending, in the order they happen. */
let callSeq = 0

/** The last Delete forever this tab ran: the account, and where it ended in callSeq (null while it runs). */
let deleteWindow: { account: string | null; endedAt: number | null } | null = null

/** The Delete forever running now, which a second caller shares. */
let accountDeleteRun: Promise<void> | null = null

/**
 * True when a call for `account`, sent at `sentAt` and answered now, falls in
 * this tab's last Delete forever of that account: the delete is still
 * running, or it ended after the call went out.
 */
function inDeleteWindow(account: string | null, sentAt: number): boolean {
  const last = deleteWindow
  if (account === null || last === null || last.account !== account) return false
  return last.endedAt === null || sentAt < last.endedAt
}

/** The `error` of a JSON answer (read from a clone), or undefined. */
async function errorOf(res: Response): Promise<unknown> {
  try {
    return ((await res.clone().json()) as { error?: unknown } | null)?.error
  } catch {
    return undefined // not JSON
  }
}

/**
 * A signed-in call, with `token` (an upload's: see uploadOnce), or else the
 * current id token.
 */
async function authFetch(path: string, init: RequestInit = {}, token?: string): Promise<Response> {
  const sent = token ?? (await getIdToken())
  if (!sent) throw new Error('Not signed in')
  const account = tokenSubject(sent)
  // Where the call goes out in the order of events: a refusal of it is this
  // tab's own delete's when it went out before that delete ended.
  const sentAt = ++callSeq
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${sent}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(apiBase() + path, { ...init, headers })
  // Every signed-in call comes through here, so this one check covers them
  // all. The answer is read from a clone: the caller still reads it, and
  // fails on it, as before.
  if (res.status === 410 && (await errorOf(res)) === 'ERR_ACCOUNT_DELETED') {
    await tellAccountDeleted(path, account, sentAt)
  }
  return res
}

/**
 * A call for `account`, sent at `sentAt`, was refused because the account is
 * deleted: tell the app (ACCOUNT_DELETED_EVENT). Unless the refusal came from
 * this tab's own delete while it ran, or this device is signed in to another
 * account now: a refusal of one it has left (an upload's row, sent with the
 * token the upload started with) says nothing about the one signed in now,
 * and signing out would sign that one out.
 */
async function tellAccountDeleted(path: string, account: string | null, sentAt: number): Promise<void> {
  const current = tokenSubject(await getIdToken().catch(() => null))
  if (current !== null && current !== account) return
  if (inDeleteWindow(account, sentAt)) return
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  try {
    window.dispatchEvent(new CustomEvent<AccountDeletedDetail>(ACCOUNT_DELETED_EVENT, { detail: { path, account } }))
  } catch {
    /* a listener threw: the caller still gets its answer */
  }
}

async function expectJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text()
    let detail = text
    try {
      const json = JSON.parse(text)
      detail = json.error ?? text
    } catch {
      /* not JSON, use raw text */
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return (await res.json()) as T
}

/** True for what expectJson throws when a call was refused because the account was deleted (410 ERR_ACCOUNT_DELETED). */
function isAccountDeletedError(err: unknown): boolean {
  return err instanceof Error && err.message === 'API 410: ERR_ACCOUNT_DELETED'
}

/**
 * The `error` of an upload or a photo presign refused because the driver
 * deleted the record, on another device as a rule (409; ERR_RECORD_DELETED
 * in lambda/cloud-sync.js, which the browser never imports). Not an account
 * refusal: nothing signs out.
 */
export const RECORD_DELETED_ERROR = 'ERR_RECORD_DELETED'

/** True for what expectJson throws when a call was refused because the record was deleted (409 ERR_RECORD_DELETED). */
function isRecordDeletedError(err: unknown): boolean {
  return err instanceof Error && err.message === `API 409: ${RECORD_DELETED_ERROR}`
}

/** The Cognito `sub` in an id token (no signature check: only to scope device-local state). */
function tokenSubject(token: string | null): string | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { sub?: unknown }
    return typeof json.sub === 'string' && json.sub.length > 0 ? json.sub : null
  } catch {
    return null
  }
}

// ─── Delete tombstones ─────────────────────────────────────────────────────
// A fire-and-forget photo/metadata upload that is already in flight can land
// AFTER a /sessions/delete and resurrect the row the user just erased, and a
// /sessions/list that was answered before the delete reached the server
// still lists the row. Both are decided by the order of events, not by how
// long ago the delete was: a weak signal or a suspended app can hold a
// listing or an upload for minutes, so any fixed age would let one through.
//
// Every listing and every upload takes a number from one counter when it
// starts (`beginOperation`). A delete marks its tombstone when it starts,
// and notes the counter again when its request settles (answered or
// failed). An operation skips a deleted id when the delete hadn't settled
// before the operation started (`deletedSince`): either it is still in
// flight, or it settled later.
//
// An operation that starts just after the delete settled is still covered
// for a short grace (DELETE_SETTLE_GRACE_MS, by the clock). The server's
// answer to the delete doesn't mean every later read sees it: a request
// that failed here may still reach the server, and a read can lag a write.
// /sessions/list reads consistently now, but this side doesn't rely on it
// alone: a pulled-back record is uploaded again by the next full sync,
// which undoes the delete for good. After the grace, an operation sees the
// server's state, so a row listed then was put back by another device and
// is pulled as usual. A tombstone goes once its grace is over and no
// running operation it covers is left.

/** How long after a delete settles a new listing or upload still skips its id. */
export const DELETE_SETTLE_GRACE_MS = 10_000

/**
 * A listing or upload in progress (or a cloud photo fetch, which isn't
 * tracked as one): its place in the event order and its start time.
 */
interface SyncOperation {
  seq: number
  startedAt: number
}

/** The event counter: operation starts and delete settlements, in order. */
let eventSeq = 0
/** Per deleted id: when its delete settled, in event order and by the clock (null while in flight). */
const tombstones = new Map<string, { settledAt: number | null; settledTime: number | null }>()
/** The listings and uploads still running. */
const runningOperations = new Set<SyncOperation>()

function nextEvent(): number {
  eventSeq += 1
  return eventSeq
}

/** A place in the event order, and the time, for something that starts now. */
function eventMark(): SyncOperation {
  return { seq: nextEvent(), startedAt: Date.now() }
}

/** A listing or upload starts: its place, for `deletedSince`. Pair with `endOperation`. */
function beginOperation(): SyncOperation {
  const operation = eventMark()
  runningOperations.add(operation)
  return operation
}

function endOperation(operation: SyncOperation): void {
  runningOperations.delete(operation)
  pruneTombstones()
}

/** True when a delete's tombstone still applies to an operation. */
function covers(
  t: { settledAt: number | null; settledTime: number | null },
  operation: SyncOperation,
): boolean {
  if (t.settledAt === null || t.settledTime === null) return true
  return t.settledAt > operation.seq || operation.startedAt < t.settledTime + DELETE_SETTLE_GRACE_MS
}

/** Forget the tombstones past their grace that no running operation needs. */
function pruneTombstones(): void {
  const now = Date.now()
  for (const [id, t] of tombstones) {
    if (t.settledTime === null || now < t.settledTime + DELETE_SETTLE_GRACE_MS) continue
    let needed = false
    for (const operation of runningOperations) {
      if (covers(t, operation)) {
        needed = true
        break
      }
    }
    if (!needed) tombstones.delete(id)
  }
}

function markSessionDeleted(id: string): void {
  // A newer delete of the same id (another tap, a retry) is in flight again.
  tombstones.set(id, { settledAt: null, settledTime: null })
  nextEvent()
}

function markDeleteSettled(id: string): void {
  const t = tombstones.get(id)
  if (t && t.settledAt === null) {
    t.settledAt = nextEvent()
    t.settledTime = Date.now()
  }
  pruneTombstones()
}

/**
 * True when `id` was deleted on this device and `operation` may predate
 * that delete: the delete hadn't settled before the operation began, or it
 * settled less than DELETE_SETTLE_GRACE_MS before. What the operation read
 * or is about to write must then skip the id.
 */
function deletedSince(id: string, operation: SyncOperation): boolean {
  const t = tombstones.get(id)
  return t !== undefined && covers(t, operation)
}

// ─── Records deleted on another device ───────────────────────────────────
// The server keeps a tombstone of every record the driver deletes ("Deleted
// records" in lambda/cloud-sync.js). A listing names them in `deleted`, and
// an upload or a photo presign of one is refused (409 ERR_RECORD_DELETED).
// Either way the record goes from this device too (record-removal.ts). Only
// the server's word removes a record: a failed or refused listing removes
// nothing, and neither does a record missing from a listing.

/**
 * The server says the driver deleted this record: remove it here
 * (record-removal.ts), forget its upload markers, and give it a tombstone
 * here, already settled, as a delete on this device does. A listing that
 * read the server before the delete and is answered only now (an upload's
 * refusal removed the record meanwhile) must not pull it back. Returns true
 * when it was here.
 */
function removeDeletedRecord(id: string): boolean {
  if (!removeRecordDeletedElsewhere(id)) return false
  markSessionDeleted(id)
  markDeleteSettled(id)
  forgetRecordMarkers(id)
  return true
}

/**
 * The last time this device's records were cleared (the account was
 * deleted: clearLocalRecords in local-wipe.ts), in this tab's event order.
 * A listing that started before it may still return the deleted account's
 * rows. Other open tabs of the app share the records but not this memory,
 * so the time of the wipe is also stored (WIPED_AT_KEY) for them.
 */
let wipedAt = 0

/**
 * When this device's records were last cleared, by the clock (ms), for every
 * open tab. The AuthProvider (auth-context.tsx) watches it too: once another
 * tab has cleared the device, it closes the account-deleted notice, which
 * says the records on this device are still here.
 */
export const WIPED_AT_KEY = 'parkproof.sync.wiped_at.v1'

/**
 * The stored wipe time, or 0 when there is none or it can't be read. A time
 * still ahead of the clock means the clock went back since the wipe (a phone
 * that was fast, then corrected): it can't order anything any more, so it
 * counts as none, or every sync would stall until the clock caught up.
 */
function storedWipeTime(): number {
  try {
    const time = Number(localStorage.getItem(WIPED_AT_KEY))
    return Number.isFinite(time) && time <= Date.now() ? time : 0
  } catch {
    return 0
  }
}

/**
 * True when `operation` started before this device's records were last
 * cleared, here (by the event order) or in another open tab (by the
 * stored time): it writes nothing.
 */
function wipedSince(operation: SyncOperation): boolean {
  return operation.seq < wipedAt || operation.startedAt < storedWipeTime()
}

/**
 * This device's records were just cleared because the account was deleted.
 * No listing already running, in this tab or another, may write one back,
 * and the upload markers (kept per account, for records that are gone) are
 * forgotten.
 */
export function noteLocalRecordsWiped(): void {
  wipedAt = nextEvent()
  try {
    localStorage.setItem(WIPED_AT_KEY, String(Date.now()))
  } catch {
    /* best-effort: this tab's own barrier above still holds */
  }
  try {
    localStorage.removeItem(UPLOAD_MARKERS_KEY)
  } catch {
    /* best-effort: markers of records that no longer exist are never read */
  }
}

// ─── Upload markers ──────────────────────────────────────────────────────
// Which photos this device has already put in S3, per account (a different
// account on the same device has its own S3 prefix, and an account that was
// deleted and made again starts empty). A marker is set only after the S3
// PUT returned 2xx (or the server said the content-addressed object already
// exists, or its bytes were just fetched from there). Best-effort: losing
// the markers only means a photo is uploaded once more.

const UPLOAD_MARKERS_KEY = 'parkproof.sync.uploaded.v1'
type UploadMarkers = Record<string, string[]>

/** The marker of a photo ref's upload. */
export function refUploadMarker(sessionId: string, sha256: string): string {
  return `${sessionId}/${sha256}`
}

/** The marker of a legacy (per-role) photo's upload. */
export function legacyUploadMarker(sessionId: string, role: LegacyPhotoRole): string {
  return `${sessionId}/${role}`
}

function loadUploadMarkers(): UploadMarkers {
  try {
    const raw = localStorage.getItem(UPLOAD_MARKERS_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as UploadMarkers) : {}
  } catch {
    return {}
  }
}

function saveUploadMarkers(markers: UploadMarkers): void {
  try {
    localStorage.setItem(UPLOAD_MARKERS_KEY, JSON.stringify(markers))
  } catch {
    /* best-effort: the worst case is one more upload */
  }
}

/** The markers set for this account on this device. */
export function uploadedPhotoMarkers(scope: string): Set<string> {
  const list = loadUploadMarkers()[scope]
  return new Set(Array.isArray(list) ? list.filter((m) => typeof m === 'string') : [])
}

function markUploaded(scope: string | null, marker: string): void {
  if (!scope) return
  const markers = loadUploadMarkers()
  const list = Array.isArray(markers[scope]) ? markers[scope] : []
  if (list.includes(marker)) return
  markers[scope] = [...list, marker]
  saveUploadMarkers(markers)
}

/** Forget every account's markers for a record (it was deleted). */
function forgetRecordMarkers(sessionId: string): void {
  const markers = loadUploadMarkers()
  const prefix = `${sessionId}/`
  let changed = false
  for (const scope of Object.keys(markers)) {
    const list = Array.isArray(markers[scope]) ? markers[scope] : []
    const kept = list.filter((m) => !m.startsWith(prefix))
    if (kept.length !== list.length) {
      markers[scope] = kept
      changed = true
    }
  }
  if (changed) saveUploadMarkers(markers)
}

/** Keep only this account's markers for records still saved here. */
function pruneUploadMarkers(scope: string, knownIds: ReadonlySet<string>): void {
  const markers = loadUploadMarkers()
  const list = Array.isArray(markers[scope]) ? markers[scope] : []
  const kept = list.filter((m) => knownIds.has(m.slice(0, m.lastIndexOf('/'))))
  if (kept.length === list.length) return
  markers[scope] = kept
  saveUploadMarkers(markers)
}

// ─── Photo uploads ───────────────────────────────────────────────────────

interface PresignResponse {
  url?: string
  key: string
  bucket: string
  /** A content-addressed photo that is already stored: nothing to upload. */
  exists?: boolean
}

/**
 * At most this many photo uploads at once across every record, and
 * separately at most this many photo fetches from the cloud, so a record
 * being saved never waits behind photos being fetched for the screen (or a
 * PDF), and the other way round.
 */
const PHOTO_TRANSFER_CONCURRENCY = 4
const photoUploads = createLimiter(PHOTO_TRANSFER_CONCURRENCY)
const photoFetches = createLimiter(PHOTO_TRANSFER_CONCURRENCY)

async function putToS3(url: string, blob: Blob, contentType: string): Promise<void> {
  // PUT the blob directly to S3 — no auth header needed because the
  // presigned URL itself carries the signed authorization.
  const putRes = await fetch(url, {
    method: 'PUT',
    body: blob,
    headers: { 'Content-Type': contentType },
  })
  if (!putRes.ok) {
    throw new Error(`S3 PUT failed (${putRes.status}): ${await putRes.text()}`)
  }
}

/**
 * Upload one legacy photo under its per-role key: mint a presigned PUT URL,
 * then send the bytes directly to S3 from the browser. Lambda never sees
 * the photo — keeps the request small and sidesteps API Gateway's 6MB
 * payload limit. `token` gives the upload's id token for the presign.
 */
async function uploadLegacyPhoto(
  sessionId: string,
  role: LegacyPhotoRole,
  dataUrl: string,
  token: () => Promise<string>,
): Promise<void> {
  // Decode the data URL → Blob. Splits 'data:image/jpeg;base64,XYZ' into the
  // media type and the base64 payload, then atob → Uint8Array → Blob.
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) {
    throw new Error(`photo for role "${role}" is not a base64 data URL`)
  }
  const [, contentType, b64] = match
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const presignRes = await authFetch(
    '/photos/presign',
    {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId, role, content_type: contentType }),
    },
    await token(),
  )
  const { url } = await expectJson<PresignResponse>(presignRes)
  if (!url) throw new Error('presign returned no upload URL')
  await putToS3(url, new Blob([bytes], { type: contentType }), contentType)
}

/**
 * Upload one photo ref's bytes (from the photo store) under its
 * content-addressed key. 'absent' when the bytes aren't on this device
 * (another device has them, or they're gone): nothing to send, and not a
 * failure. `token` gives the upload's id token for the presign.
 */
async function uploadRefPhoto(
  sessionId: string,
  sha256: string,
  token: () => Promise<string>,
): Promise<'uploaded' | 'absent'> {
  let stored: { type: string; bytes: Uint8Array } | null
  try {
    stored = await getPhotoBytes(sessionId, sha256)
  } catch {
    stored = null
  }
  if (!stored) return 'absent'
  const presignRes = await authFetch(
    '/photos/presign',
    {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId, sha256, content_type: stored.type }),
    },
    await token(),
  )
  const presigned = await expectJson<PresignResponse>(presignRes)
  if (presigned.exists) return 'uploaded'
  if (!presigned.url) throw new Error('presign returned no upload URL')
  await putToS3(presigned.url, new Blob([stored.bytes as BlobPart], { type: stored.type }), stored.type)
  return 'uploaded'
}

// ─── Operations ──────────────────────────────────────────────────────────

/**
 * The metadata row for /sessions/upload: the record with every legacy photo
 * field null (their bytes go to S3 separately, and a URL there is a
 * presigned link that will have expired), and only its signed and rejected
 * addenda (a pending addendum stays on the device that queued it until it
 * is signed; see src/lib/evidence-merge.ts). `photo_sync_failed` is left
 * out: it says this device couldn't back a photo up, which says nothing
 * about any other device's copy.
 */
export function uploadRow(session: ParkingSession): ParkingSession {
  const row: ParkingSession = { ...session }
  delete row.photo_sync_failed
  const fields = row as unknown as Record<string, unknown>
  for (const role of LEGACY_PHOTO_ROLES) {
    const field = legacyPhotoField(role)
    if (field in row) fields[field] = null
  }
  const addenda = uploadableAddenda(session.addenda)
  if (addenda !== undefined) row.addenda = addenda
  const photos = uploadablePhotoRefs(session.photos)
  if (photos !== undefined) row.photos = photos
  return row
}

export interface UploadResult {
  /** True when the row reached the cloud but at least one photo upload failed. */
  photoFailed: boolean
}

const NO_FAILURE: UploadResult = { photoFailed: false }

/**
 * One upload of a record, read from storage (not from a caller's copy).
 * Photos go to S3 first (direct browser PUT via presigned URLs), skipping
 * any this device already uploaded; then the record is read again and its
 * row goes to /sessions/upload, which merges it into the stored row.
 *
 * Photo upload errors are warned-and-swallowed: the metadata is the
 * minimum-viable record (timestamp, GPS, sign rules, signatures). We still
 * report whether any photo failed, so the caller can surface it: a silent
 * photo loss leaves another device with a missing image and a blank PDF.
 */
async function runUpload(id: string): Promise<UploadResult> {
  const operation = beginOperation()
  try {
    return await uploadOnce(id, operation)
  } finally {
    endOperation(operation)
  }
}

async function uploadOnce(id: string, operation: SyncOperation): Promise<UploadResult> {
  const isTombstoned = (recordId: string) => deletedSince(recordId, operation)
  // Don't resurrect a session the user just deleted.
  if (isTombstoned(id)) return NO_FAILURE
  const start = getSession(id)
  // Gone from this device, or a read-only copy of someone else's record.
  if (!start || start.shared_from) return NO_FAILURE
  const startToken = await getIdToken()
  if (!startToken) throw new Error('Not signed in')
  const scope = tokenSubject(startToken)
  const done = scope ? uploadedPhotoMarkers(scope) : new Set<string>()
  // The id token for each of this upload's calls: the current one while it
  // is still this account's (Cognito refreshes it once it runs out), else
  // the one the upload started with. So one upload never spans two
  // accounts, and its row still goes out when this device was signed out
  // meanwhile (below).
  const uploadToken = async (): Promise<string> => {
    const current = await getIdToken().catch(() => null)
    return current !== null && tokenSubject(current) === scope ? current : startToken
  }

  // A presign refused because the driver deleted the record on another
  // device (409 ERR_RECORD_DELETED): no photo still waiting is sent, the row
  // still goes (below), and the record goes from here.
  let refusedAsDeleted = false
  // Each job checks the tombstone when its turn comes: a photo still waiting
  // behind others when the record (or the whole account) is deleted is never
  // sent, so it can't land in S3 after the delete swept the record's photos.
  const jobs: Array<() => Promise<void>> = []
  for (const target of photoUploadTargets(start)) {
    const { marker } = target
    if (done.has(marker)) continue
    if (target.kind === 'legacy') {
      const { role, value } = target
      jobs.push(async () => {
        if (isTombstoned(id) || refusedAsDeleted) return
        await uploadLegacyPhoto(id, role, value, uploadToken)
        // A delete meanwhile removes the record's photos: don't claim this one is there.
        if (!isTombstoned(id)) markUploaded(scope, marker)
      })
      continue
    }
    const { sha256 } = target
    jobs.push(async () => {
      if (isTombstoned(id) || refusedAsDeleted) return
      if ((await uploadRefPhoto(id, sha256, uploadToken)) === 'uploaded' && !isTombstoned(id)) markUploaded(scope, marker)
    })
  }
  let photoFailed = false
  await Promise.all(
    jobs.map((job) =>
      photoUploads(job).catch((err) => {
        if (isRecordDeletedError(err)) {
          refusedAsDeleted = true
          return
        }
        photoFailed = true
        console.warn(`[sync] photo upload for ${id} failed:`, err)
      }),
    ),
  )

  // Re-check after the photo PUTs (multi-RTT): a delete may have landed while
  // they were in flight. Drop the metadata write so the row stays deleted.
  if (isTombstoned(id)) return NO_FAILURE
  // Read the record again right before the metadata POST, so the row
  // carries everything stored meanwhile (a signature landing, an end).
  const fresh = getSession(id)
  if (!fresh || fresh.shared_from) return { photoFailed }
  // With this upload's token (uploadToken). When this device was signed out
  // meanwhile (its account was deleted: AuthProvider), that is the token the
  // upload started with, so the row still goes out. The server refuses that
  // row with 410 and sweeps the account's photos again, after every photo
  // this upload sent has landed. Without the row, a photo
  // presigned before the delete and landing after the last sweep would stay
  // in S3 under an account no one can reach. The same holds for a record
  // deleted on another device: the row goes out after a refused presign, and
  // its refusal (409 ERR_RECORD_DELETED) sweeps the record's photos again.
  try {
    const res = await authFetch(
      '/sessions/upload',
      {
        method: 'POST',
        body: JSON.stringify({ session: uploadRow(fresh) }),
      },
      await uploadToken(),
    )
    await expectJson<{ ok: true }>(res)
  } catch (err) {
    // The server said the driver deleted it: it goes from here too, with
    // whatever was added here since. When a presign said so, it goes even if
    // the row then failed for another reason (no connection).
    if (refusedAsDeleted || isRecordDeletedError(err)) removeDeletedRecord(id)
    throw err
  }
  // This device's "photo not backed up" flag clears on its own once every
  // photo it holds for the record is known to be in S3.
  if (!photoFailed && scope && getSession(id)?.photo_sync_failed && !isTombstoned(id)) {
    const marked = uploadedPhotoMarkers(scope)
    const current = getSession(id)
    if (current && photoUploadTargets(current).every((t) => marked.has(t.marker))) {
      try {
        updateSession(id, { photo_sync_failed: false })
      } catch (err) {
        console.warn(`[sync] could not clear the photo flag of ${id}:`, err)
      }
    }
  }
  // Only reached when the metadata upload SUCCEEDED — so photoFailed here means
  // "the row is on the cloud but an image isn't", the true silent-evidence-loss
  // case. A whole-session network failure throws above and never returns this.
  return { photoFailed }
}

type PhotoUploadTarget =
  | { kind: 'legacy'; marker: string; role: LegacyPhotoRole; value: string }
  | { kind: 'ref'; marker: string; sha256: string }

/**
 * Every photo of a record that an upload from this device covers, with its
 * upload marker: each legacy data-URL photo of a role without a ref, then
 * each photo ref (once per sha256). A legacy cloud URL isn't one: its bytes
 * came from S3.
 */
function photoUploadTargets(session: ParkingSession): PhotoUploadTarget[] {
  const targets: PhotoUploadTarget[] = []
  for (const role of LEGACY_PHOTO_ROLES) {
    // A role with a ref uploads as a ref, below.
    if (photoRefFor(session, role)) continue
    const value = legacyPhotoValue(session, role)
    if (!value || !value.startsWith('data:')) continue
    targets.push({ kind: 'legacy', marker: legacyUploadMarker(session.id, role), role, value })
  }
  const seen = new Set<string>()
  for (const ref of Array.isArray(session.photos) ? session.photos : []) {
    const sha256 = ref?.sha256
    if (typeof sha256 !== 'string' || !HEX64_RE.test(sha256) || seen.has(sha256)) continue
    seen.add(sha256)
    targets.push({ kind: 'ref', marker: refUploadMarker(session.id, sha256), sha256 })
  }
  return targets
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface UploadSlot {
  /** The upload in flight. */
  run: Promise<UploadResult>
  /** Another upload asked for meanwhile: one more starts when this one ends. */
  again: Deferred<UploadResult> | null
}

/** Per record: the upload in flight, and whether another was asked for meanwhile. */
const uploadSlots = new Map<string, UploadSlot>()

function startUpload(id: string): Promise<UploadResult> {
  // The slot is set just after the run starts: nothing in runUpload's
  // synchronous start asks for this record again.
  const run = runUpload(id)
  const slot: UploadSlot = { run, again: null }
  uploadSlots.set(id, slot)
  const settle = () => {
    uploadSlots.delete(id)
    const again = slot.again
    if (again) startUpload(id).then(again.resolve, again.reject)
  }
  run.then(settle, settle)
  return run
}

/**
 * Resolves once every upload running now has ended (answered or failed),
 * or after `capMs`, whichever comes first. Never rejects. The follow-up a
 * record may start when its current upload ends is not waited for.
 */
async function runningUploadsSettled(capMs: number): Promise<void> {
  const running = [...uploadSlots.values()].map((slot) => slot.run)
  if (running.length === 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.allSettled(running),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, capMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Upload one record to the cloud. At most one upload per record is in
 * flight: a call made while one runs marks the record dirty and resolves
 * with ONE more upload that starts when the current one ends (however many
 * calls came in meanwhile). Every upload reads the record from storage, so
 * the follow-up carries the latest copy. A record that is no longer saved
 * on this device, or is a read-only shared copy, is not uploaded.
 */
export function uploadSession(session: ParkingSession): Promise<UploadResult> {
  const slot = uploadSlots.get(session.id)
  if (slot) {
    if (!slot.again) slot.again = deferred<UploadResult>()
    return slot.again.promise
  }
  return startUpload(session.id)
}

/** What /sessions/list says. */
interface CloudListing {
  /** Every record stored in the cloud for the signed-in user. */
  sessions: ParkingSession[]
  /** The ids of the records the driver deleted (their tombstones), each once. */
  deleted: string[]
  /** The account the listing was read from (its Cognito sub), or null when none was read. */
  account: string | null
}

/**
 * List the signed-in user's records, and the ids of those the driver
 * deleted: `deleted` ([{ id, deleted_at }], see "Records deleted on another
 * device"), and any listed row that has `deleted_at`, which only a
 * tombstone has (a server from before tombstones, a rolled-back Lambda,
 * lists it with the records). Such a row is never a record here. A server
 * that sends no `deleted` deletes nothing here. Throws when the listing has
 * no list of records, as when the call fails.
 */
async function listCloud(): Promise<CloudListing> {
  const token = await getIdToken()
  if (!token) throw new Error('Not signed in')
  const res = await authFetch('/sessions/list', { method: 'GET' }, token)
  const data = await expectJson<{ sessions?: unknown; deleted?: unknown }>(res)
  if (!Array.isArray(data.sessions)) throw new Error('the listing has no list of records')
  const listed = data.sessions as Array<ParkingSession & { deleted_at?: unknown }>
  const deleted = new Set<string>()
  for (const entry of Array.isArray(data.deleted) ? data.deleted : []) {
    const id = (entry as { id?: unknown } | null)?.id
    if (typeof id === 'string' && id.length > 0) deleted.add(id)
  }
  for (const row of listed) {
    if (row && typeof row.id === 'string' && typeof row.deleted_at === 'string') deleted.add(row.id)
  }
  return { sessions: listed.filter((row) => !deleted.has(row?.id)), deleted: [...deleted], account: tokenSubject(token) }
}

/** List all sessions stored in the cloud for the signed-in user. */
export async function listCloudSessions(): Promise<ParkingSession[]> {
  return (await listCloud()).sessions
}

/**
 * Materialize one LEGACY photo from the cloud as a data URL via the
 * server-side proxy. Used by the PDF generator's cross-device path. The
 * Lambda fetches from S3 server-side and returns the bytes through the same
 * API origin the browser already trusts — sidesteps the direct-to-S3 CORS
 * failures we hit on some mobile networks (Android Chrome over 5G, certain
 * privacy-layer VPNs) that the curl-equivalent test path doesn't reproduce.
 *
 * Returns null when S3 has no object at the canonical key. Photo refs use
 * `fetchRefPhotoFromCloud` instead.
 */
export async function materializePhotoFromCloud(
  sessionId: string,
  role: LegacyPhotoRole,
): Promise<string | null> {
  const res = await authFetch('/photos/materialize', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId, role }),
  })
  const data = await expectJson<{ data_url: string | null }>(res)
  return data.data_url
}

// ─── Photo refs from the cloud ───────────────────────────────────────────

/** A ref that wasn't in the cloud (or didn't match) isn't asked for again for this long. */
export const REMOTE_MISS_TTL_MS = 60_000
const remoteInFlight = new Map<string, Promise<string | null>>()
const remoteMisses = new Map<string, number>()
const SIGNED_OUT = Symbol('signed out')

async function fetchAndCacheRef(sessionId: string, sha256: string): Promise<string | null | typeof SIGNED_OUT> {
  // Where the fetch starts: whether the bytes are kept (below) depends on
  // what happened here while they were on their way.
  const started = eventMark()
  const savedHere = getSession(sessionId) !== undefined
  const token = await getIdToken()
  if (!token) return SIGNED_OUT
  const res = await authFetch('/photos/materialize', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId, sha256 }),
  })
  const { data_url } = await expectJson<{ data_url: string | null }>(res)
  if (typeof data_url !== 'string' || !data_url.startsWith('data:')) return null
  if ((await hashDataUrlImage(data_url)) !== sha256) {
    console.warn(`[sync] the cloud copy of a photo of ${sessionId} does not match its fingerprint; not used`)
    return null
  }
  // Keep nothing for a record that was saved here and is gone now (deleted,
  // or cleared because the account was deleted), and nothing at all once
  // this device was cleared after the fetch started (in this tab or
  // another). The bytes of a record that wasn't saved here (a PDF of a
  // record only in the cloud) are kept as before. Either way the caller
  // gets the bytes it asked for.
  if (wipedSince(started) || (savedHere && getSession(sessionId) === undefined)) return data_url
  let kept = false
  try {
    // Content-addressed: putPhoto hashes the bytes again and stores them under the same key.
    await putPhoto(sessionId, data_url)
    kept = true
  } catch (err) {
    console.warn('[sync] could not keep a fetched photo on this device:', err)
  }
  // The bytes came from S3, so they are there: never upload them again.
  markUploaded(tokenSubject(token), refUploadMarker(sessionId, sha256))
  // Other screens showing this photo as missing can read it here now.
  if (kept) notifyPhotoSourceChanged()
  return data_url
}

/**
 * A photo ref's bytes from the signed-in user's cloud copy, for a ref whose
 * bytes aren't on this device: fetched through /photos/materialize by
 * sha256, re-hashed, and cached in the photo store only when they match
 * (and not when the record was deleted, or this device cleared, while they
 * were on their way: see fetchAndCacheRef).
 * Resolves the data URL, or null: signed out (no request is made), not in
 * the cloud, a mismatch, or an error. Never throws. Concurrent asks for the
 * same photo share one request; at most PHOTO_TRANSFER_CONCURRENCY run at
 * once (apart from uploads); a miss isn't asked for again for
 * REMOTE_MISS_TTL_MS. While signed out it answers null at once, without
 * taking a place in the queue. App installs this as the photo readers'
 * cloud source (`setRemotePhotoFetcher`) once at start.
 */
export function fetchRefPhotoFromCloud(sessionId: string, sha256: string): Promise<string | null> {
  if (typeof sha256 !== 'string' || !HEX64_RE.test(sha256) || typeof sessionId !== 'string' || !sessionId) {
    return Promise.resolve(null)
  }
  const key = refUploadMarker(sessionId, sha256)
  const running = remoteInFlight.get(key)
  if (running) return running
  const missedAt = remoteMisses.get(key)
  if (missedAt !== undefined && Date.now() - missedAt < REMOTE_MISS_TTL_MS) return Promise.resolve(null)
  const request = getIdToken()
    .then((token) => (token ? photoFetches(() => fetchAndCacheRef(sessionId, sha256)) : SIGNED_OUT))
    .catch((err) => {
      console.warn('[sync] could not fetch a photo from the cloud:', err)
      return null
    })
    .then((outcome) => {
      remoteInFlight.delete(key)
      if (outcome === SIGNED_OUT) return null
      if (outcome === null) remoteMisses.set(key, Date.now())
      else remoteMisses.delete(key)
      return outcome
    })
  remoteInFlight.set(key, request)
  return request
}

/**
 * Delete one session from the cloud: the server puts a tombstone in place of
 * its row, so the driver's other devices remove it too, and deletes its S3
 * photos, best-effort. The delete is kept as one still to send
 * (pending-deletes.ts) until the server answers it with 2xx, so one that
 * fails here is sent again by the next sync (see "Deletes the server hasn't
 * confirmed").
 */
export async function deleteCloudSession(sessionId: string): Promise<void> {
  notePendingDelete(sessionId)
  await sendCloudDelete(sessionId)
}

/**
 * One /sessions/delete, with `token` (a resent delete's: see
 * resendPendingDeletes), or else the current id token. A 2xx forgets the
 * delete still to send. Throws when the call fails.
 */
async function sendCloudDelete(sessionId: string, token?: string): Promise<void> {
  // Tombstone first (synchronously) so any overlapping in-flight upload bails
  // before it can re-create the row.
  markSessionDeleted(sessionId)
  forgetRecordMarkers(sessionId)
  try {
    const res = await authFetch(
      '/sessions/delete',
      {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId }),
      },
      token,
    )
    await expectJson<{ ok: true }>(res)
    forgetPendingDeletes([sessionId])
  } finally {
    // Answered or failed: once DELETE_SETTLE_GRACE_MS has passed, a listing
    // or upload that starts reads the server as it is. A delete that failed
    // is still one to send, which keeps its id out of every pull.
    markDeleteSettled(sessionId)
  }
}

// ─── Deletes the server hasn't confirmed ─────────────────────────────────
// A record deleted offline or signed out, or whose /sessions/delete failed,
// stays live in the cloud. Its tombstone above only lasts the grace, so the
// first listing after it pulled the record back here. Such deletes are kept
// in localStorage until a 2xx (pending-deletes.ts), and after a listing that
// succeeded:
//   - a pending id is never pulled or merged, whatever the listing says;
//   - one the listing has live is deleted again (resendPendingDeletes), with
//     the token of the account the listing was read from;
//   - one the listing names deleted, or doesn't have at all, is forgotten
//     with no request: no account gets a tombstone for a record it never
//     held (a record saved signed out and never uploaded, or another
//     account's).
// Only deletes noted before the listing started are judged by it: a listing
// that started earlier can predate the row or the delete, so a later one is
// left for the next listing (this tab's own delete of it is still on its
// way, or it is another tab's). A failed or refused listing changes nothing.

/**
 * Which pending deletes this listing settles: the ids to delete again (live
 * in the listing) and the ids to forget (not live in it). Only deletes noted
 * before the listing started count, or any whose time is ahead of the clock
 * (the clock went back since, so it can't be ordered).
 */
function judgePendingDeletes(
  pending: ReadonlyMap<string, number>,
  live: ReadonlySet<string>,
  listing: SyncOperation,
): { resend: string[]; forget: string[] } {
  const resend: string[] = []
  const forget: string[] = []
  const now = Date.now()
  for (const [id, at] of pending) {
    if (at > listing.startedAt && at <= now) continue
    if (live.has(id)) resend.push(id)
    else forget.push(id)
  }
  return { resend, forget }
}

/**
 * Send again the deletes a listing still has live, one at a time, to the
 * account the listing was read from: nothing goes once this device is
 * signed in to another account or signed out, or was cleared since the
 * listing started. An id whose delete was confirmed meanwhile (here or in
 * another tab), or whose delete from this tab is still on its way, is
 * skipped. A failed delete stays to send at the next sync. Returns how many
 * the server confirmed.
 */
async function resendPendingDeletes(ids: string[], listing: SyncOperation, account: string | null): Promise<number> {
  let confirmed = 0
  for (const id of ids) {
    if (wipedSince(listing)) break
    if (!pendingDeletes().has(id)) continue
    if (tombstones.get(id)?.settledAt === null) continue
    const token = await getIdToken().catch(() => null)
    if (account === null || !token || tokenSubject(token) !== account) break
    try {
      await sendCloudDelete(id, token)
      confirmed++
    } catch (err) {
      console.warn(`[sync] delete of ${id} failed again; it goes at the next sync:`, err)
      if (isAccountDeletedError(err)) break
    }
  }
  return confirmed
}

/** Export everything the cloud holds about the signed-in user. */
export async function exportCloudData(): Promise<unknown> {
  const res = await authFetch('/me/export', { method: 'GET' })
  return expectJson<unknown>(res)
}

/** How long deleteAccount waits for the uploads already running before it deletes the account. */
export const ACCOUNT_DELETE_UPLOAD_WAIT_MS = 15_000

/**
 * Permanently delete the user's account + every byte of their data on the
 * server. The records on this device are the caller's to clear afterwards
 * (clearLocalRecords in local-wipe.ts), once the user is signed out.
 *
 * One at a time: a call while one runs shares it. While it runs, this tab's
 * own refusals tell the app nothing (see "This tab's own Delete forever").
 * A failed delete throws, and this device stays signed in. So does one whose
 * answer was lost, which may have gone through: then the next refused call
 * signs this device out, as for a delete run anywhere else, and its records
 * stay.
 */
export function deleteAccount(): Promise<void> {
  if (!accountDeleteRun) {
    const run = runAccountDelete()
    accountDeleteRun = run
    const settle = () => {
      if (accountDeleteRun === run) accountDeleteRun = null
    }
    run.then(settle, settle)
  }
  return accountDeleteRun
}

async function runAccountDelete(): Promise<void> {
  const scope = tokenSubject(await getIdToken())
  // From here until /me/delete answers, a refusal of this account is this
  // tab's own (inDeleteWindow).
  const running: { account: string | null; endedAt: number | null } = { account: scope, endedAt: null }
  deleteWindow = running
  // Tombstone every record first (synchronously), as deleteCloudSession
  // does for one: an upload already running must not put a row back under
  // the account being deleted, nor send the photos it still has waiting.
  const ids = loadSessions()
    .filter((s) => !s.shared_from)
    .map((s) => s.id)
  for (const id of ids) markSessionDeleted(id)
  try {
    // Then let the uploads already running end, for at most
    // ACCOUNT_DELETE_UPLOAD_WAIT_MS: a photo already on its way to S3
    // lands before /me/delete sweeps the account's photos, not after it,
    // where nothing could delete it any more.
    await runningUploadsSettled(ACCOUNT_DELETE_UPLOAD_WAIT_MS)
    // The account the delete started with, and no other: signed out or
    // signed in to another account meanwhile, nothing is deleted.
    const token = await getIdToken()
    if (!token || tokenSubject(token) !== scope) throw new Error('Not signed in')
    const res = await authFetch('/me/delete', { method: 'POST' }, token)
    await expectJson<{ ok: true }>(res)
  } finally {
    running.endedAt = ++callSeq
    for (const id of ids) markDeleteSettled(id)
  }
  if (scope) {
    const markers = loadUploadMarkers()
    delete markers[scope]
    saveUploadMarkers(markers)
  }
}

// ─── First-time sync ─────────────────────────────────────────────────────

export interface InitialSyncResult {
  uploaded: number // local sessions newly uploaded to the cloud
  pulled: number // cloud sessions newly added to the local store
  alreadyInSync: number // sessions present on both sides with the same id
  /** Records on both sides whose local copy took evidence from the cloud copy. */
  merged: number
  // True when the cloud list call failed and we proceeded treating the cloud as
  // empty. Lets the caller distinguish "you genuinely have no sessions" from
  // "we couldn't reach your sessions" — the latter shouldn't drop a returning
  // user onto the first-time landing with no explanation.
  listFailed: boolean
  /**
   * True when the listing was refused because the account was deleted (410
   * ERR_ACCOUNT_DELETED; listFailed is true too). Nothing was reached and
   * nothing can be: the run stops there. Not a "couldn't reach" for the
   * banner. Optional, so a stand-in result can leave it out.
   */
  accountDeleted?: boolean
  /**
   * Records the listing said the driver deleted (on another device, as a
   * rule) that were on this device and are gone from it now. Optional, as
   * accountDeleted is.
   */
  removed?: number
}

function payloadOf(bundle: SignatureBundle | undefined): Record<string, unknown> | null {
  if (!bundle || typeof bundle.canonical_payload !== 'string') return null
  try {
    const p = JSON.parse(bundle.canonical_payload)
    return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Can this chain key extend the record's chain? For a v2 link 0, its hash
 * must be the `chain_key_sha256` link 0 signed (the server refuses every
 * addendum otherwise). True when there is no v2 link 0 to check against.
 */
async function chainKeyFits(link0: SignatureBundle | undefined, chainKey: string): Promise<boolean> {
  const p = payloadOf(link0)
  if (!p || p.schema !== EVIDENCE_V2_SCHEMA) return true
  return (await sha256HexUtf8(chainKey)) === p.chain_key_sha256
}

/** A presigned legacy photo URL with more than this left is kept, not swapped for a fresh one. */
const LEGACY_URL_REFRESH_MARGIN_MS = 10 * 60 * 1000

/**
 * True when `url` is a presigned URL (X-Amz-Date plus X-Amz-Expires) with
 * more than the margin left before it expires. Anything else counts as
 * stale. /sessions/list mints new URLs on every call, so without this every
 * pull on return (up to once a minute) would rewrite each such record and
 * re-render its screens for a URL that still works.
 */
function presignedUrlStillFresh(url: string, nowMs: number): boolean {
  try {
    const query = new URL(url).searchParams
    const signed = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(query.get('X-Amz-Date') ?? '')
    const expiresS = Number(query.get('X-Amz-Expires'))
    if (!signed || !Number.isFinite(expiresS) || expiresS <= 0) return false
    const [, y, mo, d, h, mi, se] = signed.map(Number)
    const expiresAt = Date.UTC(y, mo - 1, d, h, mi, se) + expiresS * 1000
    return expiresAt - nowMs > LEGACY_URL_REFRESH_MARGIN_MS
  } catch {
    return false
  }
}

/**
 * The legacy photo fields to refresh on this device's copy. For a role
 * without a ref: a data URL here stays (self-contained, works offline);
 * otherwise the cloud's freshly minted URL replaces an older one that is
 * expired or close to it (`presignedUrlStillFresh`). For a role with a ref:
 * a URL left in the legacy field by an earlier sync is dropped, because a
 * ref's photo is read from this device or fetched by its sha256, never
 * from a URL.
 */
function legacyPhotoPatch(local: ParkingSession, cloud: ParkingSession): Partial<ParkingSession> {
  const patch: Partial<ParkingSession> = {}
  for (const role of LEGACY_PHOTO_ROLES) {
    const field = legacyPhotoField(role)
    const localValue = local[field]
    if (typeof localValue === 'string' && localValue.startsWith('data:')) continue
    if (photoRefFor(local, role) || photoRefFor(cloud, role)) {
      if (typeof localValue === 'string' && localValue.length > 0) patch[field] = null
      continue
    }
    const cloudValue = cloud[field]
    if (!cloudValue || cloudValue === localValue) continue
    if (typeof localValue === 'string' && presignedUrlStillFresh(localValue, Date.now())) continue
    patch[field] = cloudValue
  }
  return patch
}

/**
 * One record on both sides: refresh legacy photo URLs, merge the cloud
 * copy's evidence into this device's (`mergeCloudEvidence`), then upload
 * when this device has evidence the cloud copy lacks. Returns whether this
 * device's copy took anything from the cloud.
 */
async function syncBothSides(local: ParkingSession, cloud: ParkingSession): Promise<boolean> {
  let incoming = cloud
  if (!local.chain_key && typeof cloud.chain_key === 'string' && cloud.chain_key) {
    // Every record saved here since the chain has its key here, so this copy
    // came from the cloud (before keys synced). Mark it as pulled first, so
    // it never gets a link 0 of its own; if that can't be stored, leave the
    // copy as it is until the next sync.
    if (!markPulledRecords([local.id])) return false
    if (!(await chainKeyFits(local.signature ?? cloud.signature, cloud.chain_key))) {
      console.warn(`[sync] the cloud chain key of ${local.id} does not match its link 0; not used`)
      incoming = { ...cloud, chain_key: undefined }
    }
  }
  const patch = legacyPhotoPatch(local, cloud)
  if (Object.keys(patch).length > 0) updateSession(local.id, patch)
  const before = getSession(local.id)
  const merged = mergeCloudEvidence(local.id, incoming)
  if (!merged) return false
  const changed = !!before && !sameEvidence(before, merged)
  // The merge may have brought the parent a pending link was waiting for,
  // or renumbered this device's pending links onto links signed elsewhere:
  // sign them now rather than at the next sweep trigger.
  if (changed && hasPendingAddenda(merged)) void enqueueSigning(local.id)
  if (cloudLacksEvidence(merged, cloud)) await uploadSession(merged)
  return changed
}

/** Options for one `performInitialSync` run. */
export interface SyncOptions {
  /**
   * Upload the records only this device holds (default true). False for a
   * pull on return: a record missing from the listing then was most likely
   * deleted on another device, and uploading it again would undo that
   * delete within a minute. (The server now names a deleted record in the
   * listing, and it goes from here: see "Records deleted on another
   * device". A server from before that names none.) New records reach the
   * cloud when they are saved (`mirrorSessionToCloud`); one that didn't
   * still goes up at the next app start or sign-in, as before the pull on
   * return existed.
   */
  uploadLocalOnly?: boolean
}

/**
 * Runs at app start, after sign-in, and when the app comes back to the
 * screen (App runs it through `createSyncRunner`). Merges local + cloud:
 *   - records the listing says the driver deleted → removed from this
 *     device first (removeDeletedRecord), so none is merged, pulled or
 *     uploaded again
 *   - records deleted here whose delete the server hasn't confirmed →
 *     never pulled or merged, and deleted again once the pull has landed
 *     when the listing still has them live (see "Deletes the server hasn't
 *     confirmed")
 *   - cloud-only records → written into local storage, marked as pulled
 *     (they never get a link 0 on this device) and without any pending
 *     addenda
 *   - records on both sides → the cloud copy's evidence merged into the
 *     local copy (`mergeEvidence`), and uploaded again when the local copy
 *     has links (or an end, photos...) the cloud copy lacks
 *   - local-only records → uploaded to the cloud, except on a pull on
 *     return (`SyncOptions.uploadLocalOnly`)
 * Read-only shared copies never sync.
 *
 * In that order, so what arrives from other devices lands first (field-test
 * fix list, item 6): the pull is local writes only, and each merge lands
 * before any local-only upload is waited on. The three sets don't overlap,
 * so the order changes nothing else. Each record that lands tells open
 * screens at once: pulled records through `scheduleRecordsChanged` (one
 * notification per synchronous batch), merges through the storage write
 * itself (`updateSession`, `mergeCloudEvidence`).
 */
export async function performInitialSync(options: SyncOptions = {}): Promise<InitialSyncResult> {
  // The listing's place in the order of events: a record deleted here after
  // it started is still in what it returns (however long it took).
  const listing = beginOperation()
  try {
    return await syncOnce(options, listing)
  } finally {
    endOperation(listing)
  }
}

async function syncOnce(options: SyncOptions, listing: SyncOperation): Promise<InitialSyncResult> {
  const uploadLocalOnly = options.uploadLocalOnly ?? true
  let listFailed = false
  let accountDeleted = false
  const listed = await listCloud().catch((err): CloudListing => {
    console.warn('[sync] list failed, treating cloud as empty:', err)
    listFailed = true
    accountDeleted = isAccountDeletedError(err)
    return { sessions: [], deleted: [], account: null }
  })

  const result: InitialSyncResult = {
    uploaded: 0,
    pulled: 0,
    alreadyInSync: 0,
    merged: 0,
    listFailed,
    accountDeleted,
    removed: 0,
  }
  // The account is deleted (by another device, or by this one): every
  // upload would be refused too, so none is sent.
  if (accountDeleted) {
    console.log('[sync] initial sync: the account is deleted, nothing synced')
    return result
  }

  // Deleted by the driver (on another device, as a rule): it goes from here
  // too, before anything is merged, pulled or uploaded. Only when the
  // listing said so: a failed listing names nothing. Tombstones never
  // expire, so a listing can name hundreds: they are checked against one
  // read of the records here, and only one that is here costs a removal.
  let removed = 0
  const heldHere = new Set(loadSessions().map((s) => s.id))
  for (const id of listed.deleted) if (heldHere.has(id) && removeDeletedRecord(id)) removed++
  result.removed = removed
  const cloudSessions = listed.sessions
  const localSessions = loadSessions()
  const localById = new Map(localSessions.map((s) => [s.id, s]))
  const cloudById = new Map(cloudSessions.map((s) => [s.id, s]))

  // Deleted here but not yet on the server (see "Deletes the server hasn't
  // confirmed"): never pulled or merged. What this listing settles is
  // judged now, and the ids it doesn't hold are forgotten; the deletes it
  // still has live go out after the pull. A failed listing settles nothing.
  const pending = pendingDeletes()
  const settled = listFailed ? { resend: [], forget: [] } : judgePendingDeletes(pending, new Set(cloudById.keys()), listing)
  forgetPendingDeletes(settled.forget)

  // Cloud-only → into local storage. The pulled mark goes first: a pulled
  // record must never be signed as if it were saved here. A record deleted
  // here after the listing started, or just before it, may still be in that
  // listing: skip it (its tombstone), or it comes back here and the next
  // full sync uploads it again.
  // A listing that started before the records here were cleared (the
  // account was deleted) pulls nothing.
  const toPull = wipedSince(listing)
    ? []
    : cloudSessions.filter(
        (s) => !localById.has(s.id) && !s.shared_from && !deletedSince(s.id, listing) && !pending.has(s.id),
      )
  if (toPull.length > 0) {
    if (!markPulledRecords(toPull.map((s) => s.id))) {
      console.warn('[sync] could not mark records as pulled; they are pulled on the next sync')
    } else {
      for (const session of toPull) {
        try {
          if (writeNewLocalSession(pulledRecord(session), listing)) result.pulled++
        } catch (err) {
          console.warn(`[sync] pull of ${session.id} failed:`, err)
        }
      }
    }
  }

  // The deletes the server still has live, sent again now that what came
  // from other devices has landed.
  const deletesSent = await resendPendingDeletes(settled.resend, listing, listed.account)

  // On both sides → merge, and push back what the cloud lacks.
  for (const cloudSession of cloudSessions) {
    if (wipedSince(listing)) break
    const local = localById.get(cloudSession.id)
    if (!local || local.shared_from || pending.has(cloudSession.id)) continue
    result.alreadyInSync++
    try {
      if (await syncBothSides(local, cloudSession)) result.merged++
    } catch (err) {
      console.warn(`[sync] merge of ${cloudSession.id} failed:`, err)
    }
  }

  // Local-only → upload to cloud (not on a pull on return: see SyncOptions).
  for (const session of uploadLocalOnly ? localSessions : []) {
    if (wipedSince(listing)) break
    if (cloudById.has(session.id) || session.shared_from) continue
    // The listing shows no row for it, and no tombstone (a record deleted on
    // another device went from here above). Its upload never landed, or a
    // server from before tombstones deleted its row, and with it its photos,
    // so this device's markers may no longer hold. Forget them: a photo
    // still stored costs one presign that answers `exists`, with no bytes
    // sent. An upload refused because the record was deleted removes it
    // here (uploadOnce).
    if (!listFailed) forgetRecordMarkers(session.id)
    try {
      await uploadSession(session)
      result.uploaded++
    } catch (err) {
      console.warn(`[sync] upload of ${session.id} failed:`, err)
    }
  }

  // Forget upload markers of records no longer saved here.
  const scope = tokenSubject(await getIdToken().catch(() => null))
  if (scope && !listFailed) pruneUploadMarkers(scope, new Set(loadSessions().map((s) => s.id)))

  console.log(
    `[sync] initial sync: uploaded=${result.uploaded} pulled=${result.pulled} already=${result.alreadyInSync} merged=${result.merged} removed=${removed} deletes_sent=${deletesSent}`,
  )
  return result
}

/**
 * Insert a session into localStorage at index 0 (newest-first ordering),
 * preserving the rest. Used by the cloud-pull path during initial sync.
 * Returns false (and writes nothing) when a record with the id is already
 * saved, the record was deleted here after the listing it came from
 * started or just before it (its tombstone), this device's records were
 * cleared after the listing started (`wipedSince`), or the write failed. A
 * write tells open screens through `scheduleRecordsChanged`, so the list
 * shows a pulled record as soon as it lands, with one re-render for a
 * whole pull.
 *
 * A read-only shared copy of this same record (T7: the driver opened their
 * own share link on this device before the record itself arrived) gives
 * way to the record: it is removed in the same write, so History never
 * shows one park twice. upsertSharedCopy covers the other order.
 */
function writeNewLocalSession(session: ParkingSession, listing: SyncOperation): boolean {
  const KEY = 'parkproof.sessions.v1'
  if (wipedSince(listing) || deletedSince(session.id, listing)) return false
  try {
    const raw = localStorage.getItem(KEY)
    const all: ParkingSession[] = raw ? JSON.parse(raw) : []
    if (all.some((s) => s.id === session.id)) return false
    const shadowed = all.filter((s) => s.shared_from?.original_session_id === session.id)
    const kept = shadowed.length > 0 ? all.filter((s) => !shadowed.includes(s)) : all
    kept.unshift(session)
    localStorage.setItem(KEY, JSON.stringify(kept))
    scheduleRecordsChanged(session.id)
    for (const copy of shadowed) scheduleRecordsChanged(copy.id)
    return true
  } catch (err) {
    console.warn('[sync] writeNewLocalSession failed:', err)
    return false
  }
}

// ─── Running the sync ────────────────────────────────────────────────────
// One sync at a time. App runs it at app start, at sign-in and from the
// retry (`now`), and again when the app comes back to the screen or back
// online (`onReturn` through `installSyncOnReturn`; field-test fix list
// Tier 2: before, another device's changes only arrived on a reload).

/** Coming back to the app pulls again at most this often (from the start of the last sync). */
export const SYNC_ON_RETURN_INTERVAL_MS = 60_000

export interface SyncRunner {
  /**
   * Sync now (app start, sign-in, the retry). Never two at once: while one
   * runs, this returns one more run that starts when it settles, shared by
   * every call made meanwhile. So a sign-in during a sync still syncs the
   * account it signed into, and no record is merged by two runs at once.
   */
  now(): Promise<InitialSyncResult>
  /**
   * Pull on return: sync again so changes made on another device arrive
   * without a reload. It pulls and merges but uploads no local-only record
   * (`SyncOptions.uploadLocalOnly`). Returns the run, or null when skipped:
   * a sync is running or queued, the browser is offline (the `online` event
   * asks again), or the last run started under the interval ago. Only call
   * it while signed in.
   */
  onReturn(now?: number): Promise<InitialSyncResult> | null
  /**
   * When the interval since the last start ends (the earliest an
   * `onReturn` is not throttled), or null before any run.
   */
  nextReturnAt(): number | null
}

/**
 * The one-at-a-time guard around the sync. `sync` is `performInitialSync`
 * (App passes it in; tests pass a stand-in). Each runner has its own state,
 * so App keeps one for its lifetime.
 */
export function createSyncRunner(
  sync: (options?: SyncOptions) => Promise<InitialSyncResult> = performInitialSync,
  intervalMs: number = SYNC_ON_RETURN_INTERVAL_MS,
): SyncRunner {
  let running: Promise<InitialSyncResult> | null = null
  let followUp: Promise<InitialSyncResult> | null = null
  let lastStartedAt: number | null = null

  const start = (at: number, options: SyncOptions = {}): Promise<InitialSyncResult> => {
    lastStartedAt = at
    let run: Promise<InitialSyncResult>
    try {
      run = sync(options)
    } catch (err) {
      run = Promise.reject(err)
    }
    const tracked: Promise<InitialSyncResult> = run.finally(() => {
      if (running === tracked) running = null
    })
    running = tracked
    return tracked
  }

  return {
    now() {
      // Checked first: between a run settling and its follow-up starting,
      // `running` is already null.
      if (followUp) return followUp
      const current = running
      if (!current) return start(Date.now())
      const queued: Promise<InitialSyncResult> = current
        .catch(() => undefined)
        .then(() => {
          followUp = null
          return start(Date.now())
        })
      followUp = queued
      return queued
    },
    onReturn(now = Date.now()) {
      if (running || followUp) return null
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
      if (lastStartedAt !== null) {
        const since = now - lastStartedAt
        if (since >= 0 && since < intervalMs) return null
      }
      return start(now, { uploadLocalOnly: false })
    },
    nextReturnAt() {
      return lastStartedAt === null ? null : lastStartedAt + intervalMs
    },
  }
}

/**
 * Pull on return when the page becomes visible again (an installed app is
 * usually resumed, not reloaded) and when the browser comes back online.
 * A return inside the interval is not dropped: one pull follows when the
 * interval ends, if the page is still on screen, so a device picked up
 * seconds after the last sync doesn't stay stale while it is in use.
 * App installs it only while someone is signed in. `onRun` gets each run
 * that starts, to settle it as the app-start sync is settled. Returns the
 * cleanup for a React effect.
 */
export function installSyncOnReturn(
  runner: SyncRunner,
  onRun: (run: Promise<InitialSyncResult>) => void,
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let later: ReturnType<typeof setTimeout> | null = null
  const pull = () => {
    if (later !== null) {
      clearTimeout(later)
      later = null
    }
    const run = runner.onReturn()
    if (run) {
      onRun(run)
      return
    }
    // Skipped. Try once more when the interval ends: by then a skip for
    // any other reason (a sync still running) has usually cleared too.
    const at = runner.nextReturnAt()
    const wait = at === null ? 0 : at - Date.now()
    if (wait > 0) {
      later = setTimeout(() => {
        later = null
        if (document.visibilityState === 'visible') pull()
      }, wait)
    }
  }
  const onVisibility = () => {
    if (document.visibilityState === 'visible') pull()
  }
  window.addEventListener('online', pull)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    if (later !== null) clearTimeout(later)
    later = null
    window.removeEventListener('online', pull)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

// ─── Background mirror ───────────────────────────────────────────────────

/**
 * Fire-and-forget mirror of a newly-saved local session to the cloud. Called
 * from App after saveSession, only when signed in. Never throws to the
 * caller — sync is best-effort, the local copy is the source of truth.
 */
export function mirrorSessionToCloud(
  session: ParkingSession,
): Promise<UploadResult> {
  return uploadSession(session).catch((err) => {
    // Refused because the driver deleted it (on another device): it is gone
    // from here too (uploadOnce), so there is nothing to retry.
    if (!getSession(session.id)) {
      console.info(`[sync] ${session.id} was deleted, so it is gone from this device too`)
      return NO_FAILURE
    }
    console.warn('[sync] mirror failed (will retry on next app load):', err)
    // Whole-session failure (network/metadata). This retries on the next app
    // load, so we deliberately don't raise the photo-failed flag here — that
    // signal is reserved for the "row synced but photo didn't" case, which is
    // the one that won't self-heal.
    return NO_FAILURE
  })
}

/**
 * Fire-and-forget mirror of a session UPDATE (e.g. note edit, signature
 * enrichment) to the cloud. Same semantics as mirrorSessionToCloud — the
 * upload reads the latest local copy and the server merges it in.
 */
export function mirrorSessionUpdateToCloud(sessionId: string): void {
  const session = getSession(sessionId)
  if (!session) return
  void uploadSession(session).catch((err) => {
    console.warn('[sync] mirror update failed:', err)
  })
}

/**
 * Test-only: forget uploads in flight, tombstones, the cloud-photo caches,
 * this tab's wipe barrier and what it knows of its own account deletes (as
 * another tab, or this one after a reload, would). The stored wipe time is
 * in localStorage, which tests clear themselves.
 */
export function resetSyncForTests(): void {
  uploadSlots.clear()
  tombstones.clear()
  runningOperations.clear()
  remoteInFlight.clear()
  remoteMisses.clear()
  wipedAt = 0
  deleteWindow = null
  accountDeleteRun = null
}

// Re-export updateSession so callers can do `updateSession + mirror` in one
// import statement without juggling two paths.
export { updateSession }
