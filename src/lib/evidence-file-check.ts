// The evidence file check (design audit F31). Whoever was given a record's
// evidence file (src/lib/evidence-bundle.ts) picks it on the check screen
// (components/EvidenceFileCheck.tsx, opened by /app/?check=open from the
// /verify pages), and the browser verifier (verify.ts) checks it here:
// every signature against ParkProof's published key, the chain, and each
// photo in the file against the fingerprint a signed part carries. Nothing
// leaves the device: the file is read in this browser, and the verifier
// makes no network call.
//
// The file is untrusted. It is read only up to MAX_EVIDENCE_FILE_BYTES,
// parsed strictly (anything that isn't the shape evidence-bundle.ts writes is
// refused as unreadable, never repaired), and only ever shown as text. A PDF
// is recognised and refused with its own message: its photos are re-encoded
// copies, so only the commands on /verify check one.
//
// What a part says comes from its signed payload, never from the labels the
// file adds around it (each link's seq, kind, name and parents, each photo's
// sha256, role and signed_in), as /verify tells a reader to do. A link's
// readable payload must be exactly its base64 copy, so the bytes checked here
// are the bytes the /verify commands check.
//
// Loaded on the first check (the screen imports it with import()), so the
// app's main chunk doesn't carry the verifier.
import type { AddendumKind, ParkingSession, PhotoRole, SignatureBundle, SignedAddendum } from '../types'
import { ADDENDUM_KINDS, HEX64_RE, PHOTO_ROLES } from '../../lambda/addendum-schema.js'
import type { ChainLinkKind } from './chain-view'
import type { PhotoBytesState } from './evidence-bundle'
import { sha256HexBytes } from './hash'
import { shortFingerprint } from './session-photos'
import {
  LINK_STATUS_KEYS,
  PHOTO_STATUS_KEYS,
  isChainOnlyProblem,
  isVerifierUnavailable,
  verifyRecord,
  type LinkCheck,
  type PhotoCheck,
  type PhotoHasher,
  type RecordVerification,
  type TrustedKey,
} from './verify'

/**
 * evidence-bundle.ts's EVIDENCE_FILE_FORMAT, written out here: importing that
 * module would pull it, and what it imports, out of the main chunk into
 * chunks of their own. Every test that checks a file buildEvidenceFile wrote
 * fails if the two ever differ.
 */
const EVIDENCE_FILE_FORMAT = 'parkproof-evidence-file-v1'

/**
 * The largest file the check reads. A real evidence file is a few MB: every
 * photo is at most 1200 px (about 0.5 MB in base64), and even a record with
 * its 20 parts full of photos stays under this.
 */
export const MAX_EVIDENCE_FILE_BYTES = 64 * 1024 * 1024

// Bounds for what a file can list, far above what ParkProof writes (a record
// has at most 21 signed links), so a hand-made file can't make the check do
// unbounded work.
const MAX_LINKS = 64
const MAX_PHOTOS = 256
const MAX_PARTS_NOT_SIGNED = 64
const MAX_PAYLOAD_CHARS = 64 * 1024
const MAX_SHORT_CHARS = 256

const PHOTO_ROLE_SET: ReadonlySet<string> = new Set(PHOTO_ROLES)
const ADDENDUM_KIND_SET: ReadonlySet<string> = new Set(ADDENDUM_KINDS)
const BYTES_STATES: ReadonlySet<string> = new Set<PhotoBytesState>([
  'included',
  'not_on_this_device',
  'differ_from_fingerprint',
  'withheld_permit',
])
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

/** One signed link of the file, as checked here. */
interface FileLink {
  seq: number
  kind: ChainLinkKind
  bundle: SignatureBundle
}

/** One photo of the file. `bytes` is null when the file has none for it. */
interface FilePhoto {
  sha256: string
  role: PhotoRole
  bytes: string | null
}

/** A part of the record the file says isn't signed. Unsigned information, shown as such. */
export interface FilePartNotSigned {
  seq: number
  kind: ChainLinkKind
  state: 'pending' | 'rejected'
}

/** What the check reads from an evidence file, once it passes the strict parse. */
export interface ParsedEvidenceFile {
  recordId: string
  links: FileLink[]
  photos: FilePhoto[]
  partsNotSigned: FilePartNotSigned[]
}

