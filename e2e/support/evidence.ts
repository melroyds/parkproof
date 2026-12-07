// A second, independent checker for ParkProof's evidence file
// (parkproof-evidence-<id>.json, src/lib/evidence-bundle.ts), in Node with
// node:crypto, the way someone without ParkProof would check it:
//   - every link's signature: ECDSA P-256 with SHA-256 over the exact UTF-8
//     bytes of its canonical payload, DER signature, against the public key
//     fetched live from the site (/parkproof-public-key.pem);
//   - the chain: each addendum's parent_payload_sha256 is the SHA-256 of a
//     link one step before it, and its chain_key_sha256 is the one carried
//     forward from link 0;
//   - every photo whose bytes are included hashes to its fingerprint, and
//     that fingerprint is in the signed payload the file says it's in.
// tamperEvidence() makes a broken copy, to show the checks catch it.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BASE_URL, REPO_ROOT } from './env'

export const EVIDENCE_FILE_FORMAT = 'parkproof-evidence-file-v1'
const EVIDENCE_V1 = 'parkproof-evidence-v1'
const EVIDENCE_V2 = 'parkproof-evidence-v2'
const ADDENDUM = 'parkproof-addendum-v1'
const ALGORITHM = 'ECDSA_SHA_256'
const DEV_KEY_ALIAS = 'dev-ephemeral'
const HEX64 = /^[0-9a-f]{64}$/

export interface EvidenceFileLink {
  name: string
  seq: number
  kind: string
  schema: string
  key_alias: string
  algorithm: string
  signed_at: string
  canonical_payload: string
  canonical_payload_base64: string
  signature_base64: string
  parents: string[]
}

export interface EvidenceFilePhoto {
  sha256: string
  role: string
  signed_in: Array<{ link: string; field: string }>
  bytes: 'included' | 'not_on_this_device' | 'differ_from_fingerprint' | 'withheld_permit'
  media_type: string | null
  bytes_base64: string | null
}

export interface EvidenceFile {
  format: string
  record_id: string
  made_at_phone_clock: string
  public_key_url: string
  how_to_check: string
  about_signatures: string
  links: EvidenceFileLink[]
  parts_not_signed: Array<{ seq: number; kind: string; state: string }>
  photos: EvidenceFilePhoto[]
  permit: unknown
}

export interface LinkResult {
  name: string
  seq: number
  kind: string
  /** The signature over the payload bytes, against the public key. */
  signature: 'valid' | 'invalid'
  /** Anything else wrong with the link: payload, chain, names. Empty when the link is sound. */
  problems: string[]
}

export interface PhotoResult {
  sha256: string
  role: string
  bytes: EvidenceFilePhoto['bytes']
  /** The included bytes hash to the fingerprint. Null when the file has no bytes for it. */
  matches: boolean | null
  problems: string[]
}

export interface EvidenceReport {
  /** Every signature valid and no problem anywhere. */
  ok: boolean
  /** Every problem, link and photo ones included, one line each. */
  problems: string[]
  links: LinkResult[]
  photos: PhotoResult[]
  /** How many photos were re-hashed (their bytes were in the file). */
  photosChecked: number
}

/** The key in the repo (public/parkproof-public-key.pem), CR stripped. The live one should equal it. */
export const REPO_PUBLIC_KEY_PEM = readFileSync(path.join(REPO_ROOT, 'public', 'parkproof-public-key.pem'), 'utf8').replace(/\r/g, '')

const keyCache = new Map<string, Promise<string>>()

/** ParkProof's public key, fetched live from the site under test once per worker. */
export function fetchPublicKey(baseUrl: string = BASE_URL): Promise<string> {
  const url = `${baseUrl.replace(/\/+$/, '')}/parkproof-public-key.pem`
  let pending = keyCache.get(url)
  if (!pending) {
    pending = (async () => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`)
      const pem = (await response.text()).replace(/\r/g, '')
      const key = createPublicKey(pem)
      const curve = key.asymmetricKeyDetails?.namedCurve
      if (key.asymmetricKeyType !== 'ec' || curve !== 'prime256v1') {
        throw new Error(`${url} isn't a P-256 key (${key.asymmetricKeyType}, ${curve})`)
      }
      return pem
    })()
    pending.catch(() => keyCache.delete(url))
    keyCache.set(url, pending)
  }
  return pending
}

