// Deletes the server hasn't confirmed yet. A record the driver deletes goes
// from this device at once, but its delete reaches the server only when this
// device is signed in and online: deleted offline (an underground car park),
// signed out, or with a /sessions/delete that failed, its row stayed live in
// the cloud, and the next listing pulled it back here within a minute of
// reconnecting, despite the confirm saying it can't be undone.
//
// So App.handleDeleteRecord notes every delete of the driver's own records
// here (never a shared copy's, which was never uploaded), signed in or out,
// and deleteCloudSession notes it too. An answer of 2xx from
// /sessions/delete forgets it. Until then the sync (src/lib/sync.ts, "Deletes
// the server hasn't confirmed") keeps it out of every pull and merge, and
// sends the delete again for an id its listing has live. An id its listing
// names deleted, or doesn't have at all, is forgotten with no request, so no
// account gets a tombstone for a record it never held. Delete forever clears
// the list (local-wipe.ts).
//
// In localStorage, so every open tab and the next start see it. Best-effort:
// a write that fails leaves the delete as it was before this list existed.

/** The localStorage key: `{ [record id]: when the driver deleted it, in ms }`. */
export const PENDING_DELETES_KEY = 'parkproof.sync.pending_deletes.v1'

type PendingDeleteList = Record<string, number>

function load(): PendingDeleteList {
  try {
    const raw = localStorage.getItem(PENDING_DELETES_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const list: PendingDeleteList = {}
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (id.length > 0 && typeof at === 'number' && Number.isFinite(at)) list[id] = at
    }
    return list
  } catch {
    return {}
  }
}

function save(list: PendingDeleteList): void {
  try {
    if (Object.keys(list).length === 0) localStorage.removeItem(PENDING_DELETES_KEY)
    else localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(list))
  } catch (err) {
    console.warn('[sync] could not save the deletes still to send:', err)
  }
}

/**
 * The driver deleted this record on this device: keep it until the server
 * confirms the delete. A record noted already keeps its first time.
 */
export function notePendingDelete(id: string, now: number = Date.now()): void {
  if (typeof id !== 'string' || id.length === 0) return
  const list = load()
  if (id in list) return
  list[id] = now
  save(list)
}

/** Every delete still to confirm: record id to when the driver deleted it (ms). */
export function pendingDeletes(): Map<string, number> {
  return new Map(Object.entries(load()))
}

/** Forget these deletes: the server confirmed them, or they need no request. */
export function forgetPendingDeletes(ids: Iterable<string>): void {
  const list = load()
  let changed = false
  for (const id of ids) {
    if (id in list) {
      delete list[id]
      changed = true
    }
  }
  if (changed) save(list)
}

/** Forget every delete still to send (Delete forever cleared this device). */
export function clearPendingDeletes(): void {
  try {
    localStorage.removeItem(PENDING_DELETES_KEY)
  } catch {
    /* best-effort: the next listing drops ids the account doesn't hold */
  }
}