export interface EvidenceFileCheck {
  /**
   * 'problem': a part or a photo didn't pass, or the file holds a photo no
   * valid signature carries. 'dev_key': no problem, but a part was signed
   * with a development key. 'valid': every signed part is valid and no
   * photo differs (some may not be in the file). 'unsigned': nothing is
   * signed (a file ParkProof writes always has link 0, so in practice never).
   */
  overall: RecordVerification['overall']
  /** The verifier's result: each signed link, and each photo a trusted link signs. */
  verification: RecordVerification
  /** Photos in the file that no valid or development-key link signs, with the role the file gives them. */
  unsignedPhotos: Array<{ role: PhotoRole; sha256: string }>
  /** The parts the file says aren't signed, by seq. */
  partsNotSigned: FilePartNotSigned[]
  /**
   * Link 0's signed location when link 0 checks out (valid, or a development
   * key), or null: the screen reads signing times in its time zone.
   */
  place: { lat: number; lng: number } | null
}

export type FileCheckOutcome =
  | { kind: 'checked'; check: EvidenceFileCheck }
  /** Bigger than MAX_EVIDENCE_FILE_BYTES: not read at all. */
  | { kind: 'too_big' }
  /** A PDF, which only the /verify commands can check. */
  | { kind: 'pdf' }
  /** Not a ParkProof evidence file, or one changed so it can't be read. */
  | { kind: 'unreadable' }
  /** The browser has no WebCrypto (a page served over plain http, say): nothing was checked. */
  | { kind: 'unavailable' }
  /** Something else went wrong; nothing to show. */
  | { kind: 'failed' }

export interface EvidenceFileCheckOptions {
  /** Keys to trust instead of ParkProof's published key (tests). */
  publicKeys?: readonly TrustedKey[]
}

// ─── Strict parse ────────────────────────────────────────────────────────

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

const shortString = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_SHORT_CHARS

const isSeq = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000

const isChainLinkKind = (v: unknown): v is ChainLinkKind => v === 'arrival' || (typeof v === 'string' && ADDENDUM_KIND_SET.has(v))

const isBase64 = (v: string) => v.length > 0 && v.length % 4 === 0 && BASE64_RE.test(v)

/**
 * Base64 of a string's UTF-8 bytes, as evidence-bundle.ts writes each
 * payload's copy (signed-links.ts base64Utf8, written out here so this lazy
 * chunk doesn't pull that module out of the main chunk).
 */
function utf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function readLink(v: unknown): FileLink | null {
  if (!isObject(v)) return null
  const { seq, kind, schema, key_alias, algorithm, signed_at, canonical_payload, canonical_payload_base64, signature_base64 } = v
  if (!isSeq(seq) || !isChainLinkKind(kind) || (seq === 0) !== (kind === 'arrival')) return null
  if (![schema, key_alias, algorithm, signed_at, signature_base64].every(shortString)) return null
  if (typeof canonical_payload !== 'string' || canonical_payload.length === 0 || canonical_payload.length > MAX_PAYLOAD_CHARS) {
    return null
  }
  // The file says the payload twice: as text, and as base64 of its exact
  // bytes (what the /verify commands decode). A file where the two differ has
  // been changed, and there would be no telling which one was signed.
  if (typeof canonical_payload_base64 !== 'string' || canonical_payload_base64 !== utf8Base64(canonical_payload)) return null
  if (typeof v.name !== 'string' || !Array.isArray(v.parents) || !v.parents.every((p) => typeof p === 'string')) return null
  return {
    seq,
    kind,
    bundle: {
      schema: schema as string,
      signed_at: signed_at as string,
      algorithm: algorithm as string,
      key_alias: key_alias as string,
      canonical_payload,
      signature_base64: signature_base64 as string,
    },
  }
}

function readPhoto(v: unknown): FilePhoto | null {
  if (!isObject(v)) return null
  const { sha256, role, bytes, media_type, bytes_base64, signed_in } = v
  if (typeof sha256 !== 'string' || !HEX64_RE.test(sha256)) return null
  if (typeof role !== 'string' || !PHOTO_ROLE_SET.has(role)) return null
  if (typeof bytes !== 'string' || !BYTES_STATES.has(bytes)) return null
  if (media_type !== null && !shortString(media_type)) return null
  if (!Array.isArray(signed_in) || !signed_in.every((s) => isObject(s) && typeof s.link === 'string' && typeof s.field === 'string')) {
    return null
  }
  // Bytes go with 'included', and only with it (evidence-bundle.ts).
  if (bytes === 'included') {
    if (typeof bytes_base64 !== 'string' || !isBase64(bytes_base64)) return null
  } else if (bytes_base64 !== null) {
    return null
  }
  return { sha256, role: role as PhotoRole, bytes: bytes === 'included' ? (bytes_base64 as string) : null }
}

function readPartNotSigned(v: unknown): FilePartNotSigned | null {
  if (!isObject(v)) return null
  const { seq, kind, state } = v
  if (!isSeq(seq) || !isChainLinkKind(kind) || (state !== 'pending' && state !== 'rejected')) return null
  return { seq, kind, state }
}

