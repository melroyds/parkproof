// @vitest-environment happy-dom
//
// The evidence file check (design audit F31). Each file here is written by
// the real evidence file code (buildEvidenceFile) for a chain signed by the
// real Lambda handler with a local P-256 test key, as verify.test.ts does,
// and checked with that key trusted. Then the file is changed the ways a
// reader's copy could be, and the check must say so: a payload, a
// signature, a photo, a photo's label, a link taken out, or a file that
// isn't the shape ParkProof writes at all.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { evidenceFileJson, type EvidenceFile, type PhotoBytes } from './evidence-bundle'
import { DEV_KEY_ALIAS } from './evidence-chain'
import { encodeDataUrl, sha256HexBytes } from './hash'
import { createMemoryPhotoBackend, putPhoto, setPhotoBackendForTests } from './photo-store'
import { shortFingerprint } from './session-photos'
import { base64Utf8 } from './signed-links'
import {
  FILE_PHOTO_UNSIGNED_KEY,
  MAX_EVIDENCE_FILE_BYTES,
  checkEvidenceFile,
  checkEvidenceFileText,
  fileCheckSummary,
  fileLinkStatusKey,
  filePhotoStatus,
  readEvidenceFile,
  type EvidenceFileCheck,
  type FileCheckOutcome,
} from './evidence-file-check'
import {
  SIGN_BYTES,
  createFileSigner,
  evidenceFileFor,
  signedRecord as signedRecordWith,
  toBase64 as b64,
  type FileSigner,
  type SignedRecord as Built,
} from './test-support/evidence-file-fixture'
import { resetVerifierForTests } from './verify'

let signer: FileSigner
const utf8 = (s: string) => new TextEncoder().encode(s)
const signedRecord = (keyAlias?: string) => signedRecordWith(signer, keyAlias)
const fileFor = (built: Built, photoBytes?: ReadonlyMap<string, PhotoBytes | null>) => evidenceFileFor(built, photoBytes)

/** A deep copy of a file, to change. */
const copy = (file: EvidenceFile): EvidenceFile => JSON.parse(JSON.stringify(file)) as EvidenceFile

const TRUST_TEST_KEY = () => ({ publicKeys: [signer.publicKey] })
const check = (file: EvidenceFile | string) =>
  checkEvidenceFileText(typeof file === 'string' ? file : evidenceFileJson(file), TRUST_TEST_KEY())

function checked(outcome: FileCheckOutcome): EvidenceFileCheck {
  if (outcome.kind !== 'checked') throw new Error(`expected a checked file, got ${outcome.kind}`)
  return outcome.check
}
const statuses = (c: EvidenceFileCheck) => c.verification.links.map((l) => `${l.kind}#${l.seq}:${l.status}`)
const photoStatuses = (c: EvidenceFileCheck) => c.verification.photos.map((p) => `${p.role}:${p.status}`).sort()

/** Change a link's payload text and its base64 copy together, as a careful editor would. */
function editPayload(file: EvidenceFile, index: number, from: string, to: string): EvidenceFile {
  const out = copy(file)
  const link = out.links[index]
  expect(link.canonical_payload).toContain(from)
  link.canonical_payload = link.canonical_payload.replace(from, to)
  link.canonical_payload_base64 = base64Utf8(link.canonical_payload)
  return out
}

beforeAll(async () => {
  signer = await createFileSigner()
})

beforeEach(() => {
  localStorage.clear()
  setPhotoBackendForTests(createMemoryPhotoBackend())
  resetVerifierForTests()
})

