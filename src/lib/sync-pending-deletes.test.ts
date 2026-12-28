// @vitest-environment happy-dom
//
// A delete made offline or signed out must not come back. The record went
// from this device, but its delete never reached the server: deleteCloudSession
// marked it settled even when it failed, and once the grace was over the
// first listing pulled the live row back, within a minute of reconnecting.
// A signed-out delete never sent anything at all. Now every delete of the
// driver's own records is kept (pending-deletes.ts) until a 2xx from
// /sessions/delete, and after a listing that succeeded the sync ("Deletes
// the server hasn't confirmed" in sync.ts):
//   - never pulls or merges a pending id;
//   - deletes again an id the listing has live, with the listing's account;
//   - forgets, with no request, an id the listing names deleted or doesn't
//     have at all (no account gets a tombstone for a record it never held);
//   - judges only deletes noted before the listing started.
// A failed listing changes nothing, Delete forever clears the list, and the
// list is in localStorage, so another tab's delete counts too. Uploads,
// listings and deletes go through the real server merge
// (test-support/fake-cloud.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParkingSession, SignedAddendum, SignatureBundle } from '../types'
import type { PushCancelResult } from './push'

const { getIdToken } = vi.hoisted(() => ({ getIdToken: vi.fn(async (): Promise<string | null> => null) }))
vi.mock('./auth', () => ({ getIdToken }))
vi.mock('./api', () => ({ endpointUrl: (p: string) => `/api${p}` }))
vi.mock('./push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./push')>()),
  cancelPushReminders: vi.fn(async (): Promise<PushCancelResult> => ({ ok: true, deleted: 0 })),
}))

import { deleteCloudSession, performInitialSync, resetSyncForTests, uploadSession, DELETE_SETTLE_GRACE_MS } from './sync'
import { PENDING_DELETES_KEY, notePendingDelete, pendingDeletes } from './pending-deletes'
import { clearLocalRecords } from './local-wipe'
import { deleteSession, getSession, saveSession } from './storage'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './photo-store'
import { resetSigningQueueForTests, whenSigningIdle } from './signing'
import { createFakeCloud, fakeIdToken, type FakeCloud } from './test-support/fake-cloud'

const USER = 'user-1'
const R = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const OTHER = '1b2c3d4e-5f60-4b7c-9d8e-0f1a2b3c4d5e'
let cloud: FakeCloud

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

const callsTo = (path: string) => cloud.calls.filter((c) => c.url.endsWith(path))
const deletesSentFor = (id: string) => callsTo('/sessions/delete').filter((c) => (c.body as { session_id: string }).session_id === id)

/** A record saved here and uploaded, so the cloud holds it live. */
async function savedAndUploaded(id: string): Promise<void> {
  saveSession(record(id))
  await uploadSession(getSession(id)!)
  expect(cloud.rows.has(id)).toBe(true)
  cloud.calls.length = 0
}

/** What App.handleDeleteRecord does for one of the driver's own records. */
async function deleteAsAppDoes(id: string, signedIn: boolean): Promise<void> {
  deleteSession(id)
  notePendingDelete(id)
  if (signedIn) await deleteCloudSession(id).catch(() => {})
}

/** No connection: every request fails at the network level. */
function goOffline(): void {
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
}

function goOnline(): void {
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => cloud.fetch(input, init)))
}

/** Holds every listing after the server answered it, until released. */
function holdListings() {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let reached = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const response = await cloud.fetch(input, init)
      if (input.endsWith('/sessions/list')) {
        reached = true
        await held
      }
      return response
    }),
  )
  return { release, reached: () => reached }
}