/** Every item of a bounded array read by `read`, or null when the array or any item doesn't fit. */
function readAll<T>(v: unknown, max: number, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null
  const out: T[] = []
  for (const item of v) {
    const read_ = read(item)
    if (read_ === null) return null
    out.push(read_)
  }
  return out
}

/**
 * The parts of an evidence file the check uses, or null when the file isn't
 * the shape evidence-bundle.ts writes: the format, the record id, the links
 * (exactly one link 0, every field a string of a sane size, each readable
 * payload equal to its base64 copy), the photos (each fingerprint once, bytes
 * as base64 only when 'included') and the parts not signed. Fields the check
 * doesn't use (the phone's clock, the links to the key and to /verify, the
 * text about signatures, the permit details) are left alone.
 */
export function readEvidenceFile(value: unknown): ParsedEvidenceFile | null {
  if (!isObject(value) || value.format !== EVIDENCE_FILE_FORMAT || !shortString(value.record_id)) return null
  const links = readAll(value.links, MAX_LINKS, readLink)
  if (!links || links.filter((l) => l.seq === 0).length !== 1) return null
  const photos = readAll(value.photos, MAX_PHOTOS, readPhoto)
  if (!photos || new Set(photos.map((p) => p.sha256)).size !== photos.length) return null
  const partsNotSigned = readAll(value.parts_not_signed, MAX_PARTS_NOT_SIGNED, readPartNotSigned)
  if (!partsNotSigned) return null
  return { recordId: value.record_id, links, photos, partsNotSigned }
}

// ─── The check ───────────────────────────────────────────────────────────

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const p: unknown = JSON.parse(text)
    return isObject(p) ? p : null
  } catch {
    return null
  }
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/**
 * A signed addendum for the verifier, from a link of the file. Its id, seq,
 * kind, capture time and data are read from the signed payload, so the
 * verifier compares the payload with itself and judges the link on its
 * signature and its place in the chain. What the payload doesn't say right
 * (a missing id, a seq that isn't a whole number, an unknown kind) still makes
 * the link fail there.
 */
function addendumOf(link: FileLink, index: number): SignedAddendum {
  const p = parseObject(link.bundle.canonical_payload)
  const kind = typeof p?.kind === 'string' && ADDENDUM_KIND_SET.has(p.kind) ? (p.kind as AddendumKind) : (link.kind as AddendumKind)
  return {
    id: typeof p?.addendum_id === 'string' ? p.addendum_id : `file-link-${index}`,
    seq: p && typeof p.seq === 'number' && Number.isInteger(p.seq) ? p.seq : link.seq,
    kind,
    captured_at: typeof p?.captured_at === 'string' ? p.captured_at : '',
    data: (p && 'data' in p ? p.data : {}) as Record<string, unknown>,
    bundle: link.bundle,
  }
}

/** Link 0's signed location, when link 0 checked out (the verifier gives no payload otherwise). */
function signedPlaceOf(verification: RecordVerification): EvidenceFileCheck['place'] {
  const zero = verification.links.find((l) => l.kind === 'arrival')
  const location = zero?.payload?.location
  if (!isObject(location)) return null
  const { lat, lng } = location
  return typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng) ? { lat, lng } : null
}

/**
 * Check a parsed evidence file. The record id the signed parts must carry is
 * link 0's own (signed), not the file's record_id label. Each photo is the
 * file's bytes for the signed fingerprint, re-hashed; this device's photos
 * are never read. Throws only when the browser can't check signatures at all
 * (VerifierUnavailableError).
 */
export async function checkParsedEvidenceFile(
  file: ParsedEvidenceFile,
  options: EvidenceFileCheckOptions = {},
): Promise<EvidenceFileCheck> {
  const zero = file.links.find((l) => l.seq === 0) as FileLink
  const signedId = parseObject(zero.bundle.canonical_payload)?.session_id
  const session: ParkingSession = {
    id: typeof signedId === 'string' && signedId.length > 0 ? signedId : file.recordId,
    arrived_at: '',
    location: null,
    sign_photo: null,
    car_photo: null,
    rules: '',
    observations: [],
    expires_at: null,
    confidence: 'low',
    signature: zero.bundle,
    addenda: file.links.filter((l) => l.seq > 0).map(addendumOf),
  }
  const bySha = new Map(file.photos.map((p) => [p.sha256, p]))
  const photoHasher: PhotoHasher = async (_role, signedSha256) => {
    const photo = bySha.get(signedSha256)
    if (!photo || photo.bytes === null) return null
    const bytes = base64ToBytes(photo.bytes)
    return bytes ? sha256HexBytes(bytes) : 'unreadable'
  }
  const verification = await verifyRecord(session, {
    publicKeys: options.publicKeys,
    arrivalRejection: null,
    photoHasher,
  })
  const signed = new Set(verification.photos.map((p) => p.sha256))
  const unsignedPhotos = file.photos.filter((p) => !signed.has(p.sha256)).map(({ role, sha256 }) => ({ role, sha256 }))
  return {
    overall: unsignedPhotos.length > 0 ? 'problem' : verification.overall,
    verification,
    unsignedPhotos,
    partsNotSigned: [...file.partsNotSigned].sort((a, b) => a.seq - b.seq),
    place: signedPlaceOf(verification),
  }
}

