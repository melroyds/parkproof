// @vitest-environment happy-dom
//
// A record deleted on one device must not come back from another (the
// owner's test step C11, XDEL-1). The delete used to remove the server's
// row, and a device that still held the record found no row in its next
// listing and uploaded it again. The server now keeps a tombstone ("Deleted
// records" in lambda/cloud-sync.js), and this device removes its copy only
// when the server says so (record-removal.ts, "Records deleted on another
// device" in sync.ts):
//   - a listing names it in `deleted`, on a pull on return or a full sync;
//   - an upload or a photo presign of it is refused with 409
//     ERR_RECORD_DELETED (the row still goes after a refused presign, so the
//     server sweeps the record's photos again);
// and it goes the way a delete here does: the record, its photo-store
// photos, its signing state, its upload markers, its push reminders (the
// owner-only cancel, while one may still fire) and its in-tab reminders. A
// shared copy is never removed, and a failed or refused listing removes
// nothing. Uploads go through the real server merge (test-support/fake-cloud.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParkingSession, PhotoRef, SignatureBundle, SignedAddendum } from '../types'
import type { PushCancelResult } from './push'

const { getIdToken } = vi.hoisted(() => ({ getIdToken: vi.fn(async (): Promise<string | null> => null) }))
const mocks = vi.hoisted(() => ({
  cancelPushReminders: vi.fn(async (): Promise<PushCancelResult> => ({ ok: true, deleted: 1 })),
  cancelInTabReminders: vi.fn(() => 0),
}))
vi.mock('./auth', () => ({ getIdToken }))
vi.mock('./api', () => ({ endpointUrl: (p: string) => `/api${p}` }))
vi.mock('./push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./push')>()),
  cancelPushReminders: mocks.cancelPushReminders,
}))
vi.mock('./notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./notifications')>()),
  cancelInTabReminders: mocks.cancelInTabReminders,
}))

import { ERR_RECORD_DELETED } from '../../lambda/cloud-sync.js'
import {
  ACCOUNT_DELETED_EVENT,
  RECORD_DELETED_ERROR,
  mirrorSessionToCloud,
  performInitialSync,
  refUploadMarker,
  resetSyncForTests,
  uploadSession,
  uploadedPhotoMarkers,
} from './sync'
import { RECORD_DELETED_ELSEWHERE_EVENT, removeRecordDeletedElsewhere } from './record-removal'
import { RECORDS_CHANGED_EVENT, getSession, loadSessions, saveSession } from './storage'
import { createMemoryPhotoBackend, putPhoto, setPhotoBackendForTests } from './photo-store'
import { isEndedOnThisDevice, markEndedOnThisDevice, resetSigningQueueForTests, whenSigningIdle } from './signing'
import { createFakeCloud, fakeIdToken, type FakeCloud } from './test-support/fake-cloud'

// happy-dom's localStorage can't be spied on (see CLAUDE.md): a Map-backed
// Storage whose writes can be made to fail per key, and whose reads are
// counted per key.
const backing = new Map<string, string>()
const failWrites = new Set<string>()
const reads = new Map<string, number>()
const fakeLocalStorage: Storage = {
  get length() {
    return backing.size
  },
  clear() {
    backing.clear()
  },
  getItem(key: string) {
    reads.set(key, (reads.get(key) ?? 0) + 1)
    return backing.has(key) ? backing.get(key)! : null
  },
  key(index: number) {
    return Array.from(backing.keys())[index] ?? null
  },
  removeItem(key: string) {
    backing.delete(key)
  },
  setItem(key: string, value: string) {
    if (failWrites.has(key)) throw new DOMException('Quota exceeded', 'QuotaExceededError')
    backing.set(key, String(value))
  },
}
Object.defineProperty(globalThis, 'localStorage', { value: fakeLocalStorage, configurable: true, writable: true })

const USER = 'user-1'
const SESSIONS_KEY = 'parkproof.sessions.v1'
const SIGNING_STATE_KEY = 'parkproof.signing.state.v2'
const R = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const OTHER = '1b2c3d4e-5f60-4b7c-9d8e-0f1a2b3c4d5e'
let cloud: FakeCloud
let photos: ReturnType<typeof createMemoryPhotoBackend>