beforeEach(() => {
  localStorage.clear()
  resetSyncForTests()
  resetSigningQueueForTests()
  cloud = createFakeCloud(USER)
  getIdToken.mockImplementation(async () => fakeIdToken(USER))
  setPhotoBackendForTests(createMemoryPhotoBackend())
  goOnline()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  // Only the clock moves; timers stay real so the sync's awaits run.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T01:00:00.000Z'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  vi.useRealTimers()
  await whenSigningIdle()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe('a delete made offline', () => {
  it('stays deleted at the first pull after reconnecting, and the server gets the delete', async () => {
    await savedAndUploaded(R)
    goOffline()
    await deleteAsAppDoes(R, true)
    expect(pendingDeletes().has(R)).toBe(true)

    // Back online within a minute, well past the delete's grace.
    vi.setSystemTime(Date.now() + 60_000)
    expect(60_000).toBeGreaterThan(DELETE_SETTLE_GRACE_MS)
    goOnline()
    const result = await performInitialSync({ uploadLocalOnly: false })

    expect(result.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
    expect(deletesSentFor(R)).toHaveLength(1)
    expect(cloud.rows.has(R)).toBe(false)
    expect(cloud.deleted.has(R)).toBe(true)
    expect(pendingDeletes().size).toBe(0)
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull()

    // The next app start has nothing to put back, here or in the cloud.
    vi.setSystemTime(Date.now() + 60_000)
    await performInitialSync()
    expect(getSession(R)).toBeUndefined()
    expect(cloud.uploads().some((row) => row.id === R)).toBe(false)
  })

  it('a delete that failed again stays to send, and its record stays out of every pull meanwhile', async () => {
    await savedAndUploaded(R)
    goOffline()
    await deleteAsAppDoes(R, true)
    vi.setSystemTime(Date.now() + 60_000)
    // The listing gets through, the delete doesn't.
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) =>
        input.endsWith('/sessions/delete') ? Promise.reject(new TypeError('Failed to fetch')) : cloud.fetch(input, init),
      ),
    )
    const result = await performInitialSync({ uploadLocalOnly: false })
    expect(result.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
    expect(pendingDeletes().has(R)).toBe(true)
    expect(cloud.rows.has(R)).toBe(true)

    // The next one gets through.
    vi.setSystemTime(Date.now() + 60_000)
    goOnline()
    await performInitialSync({ uploadLocalOnly: false })
    expect(getSession(R)).toBeUndefined()
    expect(cloud.deleted.has(R)).toBe(true)
    expect(pendingDeletes().size).toBe(0)
  })
})

describe('a delete made signed out', () => {
  it('is sent by the sync after signing in, and the record never comes back', async () => {
    await savedAndUploaded(R)
    getIdToken.mockImplementation(async () => null)
    await deleteAsAppDoes(R, false)
    expect(callsTo('/sessions/delete')).toEqual([])
    expect(pendingDeletes().has(R)).toBe(true)

    vi.setSystemTime(Date.now() + 5 * 60_000)
    getIdToken.mockImplementation(async () => fakeIdToken(USER))
    const result = await performInitialSync()

    expect(result.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
    expect(deletesSentFor(R)).toHaveLength(1)
    expect(cloud.deleted.has(R)).toBe(true)
    expect(cloud.uploads().some((row) => row.id === R)).toBe(false)
    expect(pendingDeletes().size).toBe(0)
  })
})

describe('what a listing settles', () => {
  it('an id the listing does not have, or names deleted, is forgotten with no request', async () => {
    // Saved signed out and never uploaded, or another account's record.
    notePendingDelete('never-uploaded')
    // Already deleted on the server (from another device).
    cloud.deleted.set(OTHER, '2026-12-28T00:30:00.000Z')
    notePendingDelete(OTHER)
    vi.setSystemTime(Date.now() + 1_000)

    await performInitialSync()

    expect(callsTo('/sessions/delete')).toEqual([])
    expect(pendingDeletes().size).toBe(0)
    // No tombstone for a record this account never held.
    expect(cloud.deleted.has('never-uploaded')).toBe(false)
  })

  it('a failed listing, or one refused because the account was deleted, changes nothing', async () => {
    await savedAndUploaded(R)
    goOffline()
    await deleteAsAppDoes(R, true)
    vi.setSystemTime(Date.now() + 60_000)
    for (const answer of [
      () => new Response('{"error":"ERR_INTERNAL"}', { status: 503 }),
      () => new Response('{"error":"ERR_ACCOUNT_DELETED"}', { status: 410 }),
    ]) {
      cloud.calls.length = 0
      vi.stubGlobal(
        'fetch',
        vi.fn((input: string, init?: RequestInit) =>
          input.endsWith('/sessions/list') ? Promise.resolve(answer()) : cloud.fetch(input, init),
        ),
      )
      const result = await performInitialSync({ uploadLocalOnly: false })
      expect(result.listFailed).toBe(true)
      expect(callsTo('/sessions/delete')).toEqual([])
      expect(pendingDeletes().has(R)).toBe(true)
      expect(getSession(R)).toBeUndefined()
    }
  })

  it('a pending id is never merged either: a copy still here is left as it is, and its delete goes', async () => {
    saveSession(record(R))
    cloud.rows.set(R, { ...record(R, { addenda: [signedAddendum('theirs', 1)] }) })
    notePendingDelete(R)
    vi.setSystemTime(Date.now() + 1_000)

    const result = await performInitialSync({ uploadLocalOnly: false })

    expect(result.alreadyInSync).toBe(0)
    expect(result.merged).toBe(0)
    expect(getSession(R)?.addenda).toBeUndefined()
    expect(callsTo('/sessions/upload')).toEqual([])
    expect(cloud.deleted.has(R)).toBe(true)
  })

  it('a delete noted while the listing was on its way is left for the next listing, which settles it', async () => {
    // A record saved a moment ago, whose upload hadn't landed when the
    // listing read the table, deleted while the listing comes back and the
    // delete itself fails.
    const list = holdListings()
    const run = performInitialSync({ uploadLocalOnly: false })
    await vi.waitFor(() => expect(list.reached()).toBe(true))
    vi.setSystemTime(Date.now() + 1_000)
    notePendingDelete(R)
    list.release()
    await run

    expect(callsTo('/sessions/delete')).toEqual([])
    expect(pendingDeletes().has(R)).toBe(true)

    // Its upload had landed after all: the next listing has it live.
    cloud.rows.set(R, { ...record(R) })
    vi.setSystemTime(Date.now() + 60_000)
    goOnline()
    const next = await performInitialSync({ uploadLocalOnly: false })
    expect(next.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
    expect(cloud.deleted.has(R)).toBe(true)
    expect(pendingDeletes().size).toBe(0)
  })

  it('a delete goes only to the account the listing was read from', async () => {
    await savedAndUploaded(R)
    goOffline()
    await deleteAsAppDoes(R, true)
    vi.setSystemTime(Date.now() + 60_000)
    const list = holdListings()
    const run = performInitialSync({ uploadLocalOnly: false })
    await vi.waitFor(() => expect(list.reached()).toBe(true))
    // Signed in to another account while the listing came back.
    getIdToken.mockImplementation(async () => fakeIdToken('user-2'))
    list.release()
    const result = await run

    expect(result.pulled).toBe(0)
    expect(callsTo('/sessions/delete')).toEqual([])
    expect(pendingDeletes().has(R)).toBe(true)
  })

  it("this tab's own delete still on its way is not sent twice", async () => {
    await savedAndUploaded(R)
    let releaseDelete!: () => void
    const deleteHeld = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    let deletesSent = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith('/sessions/delete')) {
          deletesSent++
          await deleteHeld
        }
        return cloud.fetch(input, init)
      }),
    )
    deleteSession(R)
    notePendingDelete(R)
    const deleting = deleteCloudSession(R)
    vi.setSystemTime(Date.now() + 45_000)

    const result = await performInitialSync({ uploadLocalOnly: false })
    expect(result.pulled).toBe(0)
    expect(deletesSent).toBe(1)

    releaseDelete()
    await deleting
    expect(deletesSent).toBe(1)
    expect(cloud.deleted.has(R)).toBe(true)
    expect(pendingDeletes().size).toBe(0)
  })
})