/** The check on a file's text. Never throws. */
export async function checkEvidenceFileText(text: string, options: EvidenceFileCheckOptions = {}): Promise<FileCheckOutcome> {
  let value: unknown
  try {
    // A text editor that saved the file may have put a byte order mark in
    // front, which JSON.parse refuses (not every Blob.text() drops it).
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return { kind: 'unreadable' }
  }
  const file = readEvidenceFile(value)
  if (!file) return { kind: 'unreadable' }
  try {
    return { kind: 'checked', check: await checkParsedEvidenceFile(file, options) }
  } catch (err) {
    if (isVerifierUnavailable(err)) return { kind: 'unavailable' }
    console.warn('[file-check] the check failed:', err)
    return { kind: 'failed' }
  }
}

/** A PDF, by its type, its name or its first bytes ("%PDF-", which a PDF reader looks for in its first 1024 bytes). */
async function isPdf(file: Blob): Promise<boolean> {
  if (file.type === 'application/pdf') return true
  if (typeof (file as File).name === 'string' && /\.pdf$/i.test((file as File).name)) return true
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  let text = ''
  for (const b of head) text += String.fromCharCode(b)
  return /^\s*%PDF-/.test(text)
}

/**
 * Check a file the reader chose. Too big, it isn't read. A PDF is named as
 * one. Anything else is read as UTF-8 text and checked. Never throws.
 */
export async function checkEvidenceFile(file: Blob, options: EvidenceFileCheckOptions = {}): Promise<FileCheckOutcome> {
  if (file.size > MAX_EVIDENCE_FILE_BYTES) return { kind: 'too_big' }
  let text: string
  try {
    if (await isPdf(file)) return { kind: 'pdf' }
    text = await file.text()
  } catch {
    return { kind: 'unreadable' }
  }
  return checkEvidenceFileText(text, options)
}

// ─── Copy ────────────────────────────────────────────────────────────────
// The screen shows code values through these keys. Where the record screen's
// words fit a file, they are the same keys (verifier.*, chain.*); where they
// say "this device", the file's own say "this file".

/** The summary line: `count` (valid signatures) for the all-valid lines, plurals. */
export function fileCheckSummary(check: Pick<EvidenceFileCheck, 'overall' | 'verification'>): { key: string; count?: number } {
  switch (check.overall) {
    case 'valid':
      return check.verification.photos.some((p) => p.status === 'not_on_device')
        ? { key: 'fileCheck.validPhotosNotInFile', count: check.verification.counts.valid }
        : { key: 'chain.checkValid', count: check.verification.counts.valid }
    case 'problem':
      return { key: 'chain.checkProblem' }
    case 'dev_key':
      return { key: 'chain.checkDevKey' }
    default:
      return { key: 'chain.checkUnsigned' }
  }
}

/** A link's result. A link whose only problem is the chain around it says the part before it is missing from this file. */
export function fileLinkStatusKey(link: Pick<LinkCheck, 'status' | 'problems' | 'signature_ok'>): string {
  return isChainOnlyProblem(link) ? 'fileCheck.chainBroken' : LINK_STATUS_KEYS[link.status]
}

/** A photo's result: matches, differs, or not in this file (with its signed fingerprint). */
export function filePhotoStatus(photo: Pick<PhotoCheck, 'status' | 'sha256' | 'signer'>): { key: string; fingerprint?: string } {
  if (photo.status === 'not_on_device') {
    return {
      key: photo.signer === 'parkproof' ? 'fileCheck.photoNotInFile' : 'fileCheck.photoNotInFileDevKey',
      fingerprint: shortFingerprint(photo.sha256),
    }
  }
  return { key: PHOTO_STATUS_KEYS[photo.status] }
}

/** A photo in the file that no valid signature carries. */
export const FILE_PHOTO_UNSIGNED_KEY = 'fileCheck.photoUnsigned'