const jpeg = (text: string) => 'data:image/jpeg;base64,' + btoa(text)
const ref = (role: PhotoRef['role'], sha256: string): PhotoRef => ({
  role,
  sha256,
  captured_at: '2026-12-28T00:59:00.000Z',
  source: 'camera_input',
})

/** An active record: it expires in an hour, so a push reminder for it may still fire. */
function record(id: string, overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id,
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: null,
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    confidence: 'high',
    ...overrides,
  }
}

function signedAddendum(id: string, seq: number): SignedAddendum {
  const bundle: SignatureBundle = {
    schema: 'parkproof-addendum-v1',
    signed_at: '2026-12-28T01:00:05.000Z',
    algorithm: 'ECDSA_SHA_256',
    key_alias: 'alias/parkproof-evidence-signing',
    canonical_payload: JSON.stringify({ schema: 'parkproof-addendum-v1', addendum_id: id }),
    signature_base64: `sig-${id}`,
  }
  return { id, seq, kind: 'condition', captured_at: '2026-12-28T01:00:00.000Z', data: { n: seq }, bundle }
}

/** Another device deletes the record: the server's own delete (a tombstone, the photos swept). */
async function deleteOnAnotherDevice(id: string): Promise<void> {
  const res = await cloud.fetch('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ session_id: id }) })
  expect(res.status).toBe(200)
  cloud.calls.length = 0
}

/** A record saved here with a photo in the photo store, uploaded once, so its upload marker is set. */
async function savedAndUploaded(id: string, overrides: Partial<ParkingSession> = {}): Promise<string> {
  const sha = await putPhoto(id, jpeg(`photo of ${id}`))
  saveSession(record(id, { photos: [ref('car', sha)], ...overrides }))
  await uploadSession(getSession(id)!)
  expect(uploadedPhotoMarkers(USER).has(refUploadMarker(id, sha))).toBe(true)
  return sha
}

const photoKeys = (id: string) => [...photos.records.keys()].filter((k) => k.startsWith(`${id}/`))
const signingStateHas = (id: string) => id in JSON.parse(localStorage.getItem(SIGNING_STATE_KEY) ?? '{}')
const callsTo = (path: string) => cloud.calls.filter((c) => c.url.endsWith(path))

/**
 * What the app hears meanwhile: every RECORD_DELETED_ELSEWHERE_EVENT's id
 * and every records-changed id, in order, and how many times it was told
 * an account was deleted (which signs a device out).
 */
function listen() {
  const heard = { removed: [] as string[], changed: [] as Array<string | null>, signedOut: 0, stop: () => {} }
  const onRemoved = (e: Event) => heard.removed.push((e as CustomEvent<{ id: string }>).detail.id)
  const onChanged = (e: Event) => heard.changed.push((e as CustomEvent<{ id: string | null }>).detail.id)
  const onSignedOut = () => {
    heard.signedOut += 1
  }
  window.addEventListener(RECORD_DELETED_ELSEWHERE_EVENT, onRemoved)
  window.addEventListener(RECORDS_CHANGED_EVENT, onChanged)
  window.addEventListener(ACCOUNT_DELETED_EVENT, onSignedOut)
  heard.stop = () => {
    window.removeEventListener(RECORD_DELETED_ELSEWHERE_EVENT, onRemoved)
    window.removeEventListener(RECORDS_CHANGED_EVENT, onChanged)
    window.removeEventListener(ACCOUNT_DELETED_EVENT, onSignedOut)
  }
  return heard
}

/** Gone from this device the way a delete here removes a record. */
async function expectRemovedHere(id: string): Promise<void> {
  expect(getSession(id)).toBeUndefined()
  expect(mocks.cancelInTabReminders).toHaveBeenCalledWith(id)
  expect(mocks.cancelPushReminders).toHaveBeenCalledWith(id)
  expect(signingStateHas(id)).toBe(false)
  expect(isEndedOnThisDevice(id)).toBe(false)
  await vi.waitFor(() => expect(photoKeys(id)).toEqual([]))
}

beforeEach(() => {
  localStorage.clear()
  failWrites.clear()
  resetSyncForTests()
  resetSigningQueueForTests()
  cloud = createFakeCloud(USER)
  getIdToken.mockImplementation(async () => fakeIdToken(USER))
  photos = createMemoryPhotoBackend()
  setPhotoBackendForTests(photos)
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => cloud.fetch(input, init)))
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(async () => {
  await whenSigningIdle()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe('a listing that names a record deleted on another device', () => {
  it('removes it here on a pull on return: the record, photos, signing state, reminders, and tells open screens', async () => {
    await savedAndUploaded(R, { addenda: [signedAddendum('a1', 1)] })
    markEndedOnThisDevice(R)
    expect(signingStateHas(R)).toBe(true)
    await savedAndUploaded(OTHER)
    await deleteOnAnotherDevice(R)
    const heard = listen()

    const result = await performInitialSync({ uploadLocalOnly: false })
    heard.stop()

    await expectRemovedHere(R)
    expect(result.removed).toBe(1)
    expect(heard.removed).toEqual([R])
    // Home's card and the lists re-read storage through the records-changed event.
    expect(heard.changed).toContain(R)
    // Nothing of it went to the cloud again, and no device signed out.
    expect(callsTo('/sessions/upload')).toEqual([])
    expect(callsTo('/photos/presign')).toEqual([])
    expect(heard.signedOut).toBe(0)
    // The other record is untouched.
    expect(getSession(OTHER)).toBeDefined()
    expect(photoKeys(OTHER)).toHaveLength(1)
  })

  it('removes it on the full sync at app start too, before the local-only uploads: it never goes back up', async () => {
    await savedAndUploaded(R)
    await deleteOnAnotherDevice(R)
    // A record whose upload never landed still goes up, as before.
    saveSession(record(OTHER))

    const result = await performInitialSync()

    expect(getSession(R)).toBeUndefined()
    expect(result.removed).toBe(1)
    expect(callsTo('/sessions/upload').map((c) => (c.body as { session: { id: string } }).session.id)).toEqual([OTHER])
    expect(callsTo('/photos/presign').every((c) => (c.body as { session_id: string }).session_id !== R)).toBe(true)
    expect(cloud.rows.has(R)).toBe(false)
    expect(cloud.rows.has(OTHER)).toBe(true)
  })

  it('removes nothing that is not here, and never a shared copy, whose id is its own', async () => {
    const copy = record('copy-1', {
      shared_from: {
        original_session_id: R,
        received_at: new Date().toISOString(),
        shared_at: null,
        arrival_bundle: null,
        snapshot: {},
      },
    })
    saveSession(copy)
    // The original is deleted, and (made up, as ids never meet) so is an id equal to the copy's own.
    cloud.deleted.set(R, '2026-12-28T01:00:00.000Z')
    cloud.deleted.set('copy-1', '2026-12-28T01:00:00.000Z')
    const heard = listen()

    const result = await performInitialSync({ uploadLocalOnly: false })
    heard.stop()

    expect(getSession('copy-1')).toEqual(copy)
    expect(result.removed).toBe(0)
    expect(heard.removed).toEqual([])
    expect(mocks.cancelInTabReminders).not.toHaveBeenCalled()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
  })

  it('checks a listing that names hundreds of deleted records against one read of the records here', async () => {
    // Tombstones never expire: a driver who deletes records for a year can
    // have hundreds, named in every listing.
    saveSession(record(R))
    for (let i = 0; i < 300; i++) cloud.deleted.set(`gone-${i}`, '2026-12-28T01:00:00.000Z')
    cloud.deleted.set(R, '2026-12-28T01:00:00.000Z')
    reads.clear()

    const result = await performInitialSync({ uploadLocalOnly: false })

    expect(result.removed).toBe(1)
    expect(getSession(R)).toBeUndefined()
    // Not once per tombstone: each read parses every record on the device.
    expect(reads.get(SESSIONS_KEY) ?? 0).toBeLessThan(20)
  })

  it('a failed listing, or one refused because the account was deleted, removes nothing', async () => {
    await savedAndUploaded(R)
    await deleteOnAnotherDevice(R)
    const real = cloud.fetch
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const answer of [
      () => new Response('{"error":"ERR_INTERNAL"}', { status: 503 }),
      () => new Response('{"error":"ERR_ACCOUNT_DELETED"}', { status: 410 }),
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn((input: string, init?: RequestInit) => (input.endsWith('/sessions/list') ? Promise.resolve(answer()) : real(input, init))),
      )
      const result = await performInitialSync({ uploadLocalOnly: false })
      expect(result.listFailed).toBe(true)
      expect(result.removed ?? 0).toBe(0)
      expect(getSession(R)).toBeDefined()
    }
    expect(mocks.cancelInTabReminders).not.toHaveBeenCalled()
  })

  it('a listed row that has deleted_at is a tombstone, never a record: a server from before tombstones lists them with the records', async () => {
    cloud.keepsTombstones = false
    saveSession(record(R))
    // That server lists every row of the partition, tombstones included.
    cloud.rows.set(R, { id: R, deleted_at: '2026-12-28T01:00:00.000Z' })
    cloud.rows.set(OTHER, { id: OTHER, deleted_at: '2026-12-28T01:00:00.000Z' })

    const result = await performInitialSync({ uploadLocalOnly: false })

    expect(getSession(R)).toBeUndefined()
    expect(getSession(OTHER)).toBeUndefined()
    expect(result).toMatchObject({ removed: 1, pulled: 0, alreadyInSync: 0 })
  })

  it('a listing that read the record live before the delete, answered only after an upload refusal removed it, does not pull it back', async () => {
    await savedAndUploaded(R)
    // The listing is read on the server, then held on its way back.
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let read = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const response = await cloud.fetch(input, init)
        if (input.endsWith('/sessions/list') && !read) {
          read = true
          await held
        }
        return response
      }),
    )
    const run = performInitialSync({ uploadLocalOnly: false })
    await vi.waitFor(() => expect(read).toBe(true))
    // Meanwhile another device deletes it, and this device's next upload of it is refused.
    await cloud.fetch('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ session_id: R }) })
    await expect(uploadSession(getSession(R)!)).rejects.toThrow(`API 409: ${ERR_RECORD_DELETED}`)
    expect(getSession(R)).toBeUndefined()

    release()
    const result = await run
    expect(result.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
  })
})

describe('an upload or a presign refused because the record was deleted', () => {
  it('removes it here the same way, with its upload markers, and signs nothing out', async () => {
    const sha = await savedAndUploaded(R)
    markEndedOnThisDevice(R)
    await deleteOnAnotherDevice(R)
    const heard = listen()

    // This device hasn't listed since: a signature landing mirrors it.
    await expect(uploadSession(getSession(R)!)).rejects.toThrow(`API 409: ${ERR_RECORD_DELETED}`)
    heard.stop()

    await expectRemovedHere(R)
    expect(uploadedPhotoMarkers(USER).has(refUploadMarker(R, sha))).toBe(false)
    expect(heard.removed).toEqual([R])
    expect(heard.signedOut).toBe(0)
    // The refused row was the one upload: the cloud keeps the tombstone.
    expect(callsTo('/sessions/upload')).toHaveLength(1)
    expect(cloud.rows.has(R)).toBe(false)
    expect(cloud.deleted.has(R)).toBe(true)
  })

  it('a refused presign sends no photo still waiting, still sends the row (so the server sweeps again), and removes the record', async () => {
    const shas: string[] = []
    for (let i = 0; i < 6; i++) shas.push(await putPhoto(R, jpeg(`angle ${i}`)))
    saveSession(record(R, { photos: shas.map((sha) => ref('condition-front', sha)) }))
    await deleteOnAnotherDevice(R)
    // A photo presigned before the delete lands after its sweep.
    cloud.putObject(`${USER}/${R}/p/${'e'.repeat(64)}.jpg`, jpeg('late'))

    await expect(uploadSession(getSession(R)!)).rejects.toThrow(`API 409: ${ERR_RECORD_DELETED}`)

    // Four at once (the photo limiter): the two still waiting were never asked for.
    expect(callsTo('/photos/presign')).toHaveLength(4)
    expect(cloud.photoPuts()).toEqual([])
    expect(callsTo('/sessions/upload')).toHaveLength(1)
    expect([...cloud.objects.keys()]).toEqual([])
    expect(getSession(R)).toBeUndefined()
    expect(getSession(R)?.photo_sync_failed).toBeUndefined()
  })

  it('a refused presign removes the record even when the row then fails for another reason', async () => {
    const sha = await putPhoto(R, jpeg('the car'))
    saveSession(record(R, { photos: [ref('car', sha)] }))
    await deleteOnAnotherDevice(R)
    const real = cloud.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) =>
        input.endsWith('/sessions/upload') ? Promise.reject(new TypeError('Failed to fetch')) : real(input, init),
      ),
    )
    await expect(uploadSession(getSession(R)!)).rejects.toThrow('Failed to fetch')
    expect(getSession(R)).toBeUndefined()
  })

  it('a row refused for any other reason removes nothing', async () => {
    saveSession(record(R))
    const real = cloud.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) =>
        input.endsWith('/sessions/upload')
          ? Promise.resolve(new Response('{"error":"ERR_CONFLICT: try again"}', { status: 409 }))
          : real(input, init),
      ),
    )
    await expect(uploadSession(getSession(R)!)).rejects.toThrow('API 409: ERR_CONFLICT')
    expect(getSession(R)).toBeDefined()
    expect(mocks.cancelInTabReminders).not.toHaveBeenCalled()
  })

  it('the mirror after a save or a change reports no photo failure and promises no retry: the record is gone', async () => {
    saveSession(record(R))
    await deleteOnAnotherDevice(R)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(mirrorSessionToCloud(getSession(R)!)).resolves.toEqual({ photoFailed: false })
    expect(getSession(R)).toBeUndefined()
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('will retry'), expect.anything())
    expect(console.info).toHaveBeenCalledWith(`[sync] ${R} was deleted, so it is gone from this device too`)
  })
})

