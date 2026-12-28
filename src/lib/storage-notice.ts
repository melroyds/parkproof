import { useSyncExternalStore } from 'react'
import type { QuotaRecoveryReport } from './storage'

/**
 * What quota recovery took from this device, kept until the driver closes
 * the notice at the top of History (audit A11Y-09). When the device's
 * storage is full, persistWithQuotaRecovery (storage.ts) removes photos from
 * older records, or deletes older records, to make space, and App says so in
 * a toast that stays until it is closed. That toast is gone once closed, and
 * a driver who never saw it had no way to learn that evidence went: so App
 * records each loss here too (subscribeStorageRecovered), and History shows
 * it, one line per kind (history.storageEvicted, history.storagePhotos),
 * until its Close clears it.
 *
 * The counts add up every loss since the driver last closed the notice, and
 * `at` is the latest one. Device-local, never synced or signed, and left
 * alone by Delete forever (local-wipe.ts), which removes only the signing
 * state and the upload markers.
 */
export const STORAGE_NOTICE_KEY = 'parkproof.storageNotice.v1'

/** Fired on window in this tab when the notice is recorded or cleared. Another tab hears the `storage` event. */
export const STORAGE_NOTICE_EVENT = 'parkproof:storage-notice-changed'

export interface StorageNotice {
  /** When the latest loss happened: an ISO time from the phone's clock. */
  at: string
  /** Records deleted to make space, since the driver last closed the notice. */
  evicted: number
  /** Records whose photos were removed to make space, counted the same way. */
  trimmedPhotosFrom: number
}

/** A count as stored: a whole number above 0, else 0. */
const countOf = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0)

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_NOTICE_KEY)
  } catch {
    return null
  }
}

/** The notice in a stored string, or null when it is missing, unreadable or says nothing was lost. */
function parse(raw: string | null): StorageNotice | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const { at, evicted, trimmedPhotosFrom } = value as Record<string, unknown>
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null
    const notice = { at, evicted: countOf(evicted), trimmedPhotosFrom: countOf(trimmedPhotosFrom) }
    return notice.evicted > 0 || notice.trimmedPhotosFrom > 0 ? notice : null
  } catch {
    return null
  }
}

/** The notice stored on this device, or null when there is none. */
export function loadStorageNotice(): StorageNotice | null {
  return parse(readRaw())
}

function announce(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  try {
    window.dispatchEvent(new Event(STORAGE_NOTICE_EVENT))
  } catch {
    /* a listener threw: the write itself stands */
  }
}

/**
 * Adds a quota recovery's losses to the notice: the counts add up, and `at`
 * becomes `now`. A report that lost nothing records nothing. Never throws:
 * when even this can't be stored, the toast has still said it.
 */
export function recordStorageLoss(report: QuotaRecoveryReport, now: Date = new Date()): StorageNotice | null {
  const before = loadStorageNotice()
  const evicted = countOf(report.evicted)
  const trimmedPhotosFrom = countOf(report.trimmedPhotosFrom)
  if (evicted === 0 && trimmedPhotosFrom === 0) return before
  const next: StorageNotice = {
    at: now.toISOString(),
    evicted: (before?.evicted ?? 0) + evicted,
    trimmedPhotosFrom: (before?.trimmedPhotosFrom ?? 0) + trimmedPhotosFrom,
  }
  try {
    localStorage.setItem(STORAGE_NOTICE_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('[storage] could not keep the storage notice for History:', err)
    return before
  }
  announce()
  return next
}

/** The driver closed the notice on History: forget it. */
export function clearStorageNotice(): void {
  try {
    localStorage.removeItem(STORAGE_NOTICE_KEY)
  } catch {
    /* nothing to remove */
  }
  announce()
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  const onStorage = (e: StorageEvent) => {
    // null: another tab cleared all of storage.
    if (e.key === null || e.key === STORAGE_NOTICE_KEY) listener()
  }
  window.addEventListener(STORAGE_NOTICE_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(STORAGE_NOTICE_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

// useSyncExternalStore wants the same object back while nothing changed,
// so the parsed notice is kept with the string it came from.
let cachedRaw: string | null | undefined
let cachedNotice: StorageNotice | null = null
function snapshot(): StorageNotice | null {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedNotice = parse(raw)
  }
  return cachedNotice
}

/** The notice, kept current with a loss recorded or a close, in this tab or another. */
export function useStorageNotice(): StorageNotice | null {
  return useSyncExternalStore(subscribe, snapshot, () => null)
}