afterEach(() => {
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a file ParkProof wrote, unchanged', () => {
  it('every signature is valid, the chain holds and every photo matches its signed fingerprint', async () => {
    const built = await signedRecord()
    const result = checked(await check(await fileFor(built)))
    expect(statuses(result)).toEqual(['arrival#0:valid', 'arrival_context#1:valid', 'condition#2:valid', 'departure#3:valid'])
    expect(photoStatuses(result)).toEqual(['condition-front:matches', 'return-rear:matches', 'sign:matches'])
    expect(result.overall).toBe('valid')
    expect(result.unsignedPhotos).toEqual([])
    expect(fileCheckSummary(result)).toEqual({ key: 'chain.checkValid', count: 4 })
    // Link 0's signed place, for the screen to read signing times in its zone.
    expect(result.place).toEqual({ lat: -31.9523, lng: 115.8613 })
  })

  it('a photo the file has no bytes for is not compared, and the summary says some photos are not in the file', async () => {
    const built = await signedRecord()
    const file = await fileFor(built, new Map([...built.photoBytes].filter(([sha]) => sha !== built.shas.rear)))
    expect(file.photos.find((p) => p.sha256 === built.shas.rear)?.bytes).toBe('not_on_this_device')
    const result = checked(await check(file))
    expect(photoStatuses(result)).toEqual(['condition-front:matches', 'return-rear:not_on_device', 'sign:matches'])
    expect(result.overall).toBe('valid')
    expect(fileCheckSummary(result)).toEqual({ key: 'fileCheck.validPhotosNotInFile', count: 4 })
    const rear = result.verification.photos.find((p) => p.role === 'return-rear')!
    expect(filePhotoStatus(rear)).toEqual({ key: 'fileCheck.photoNotInFile', fingerprint: shortFingerprint(built.shas.rear) })
  })

  it("never reads this device's photos: the photos are the file's", async () => {
    const built = await signedRecord()
    // This device holds the record's sign photo, as the driver's own phone would.
    await putPhoto(built.session.id, encodeDataUrl('image/jpeg', SIGN_BYTES))
    const file = await fileFor(built, new Map([...built.photoBytes].filter(([sha]) => sha !== built.shas.sign)))
    const result = checked(await check(file))
    expect(result.verification.photos.find((p) => p.role === 'sign')?.status).toBe('not_on_device')
  })

  it("trusts only ParkProof's published key unless told otherwise: a test key's signatures don't pass", async () => {
    const built = await signedRecord()
    const result = checked(await checkEvidenceFileText(evidenceFileJson(await fileFor(built))))
    expect(result.verification.links.every((l) => l.status === 'invalid' && l.problems.includes('signature'))).toBe(true)
    expect(result.overall).toBe('problem')
    expect(fileCheckSummary(result)).toEqual({ key: 'chain.checkProblem' })
  })

  it('makes no network request', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('no network in the check')
    })
    vi.stubGlobal('fetch', fetch)
    const built = await signedRecord()
    checked(await check(await fileFor(built)))
    expect(fetch).not.toHaveBeenCalled()
  })

  it("takes the record id from link 0's signed payload, not the file's own label", async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.record_id = 'someone-else'
    expect(checked(await check(file)).overall).toBe('valid')
  })

  it('lists the parts the file says are not signed, by seq, and they change nothing', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.parts_not_signed = [
      { seq: 5, kind: 'handover', state: 'pending' },
      { seq: 4, kind: 'compliance', state: 'rejected' },
    ]
    const result = checked(await check(file))
    expect(result.partsNotSigned).toEqual([
      { seq: 4, kind: 'compliance', state: 'rejected' },
      { seq: 5, kind: 'handover', state: 'pending' },
    ])
    expect(result.overall).toBe('valid')
  })
})