describe('the list itself', () => {
  it('a 2xx from /sessions/delete forgets the delete; a failed one keeps it', async () => {
    await savedAndUploaded(R)
    await savedAndUploaded(OTHER)
    deleteSession(R)
    await deleteCloudSession(R)
    expect(pendingDeletes().has(R)).toBe(false)

    deleteSession(OTHER)
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string, init?: RequestInit) =>
        input.endsWith('/sessions/delete')
          ? Promise.resolve(new Response('{"error":"Service Unavailable"}', { status: 503 }))
          : cloud.fetch(input, init),
      ),
    )
    await expect(deleteCloudSession(OTHER)).rejects.toThrow('API 503')
    expect([...pendingDeletes().keys()]).toEqual([OTHER])
  })

  it('keeps the first time a record was deleted', () => {
    notePendingDelete(R, 1_000)
    notePendingDelete(R, 2_000)
    expect(pendingDeletes().get(R)).toBe(1_000)
  })

  it('a delete noted in another tab counts here: kept out of the pull, and sent by this tab', async () => {
    await savedAndUploaded(R)
    // Another tab deleted it offline: the records and the list are shared,
    // this tab's memory isn't.
    deleteSession(R)
    notePendingDelete(R)
    resetSyncForTests()
    vi.setSystemTime(Date.now() + 1_000)

    const result = await performInitialSync({ uploadLocalOnly: false })

    expect(result.pulled).toBe(0)
    expect(getSession(R)).toBeUndefined()
    expect(cloud.deleted.has(R)).toBe(true)
    expect(pendingDeletes().size).toBe(0)
  })

  it("Delete forever's wipe of this device clears it", async () => {
    saveSession(record(R))
    notePendingDelete(OTHER)
    await clearLocalRecords()
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull()
    expect(pendingDeletes().size).toBe(0)
  })

  it('reads a damaged list as empty, and skips entries that are not a time', () => {
    localStorage.setItem(PENDING_DELETES_KEY, '{not json')
    expect(pendingDeletes().size).toBe(0)
    localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify({ [R]: 'soon', [OTHER]: 5 }))
    expect([...pendingDeletes()]).toEqual([[OTHER, 5]])
  })
})
