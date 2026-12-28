// A record the driver deleted on another device leaves a tombstone on the
// server ("Deleted records" in lambda/cloud-sync.js). This device removes its
// copy only when the server says so: a listing names the record deleted, or
// an upload or a photo presign of it is refused with 409 ERR_RECORD_DELETED
// (src/lib/sync.ts). Never because a record is missing from a listing: that
// is also a record whose upload never landed.
//
// It goes the way a delete here removes a record (App.handleDeleteRecord),
// without the server call: the record, its photo-store photos, its signing
// state, the push reminders this device booked for it and its in-tab
// reminders. sync.ts forgets its upload markers. The delete wins over
// anything added here since, new signed parts included: the driver chose to
// delete it, and the confirm says it can't be undone. A read-only shared
// copy is never removed: its id is its own (T7).
import type { ParkingSession } from '../types'
import { cancelInTabReminders } from './notifications'
import { cancelPushReminders } from './push'
import { forgetRecordSigningState } from './signing'
import { deleteSession, getSession, isActiveRecord } from './storage'

/**
 * Fired on `window` (detail: RecordDeletedElsewhereDetail) once a record
 * deleted on another device is removed here. App leaves the record's screen
 * for History if it is open, as a delete here does, and closes a sheet open
 * for it. Home's card and the lists update through the records-changed event.
 */
export const RECORD_DELETED_ELSEWHERE_EVENT = 'parkproof:record-deleted-elsewhere'

/** What RECORD_DELETED_ELSEWHERE_EVENT carries. */
export interface RecordDeletedElsewhereDetail {
  /** The removed record's id. */
  id: string
}

/**
 * Could a push reminder booked for this record still fire? Decided from the
 * record, not only from its `push_reminders` cache, which is wrong both
 * ways: a booking whose answer was lost never writes it, and reminders that
 * have fired stay in it. So every active record (it may have reminders
 * booked with nothing cached), and any other whose cache holds a time still
 * ahead. A shared copy never books reminders (T7).
 */
export function pushMayStillFire(record: ParkingSession, now: number): boolean {
  if (record.shared_from) return false
  if (isActiveRecord(record, now)) return true
  return Array.isArray(record.push_reminders) && record.push_reminders.some((r) => Date.parse(r?.fire_at) > now)
}

/**
 * Remove a record from this device because it was deleted on another
 * device. Returns true when it was here and is gone now. The push cancel is
 * started, not awaited (the owner-only cancel: the server cancels only the
 * schedules this device booked), and only while a reminder may still fire,
 * so a listing that names many old records sends no request for them.
 */
export function removeRecordDeletedElsewhere(id: string, now: number = Date.now()): boolean {
  const record = getSession(id)
  if (!record || record.shared_from) return false
  try {
    // The record, then its photo-store photos in the background. Screens hear
    // of it through the records-changed event.
    deleteSession(id)
  } catch (err) {
    console.warn(`[sync] could not remove ${id}, deleted on another device:`, err)
    return false
  }
  cancelInTabReminders(id)
  if (pushMayStillFire(record, now)) {
    void cancelPushReminders(id).catch((err) => {
      console.warn('[sync] push cancel failed:', err)
    })
  }
  forgetRecordSigningState(id)
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<RecordDeletedElsewhereDetail>(RECORD_DELETED_ELSEWHERE_EVENT, { detail: { id } }),
      )
    } catch {
      /* a listener threw: the record is gone either way */
    }
  }
  return true
}