describe('a file that was changed', () => {
  it('a payload edited with its base64 copy: that part fails its signature, and the part after it loses its place', async () => {
    const built = await signedRecord()
    const file = editPayload(await fileFor(built), 2, '"when":"parking"', '"when":"return"')
    const result = checked(await check(file))
    expect(statuses(result)).toEqual(['arrival#0:valid', 'arrival_context#1:valid', 'condition#2:invalid', 'departure#3:invalid'])
    const [, , changed, next] = result.verification.links
    expect(changed.problems).toContain('signature')
    expect(fileLinkStatusKey(changed)).toBe('verifier.link.invalid')
    // Its own signature is good: only the part before it doesn't match, in this file.
    expect(next.problems).toEqual(['parent_hash'])
    expect(fileLinkStatusKey(next)).toBe('fileCheck.chainBroken')
    expect(result.overall).toBe('problem')
  })

  it('an address edited in link 0 fails link 0', async () => {
    const built = await signedRecord()
    const file = editPayload(await fileFor(built), 0, '1 Test St', '9 Other St')
    const result = checked(await check(file))
    expect(result.verification.links[0].status).toBe('invalid')
    expect(result.verification.links[0].problems).toContain('signature')
  })

  it('a signature changed fails that part', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    const other = file.links[2].signature_base64
    file.links[1].signature_base64 = other
    const result = checked(await check(file))
    expect(result.verification.links[1].status).toBe('invalid')
    expect(result.verification.links[1].problems).toContain('signature')
  })

  it('a photo whose bytes changed is not the photo that was signed', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    const front = file.photos.find((p) => p.sha256 === built.shas.front)!
    front.bytes_base64 = b64(utf8('a different photo'))
    const result = checked(await check(file))
    expect(photoStatuses(result)).toContain('condition-front:differs')
    expect(filePhotoStatus(result.verification.photos.find((p) => p.status === 'differs')!)).toEqual({
      key: 'verifier.photo.differs',
    })
    expect(result.overall).toBe('problem')
  })

  it("a photo swapped with its label changed to match: the signed photo isn't in the file, and the new one carries no signature", async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    const front = file.photos.find((p) => p.sha256 === built.shas.front)!
    const swapped = utf8('a photo someone else took')
    front.bytes_base64 = b64(swapped)
    front.sha256 = await sha256HexBytes(swapped)
    const result = checked(await check(file))
    expect(photoStatuses(result)).toContain('condition-front:not_on_device')
    expect(result.unsignedPhotos).toEqual([{ role: 'condition-front', sha256: front.sha256 }])
    expect(result.overall).toBe('problem')
    expect(FILE_PHOTO_UNSIGNED_KEY).toBe('fileCheck.photoUnsigned')
  })

  it('a link taken out: the part after it loses its place', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.links.splice(2, 1)
    const result = checked(await check(file))
    const departure = result.verification.links.find((l) => l.kind === 'departure')!
    expect(departure.problems).toEqual(['parent_missing'])
    expect(fileLinkStatusKey(departure)).toBe('fileCheck.chainBroken')
    expect(result.overall).toBe('problem')
  })

  it('link 0 taken out: the file is not one ParkProof writes', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.links.shift()
    expect(await check(file)).toEqual({ kind: 'unreadable' })
  })

  it('a readable payload that is no longer its base64 copy: the file is not read at all', async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.links[0].canonical_payload = file.links[0].canonical_payload.replace('1 Test St', '9 Other St')
    expect(await check(file)).toEqual({ kind: 'unreadable' })
  })

  it("a link's unsigned labels (kind, name) don't change what is checked: the signed payload is", async () => {
    const built = await signedRecord()
    const file = copy(await fileFor(built))
    file.links[2].kind = 'handover'
    file.links[2].name = '9'
    const result = checked(await check(file))
    expect(result.verification.links[2].kind).toBe('condition')
    expect(result.overall).toBe('valid')
  })
})

describe('development keys', () => {
  it('a file signed with a development key is never valid, and its photos say so', async () => {
    const built = await signedRecord(DEV_KEY_ALIAS)
    const file = await fileFor(built, new Map([...built.photoBytes].filter(([sha]) => sha !== built.shas.rear)))
    const result = checked(await check(file))
    expect(result.verification.links.every((l) => l.status === 'dev_key')).toBe(true)
    expect(result.overall).toBe('dev_key')
    expect(fileCheckSummary(result)).toEqual({ key: 'chain.checkDevKey' })
    const rear = result.verification.photos.find((p) => p.role === 'return-rear')!
    expect(filePhotoStatus(rear).key).toBe('fileCheck.photoNotInFileDevKey')
  })
})