describe('removeRecordDeletedElsewhere', () => {
  it('cancels push reminders only while one may still fire: active, or a booked time still ahead', () => {
    const now = Date.now()
    const ended = (id: string, fire_at?: string) =>
      record(id, {
        expires_at: new Date(now - 3 * 3600_000).toISOString(),
        ended_at: new Date(now - 2 * 3600_000).toISOString(),
        ...(fire_at ? { push_reminders: [{ fire_at }] } : {}),
      })
    saveSession(ended('old-1', new Date(now - 4 * 3600_000).toISOString()))
    saveSession(ended('ahead-1', new Date(now + 3600_000).toISOString()))
    saveSession(record('active-1'))

    expect(removeRecordDeletedElsewhere('old-1', now)).toBe(true)
    expect(removeRecordDeletedElsewhere('ahead-1', now)).toBe(true)
    expect(removeRecordDeletedElsewhere('active-1', now)).toBe(true)

    expect(mocks.cancelPushReminders.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['ahead-1', 'active-1'])
    // In-tab reminders are only in this tab's memory: always cancelled.
    expect(mocks.cancelInTabReminders.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['old-1', 'ahead-1', 'active-1'])
    expect(loadSessions()).toEqual([])
  })

  it('leaves a record it cannot remove (storage refuses the write) as it was, and a sync carries on', async () => {
    saveSession(record(R))
    saveSession(record(OTHER))
    cloud.deleted.set(R, '2026-12-28T01:00:00.000Z')
    failWrites.add(SESSIONS_KEY)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const heard = listen()

    expect(removeRecordDeletedElsewhere(R)).toBe(false)
    const result = await performInitialSync({ uploadLocalOnly: false })
    heard.stop()

    expect(result.removed).toBe(0)
    expect(getSession(R)).toBeDefined()
    expect(heard.removed).toEqual([])
    expect(mocks.cancelInTabReminders).not.toHaveBeenCalled()
    expect(mocks.cancelPushReminders).not.toHaveBeenCalled()
  })
})

describe('the refusal the client knows', () => {
  it("is the server's own code", () => {
    expect(RECORD_DELETED_ERROR).toBe(ERR_RECORD_DELETED)
  })
})
