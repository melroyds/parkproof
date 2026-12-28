// Test-only: a record signed by the REAL Lambda handler (lambda/index.js)
// with a fresh local P-256 key, and the evidence file the record screen
// writes for it (buildEvidenceFile), for the evidence file check's tests
// (design audit F31). Trust `publicKey` to check the file; without it, the
// check trusts only ParkProof's published key, and every signature fails.
import type { AddendumKind, ParkingSession, PhotoRef, SignatureBundle } from '../../types'
import { handleSignSession } from '../../../lambda/index.js'
import { ADDENDUM_SCHEMA, EVIDENCE_V2_SCHEMA } from '../../../lambda/addendum-schema.js'
import { buildEvidenceFile, type EvidenceFile, type PhotoBytes } from '../evidence-bundle'
import { buildArrivalContext, emptyLogDraft } from '../evidence-chain'
import { sha256HexBytes, sha256HexUtf8 } from '../hash'

const ECDSA = { name: 'ECDSA', hash: 'SHA-256' } as const
const PROD_ALIAS = 'alias/parkproof-evidence-signing'

const utf8 = (s: string) => new TextEncoder().encode(s)
export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))

/** Photo bytes, as a phone would keep them. */
export const SIGN_BYTES = utf8('the sign photo, as the phone kept it')
export const FRONT_BYTES = utf8('the front of the car when it was parked')
export const REAR_BYTES = utf8('the rear of the car on return')

export interface FileSigner {
  publicKey: CryptoKey
  /** Sign a link with the real Lambda handler, under `keyAlias` (ParkProof's KMS alias unless given). */
  sign: (body: Record<string, unknown>, keyAlias?: string) => Promise<SignatureBundle>
}

function derInteger(value: Uint8Array): number[] {
  let i = 0
  while (i < value.length - 1 && value[i] === 0) i++
  const body = Array.from(value.slice(i))
  if (body[0] & 0x80) body.unshift(0)
  return [0x02, body.length, ...body]
}

/** A fresh local signing key, used through the real Lambda handler. */
export async function createFileSigner(): Promise<FileSigner> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const NL = String.fromCharCode(10)
  const pem = ['-----BEGIN PUBLIC KEY-----', toBase64(spki).match(/.{1,64}/g)!.join(NL), '-----END PUBLIC KEY-----', ''].join(NL)
  const signDer = async (message: Uint8Array) => {
    const raw = new Uint8Array(await crypto.subtle.sign(ECDSA, pair.privateKey, message as Uint8Array<ArrayBuffer>))
    const r = derInteger(raw.slice(0, 32))
    const s = derInteger(raw.slice(32, 64))
    return new Uint8Array([0x30, r.length + s.length, ...r, ...s])
  }
  return {
    publicKey: pair.publicKey,
    sign: (body, keyAlias = PROD_ALIAS) =>
      handleSignSession({ body: JSON.stringify(body) }, { signer: ({ message }) => signDer(message), keyAlias, parentPublicKeys: [pem] }),
  }
}

export interface SignedRecord {
  session: ParkingSession
  /** The bytes of each signed photo, by fingerprint. */
  photoBytes: Map<string, PhotoBytes>
  shas: { sign: string; front: string; rear: string }
}

async function addLink(signer: FileSigner, session: ParkingSession, kind: AddendumKind, data: Record<string, unknown>, keyAlias?: string) {
  const signed = (session.addenda ?? []).filter((a) => a.bundle)
  const parent = signed.length ? signed[signed.length - 1].bundle! : session.signature!
  const seq = signed.length + 1
  const id = crypto.randomUUID()
  const captured_at = new Date().toISOString()
  const bundle = await signer.sign(
    {
      schema: ADDENDUM_SCHEMA,
      addendum_id: id,
      kind,
      session_id: session.id,
      seq,
      captured_at,
      chain_key: session.chain_key ?? null,
      parent: { canonical_payload: parent.canonical_payload, signature_base64: parent.signature_base64 },
      data,
    },
    keyAlias,
  )
  session.addenda = [...(session.addenda ?? []), { id, seq, kind, captured_at, data, bundle }]
}

/**
 * A record parked in Sydney with a signed link 0 (v2, with the sign photo),
 * its arrival context, a condition photo at parking and a departure with a
 * return photo: four links, three photos. `keyAlias` signs every link under
 * that alias ('dev-ephemeral' for development-key links).
 */
export async function signedRecord(signer: FileSigner, keyAlias?: string): Promise<SignedRecord> {
  const id = crypto.randomUUID()
  const now = Date.now()
  const shas = {
    sign: await sha256HexBytes(SIGN_BYTES),
    front: await sha256HexBytes(FRONT_BYTES),
    rear: await sha256HexBytes(REAR_BYTES),
  }
  const at = new Date(now - 30 * 60_000).toISOString()
  const session: ParkingSession = {
    id,
    arrived_at: at,
    location: { lat: -33.8688, lng: 151.2093, address: '1 Test St', source: 'gps', accuracy_meters: 8 },
    sign_photo: null,
    car_photo: null,
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    expires_at: new Date(now + 90 * 60_000).toISOString(),
    confidence: 'high',
    chain_key: 'ab'.repeat(32),
    photos: [{ role: 'sign', sha256: shas.sign, captured_at: at, source: 'camera_input' }],
    addenda: [],
  }
  session.signature = await signer.sign(
    {
      schema: EVIDENCE_V2_SCHEMA,
      session_id: id,
      arrived_at: at,
      expires_at: session.expires_at,
      location: session.location,
      rules: session.rules,
      chosen_label: null,
      confidence: 'high',
      no_sign: false,
      sign_photo_sha256: shas.sign,
      ambient_photo_sha256: null,
      car_photo_sha256: null,
      chain_key_sha256: await sha256HexUtf8(session.chain_key as string),
    },
    keyAlias,
  )
  const ref = (role: PhotoRef['role'], sha256: string): PhotoRef => ({ role, sha256, captured_at: at, source: 'camera_input' })
  await addLink(signer, session, 'arrival_context', buildArrivalContext(session, emptyLogDraft()) as unknown as Record<string, unknown>, keyAlias)
  await addLink(signer, session, 'condition', { when: 'parking', photos: [ref('condition-front', shas.front)], note: null }, keyAlias)
  await addLink(
    signer,
    session,
    'departure',
    { ended_at: new Date(now).toISOString(), location: null, distance_from_arrival_m: null, return_photos: [ref('return-rear', shas.rear)] },
    keyAlias,
  )
  const photoBytes = new Map<string, PhotoBytes>([
    [shas.sign, { type: 'image/jpeg', bytes: SIGN_BYTES }],
    [shas.front, { type: 'image/jpeg', bytes: FRONT_BYTES }],
    [shas.rear, { type: 'image/jpeg', bytes: REAR_BYTES }],
  ])
  return { session, photoBytes, shas }
}

/** The record's evidence file, as the record screen's "Download evidence file" writes it. */
export function evidenceFileFor(
  record: SignedRecord,
  photoBytes: ReadonlyMap<string, PhotoBytes | null> = record.photoBytes,
): Promise<EvidenceFile> {
  return buildEvidenceFile(record.session, { photoBytes, includePermit: false, now: Date.parse('2026-12-28T01:00:00Z') })
}