describe('strict reading: anything that is not the shape ParkProof writes is unreadable', () => {
  let good: EvidenceFile
  beforeEach(async () => {
    good = await fileFor(await signedRecord())
  })

  const variants: Array<[string, (f: Record<string, unknown> & EvidenceFile) => unknown]> = [
    ['another format', (f) => ({ ...f, format: 'parkproof-evidence-file-v2' })],
    ['no record id', (f) => ({ ...f, record_id: '' })],
    ['links not a list', (f) => ({ ...f, links: {} })],
    ['no links', (f) => ({ ...f, links: [] })],
    ['two links at 0', (f) => ({ ...f, links: [f.links[0], ...f.links] })],
    ['link 0 labelled as another kind', (f) => ({ ...f, links: [{ ...f.links[0], kind: 'condition' }, ...f.links.slice(1)] })],
    ['a seq that is not a whole number', (f) => ({ ...f, links: [f.links[0], { ...f.links[1], seq: 1.5 }, ...f.links.slice(2)] })],
    ['a signature that is not text', (f) => ({ ...f, links: [{ ...f.links[0], signature_base64: 42 }, ...f.links.slice(1)] })],
    ['a payload that is not text', (f) => ({ ...f, links: [{ ...f.links[0], canonical_payload: { a: 1 } }, ...f.links.slice(1)] })],
    ['no parents list', (f) => ({ ...f, links: [{ ...f.links[0], parents: 'none' }, ...f.links.slice(1)] })],
    ['photos not a list', (f) => ({ ...f, photos: null })],
    ['a photo fingerprint that is not hex', (f) => ({ ...f, photos: [{ ...f.photos[0], sha256: 'zz'.repeat(32) }] })],
    ['an unknown photo role', (f) => ({ ...f, photos: [{ ...f.photos[0], role: 'selfie' }] })],
    ['included bytes that are missing', (f) => ({ ...f, photos: [{ ...f.photos[0], bytes_base64: null }] })],
    ['included bytes that are not base64', (f) => ({ ...f, photos: [{ ...f.photos[0], bytes_base64: '<img src=x onerror=alert(1)>' }] })],
    ['bytes for a photo the file says it left out', (f) => ({ ...f, photos: [{ ...f.photos[0], bytes: 'withheld_permit' }] })],
    ['the same photo twice', (f) => ({ ...f, photos: [f.photos[0], f.photos[0]] })],
    ['no parts-not-signed list', (f) => ({ ...f, parts_not_signed: undefined })],
    ['a part not signed in an unknown state', (f) => ({ ...f, parts_not_signed: [{ seq: 4, kind: 'handover', state: 'lost' }] })],
  ]
  it.each(variants)('%s', async (_name, change) => {
    const changed = change(copy(good) as Record<string, unknown> & EvidenceFile)
    expect(readEvidenceFile(changed)).toBeNull()
    expect(await check(JSON.stringify(changed))).toEqual({ kind: 'unreadable' })
  })

  it('text that is not JSON, and JSON that is not an object', async () => {
    expect(await check('not json at all')).toEqual({ kind: 'unreadable' })
    expect(await check('[]')).toEqual({ kind: 'unreadable' })
    expect(await check('null')).toEqual({ kind: 'unreadable' })
  })

  it('fields the check does not use are left alone', async () => {
    const file = { ...copy(good), permit: { anything: true }, made_at_phone_clock: 7, extra: 'kept out' }
    expect(checked(await check(JSON.stringify(file))).overall).toBe('valid')
  })
})

describe('the file a reader chooses', () => {
  const blob = (text: string, name = 'evidence.json', type = 'application/json') => new File([text], name, { type })

  it('reads a chosen evidence file and checks it', async () => {
    const built = await signedRecord()
    const outcome = await checkEvidenceFile(blob(evidenceFileJson(await fileFor(built))), TRUST_TEST_KEY())
    expect(checked(outcome).overall).toBe('valid')
  })

  it('a file with a UTF-8 byte order mark in front still reads', async () => {
    const built = await signedRecord()
    const text = String.fromCharCode(0xfeff) + evidenceFileJson(await fileFor(built))
    expect(checked(await checkEvidenceFile(blob(text), TRUST_TEST_KEY())).overall).toBe('valid')
  })

  it('a PDF is named as one, by its first bytes, its type or its name', async () => {
    expect(await checkEvidenceFile(blob('%PDF-1.3\n%stuff', 'record.bin', ''))).toEqual({ kind: 'pdf' })
    expect(await checkEvidenceFile(blob('{}', 'record.json', 'application/pdf'))).toEqual({ kind: 'pdf' })
    expect(await checkEvidenceFile(blob('{}', 'Record.PDF', ''))).toEqual({ kind: 'pdf' })
  })

  it('a file over the size cap is not read at all', async () => {
    const read = vi.fn(() => {
      throw new Error('read')
    })
    const huge = { size: MAX_EVIDENCE_FILE_BYTES + 1, type: '', slice: read, text: read, arrayBuffer: read } as unknown as Blob
    expect(await checkEvidenceFile(huge)).toEqual({ kind: 'too_big' })
    expect(read).not.toHaveBeenCalled()
  })

  it('a browser with no WebCrypto checks nothing and says so', async () => {
    const built = await signedRecord()
    const text = evidenceFileJson(await fileFor(built))
    vi.stubGlobal('crypto', {})
    expect(await checkEvidenceFileText(text)).toEqual({ kind: 'unavailable' })
  })
})