/** The file as an object, from a path, its text or the parsed JSON. */
export function readEvidenceFile(source: string | Buffer | EvidenceFile): EvidenceFile {
  if (typeof source === 'object' && !Buffer.isBuffer(source)) return source
  const text = Buffer.isBuffer(source)
    ? source.toString('utf8')
    : source.trimStart().startsWith('{')
      ? source
      : readFileSync(source, 'utf8')
  return JSON.parse(text) as EvidenceFile
}

const sha256Hex = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

function parse(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The chain key hash a link carries forward: null for a v1 link 0, the hex otherwise, undefined when malformed. */
function carriedChainHash(payload: Record<string, unknown> | null): string | null | undefined {
  if (!payload) return undefined
  if (payload.schema === EVIDENCE_V1) return null
  const h = payload.chain_key_sha256
  if (h === null && payload.schema === ADDENDUM) return null
  return typeof h === 'string' && HEX64.test(h) ? h : undefined
}

/** Does a signed payload carry this photo fingerprint at `field`? */
function payloadCarries(payload: Record<string, unknown> | null, field: string, sha256: string): boolean {
  if (!payload) return false
  if (!field.startsWith('data.')) return payload[field] === sha256
  const data = payload.data as Record<string, unknown> | undefined
  const value = data?.[field.slice('data.'.length)]
  const items = Array.isArray(value) ? value : [value]
  return items.some((p) => !!p && typeof p === 'object' && (p as { sha256?: unknown }).sha256 === sha256)
}

/** Every photo fingerprint a signed payload carries. */
function fingerprintsIn(seq: number, payload: Record<string, unknown> | null): string[] {
  if (!payload) return []
  if (seq === 0) {
    return ['sign_photo_sha256', 'car_photo_sha256', 'ambient_photo_sha256']
      .map((f) => payload[f])
      .filter((h): h is string => typeof h === 'string' && HEX64.test(h))
  }
  const data = (payload.data ?? {}) as Record<string, unknown>
  const out: string[] = []
  for (const key of ['photos', 'photo', 'return_photos']) {
    const value = data[key]
    for (const p of Array.isArray(value) ? value : [value]) {
      const h = p && typeof p === 'object' ? (p as { sha256?: unknown }).sha256 : undefined
      if (typeof h === 'string' && HEX64.test(h)) out.push(h)
    }
  }
  return out
}

/**
 * Check an evidence file against a public key (PEM). Pure: no network.
 * Use verifyEvidence() to fetch the live key first.
 */
export function verifyEvidenceFile(source: string | Buffer | EvidenceFile, publicKeyPem: string): EvidenceReport {
  const file = readEvidenceFile(source)
  const key = createPublicKey(publicKeyPem)
  const problems: string[] = []
  if (file.format !== EVIDENCE_FILE_FORMAT) problems.push(`format is "${file.format}", not ${EVIDENCE_FILE_FORMAT}`)
  const links = Array.isArray(file.links) ? file.links : []
  if (links.length === 0) problems.push('the file has no signed links')

  const payloads = new Map<string, Record<string, unknown> | null>()
  const hashes = new Map<string, string>()
  for (const link of links) {
    payloads.set(link.name, parse(link.canonical_payload))
    hashes.set(link.name, sha256Hex(Buffer.from(link.canonical_payload, 'utf8')))
  }
  const names = links.map((l) => l.name)
  if (new Set(names).size !== names.length) problems.push(`link names repeat: ${names.join(', ')}`)

  const linkResults: LinkResult[] = links.map((link) => {
    const issues: string[] = []
    const bytes = Buffer.from(link.canonical_payload, 'utf8')
    if (!Buffer.from(link.canonical_payload_base64 ?? '', 'base64').equals(bytes)) {
      issues.push('canonical_payload_base64 is not the payload text')
    }
    let valid: boolean
    try {
      valid = verifySignature('sha256', bytes, { key, dsaEncoding: 'der' }, Buffer.from(link.signature_base64, 'base64'))
    } catch {
      valid = false
    }
    if (link.algorithm !== ALGORITHM) issues.push(`algorithm is ${link.algorithm}`)
    if (link.key_alias === DEV_KEY_ALIAS) issues.push('signed with the development key')

    const payload = payloads.get(link.name) ?? null
    if (!payload) {
      issues.push('the payload is not JSON')
    } else {
      const schemas = link.seq === 0 ? [EVIDENCE_V1, EVIDENCE_V2] : [ADDENDUM]
      if (!schemas.includes(link.schema) || payload.schema !== link.schema) issues.push(`schema ${String(payload.schema)}`)
      if (payload.session_id !== file.record_id) issues.push('session_id is not the record_id')
      if (payload.signed_at !== link.signed_at) issues.push('signed_at differs from the payload')
      if (link.seq === 0 && payload.schema === EVIDENCE_V2 && carriedChainHash(payload) === undefined) {
        issues.push('link 0 has no chain_key_sha256')
      }
      if (link.seq > 0) {
        if (payload.seq !== link.seq) issues.push(`payload seq ${String(payload.seq)} is not ${link.seq}`)
        if (payload.kind !== link.kind) issues.push(`payload kind ${String(payload.kind)} is not ${link.kind}`)
        const parents = links.filter((l) => l.seq === link.seq - 1)
        const listed = [...(link.parents ?? [])].sort().join(',')
        const actual = parents.map((p) => p.name).sort().join(',')
        if (listed !== actual) issues.push(`parents listed as [${listed}], links at seq ${link.seq - 1} are [${actual}]`)
        const parent = parents.find((p) => hashes.get(p.name) === payload.parent_payload_sha256)
        if (parents.length === 0) issues.push('no link before it in the file')
        else if (!parent) issues.push('parent_payload_sha256 matches no link before it')
        else {
          const expected = carriedChainHash(payloads.get(parent.name) ?? null)
          if (expected === undefined || payload.chain_key_sha256 !== expected) issues.push('chain_key_sha256 differs from its parent')
        }
      }
    }
    for (const issue of issues) problems.push(`link ${link.name}: ${issue}`)
    if (!valid) problems.push(`link ${link.name}: the signature is not valid`)
    return { name: link.name, seq: link.seq, kind: link.kind, signature: valid ? 'valid' : 'invalid', problems: issues }
  })

  const photos = Array.isArray(file.photos) ? file.photos : []
  const listedHashes = new Set(photos.map((p) => p.sha256))
  for (const link of links) {
    for (const h of fingerprintsIn(link.seq, payloads.get(link.name) ?? null)) {
      if (!listedHashes.has(h)) problems.push(`link ${link.name} signs photo ${h.slice(0, 12)}, which the file doesn't list`)
    }
  }
  let photosChecked = 0
  const photoResults: PhotoResult[] = photos.map((photo) => {
    const issues: string[] = []
    if (!Array.isArray(photo.signed_in) || photo.signed_in.length === 0) issues.push('not signed in any link')
    for (const where of photo.signed_in ?? []) {
      if (!payloads.has(where.link)) issues.push(`signed_in names link ${where.link}, which isn't in the file`)
      else if (!payloadCarries(payloads.get(where.link) ?? null, where.field, photo.sha256)) {
        issues.push(`link ${where.link} doesn't carry it at ${where.field}`)
      }
    }
    let matches: boolean | null = null
    if (photo.bytes === 'included') {
      if (typeof photo.bytes_base64 !== 'string') issues.push('bytes are "included" but missing')
      else {
        photosChecked++
        matches = sha256Hex(Buffer.from(photo.bytes_base64, 'base64')) === photo.sha256
        if (!matches) issues.push("the bytes don't hash to the signed fingerprint")
      }
    }
    for (const issue of issues) problems.push(`photo ${photo.role} ${photo.sha256.slice(0, 12)}: ${issue}`)
    return { sha256: photo.sha256, role: photo.role, bytes: photo.bytes, matches, problems: issues }
  })

  return {
    ok: problems.length === 0 && linkResults.every((l) => l.signature === 'valid'),
    problems,
    links: linkResults,
    photos: photoResults,
    photosChecked,
  }
}

/** Fetch the live public key, then check the file. */
export async function verifyEvidence(
  source: string | Buffer | EvidenceFile,
  options: { baseUrl?: string; publicKeyPem?: string } = {},
): Promise<EvidenceReport> {
  const pem = options.publicKeyPem ?? (await fetchPublicKey(options.baseUrl))
  return verifyEvidenceFile(source, pem)
}

// ─── Tampering ─────────────────────────────────────────────────────────────

export type Tamper =
  /** Change one character in a link's signed text (its base64 kept in step), as the /verify page's tamper check does. */
  | { payloadOf: string }
  /** Flip one bit of a link's signature. */
  | { signatureOf: string }
  /** Change one byte of an included photo, found by fingerprint or role. */
  | { photo: string }
  /** Leave a link out: the link after it loses its parent. */
  | { dropLink: string }

/** A changed copy of the file. The original is left alone. */
export function tamperEvidence(source: string | Buffer | EvidenceFile, tamper: Tamper): EvidenceFile {
  const file = structuredClone(readEvidenceFile(source))
  const linkNamed = (name: string) => {
    const link = file.links.find((l) => l.name === name)
    if (!link) throw new Error(`The file has no link "${name}" (it has ${file.links.map((l) => l.name).join(', ')})`)
    return link
  }
  if ('payloadOf' in tamper) {
    const link = linkNamed(tamper.payloadOf)
    const text = link.canonical_payload
    // The first digit of a plain value (a phone time, a coordinate), changed
    // to another digit: still JSON, no longer what was signed. Digits in
    // signed_at, the schema name and the fingerprints are left alone, so
    // the signature is what fails, not a second check.
    const skip: Array<[number, number]> = []
    for (const m of text.matchAll(/"signed_at":"[^"]*"|"schema":"[^"]*"|"[0-9a-f]{64}"/g)) {
      skip.push([m.index, m.index + m[0].length])
    }
    let at = -1
    for (let i = 0; i < text.length && at < 0; i++) {
      if (/\d/.test(text[i]) && !skip.some(([from, to]) => i >= from && i < to)) at = i
    }
    if (at < 0) throw new Error(`Link ${link.name}'s payload has no digit to change`)
    const digit = text[at] === '9' ? '0' : String(Number(text[at]) + 1)
    link.canonical_payload = text.slice(0, at) + digit + text.slice(at + 1)
    link.canonical_payload_base64 = Buffer.from(link.canonical_payload, 'utf8').toString('base64')
  } else if ('signatureOf' in tamper) {
    const link = linkNamed(tamper.signatureOf)
    const sig = Buffer.from(link.signature_base64, 'base64')
    sig[sig.length - 1] ^= 0x01
    link.signature_base64 = sig.toString('base64')
  } else if ('photo' in tamper) {
    const photo = file.photos.find(
      (p) => p.bytes === 'included' && p.bytes_base64 && (p.sha256 === tamper.photo || p.role === tamper.photo),
    )
    if (!photo || !photo.bytes_base64) throw new Error(`No included photo "${tamper.photo}" to change`)
    const bytes = Buffer.from(photo.bytes_base64, 'base64')
    bytes[Math.floor(bytes.length / 2)] ^= 0x01
    photo.bytes_base64 = bytes.toString('base64')
  } else {
    linkNamed(tamper.dropLink)
    file.links = file.links.filter((l) => l.name !== tamper.dropLink)
  }
  return file
}
