// Where focus goes when a sheet closes and the control that opened it is
// gone (T1a). "Confirm I've left" ends the record, so the home card's and
// the record screen's "I've left" buttons are no longer on the page; focus
// moves to one of these instead of dropping to <body>.

/** The record screen's status value ("Ended" once the record has ended). */
export const RECORD_STATUS_ID = 'record-status'
/** The home screen's scan button. */
export const HOME_SCAN_ID = 'home-scan'
/**
 * Home's scan button on a first visit: with no record saved, Home shows the
 * landing (LandingFeatures) instead of HOME_SCAN_ID's button. A sheet open
 * over Home closes onto it when the only record was deleted meanwhile, in
 * another tab, or when it ends a workday that had no stop yet.
 */
export const LANDING_SCAN_ID = 'landing-scan'
/** History's heading. No button there opens a sheet, but the backup prompt can open over it by itself. */
export const HISTORY_HEADING_ID = 'history-heading'
/** The workday card's scan button between moves (T6b): "Parked again? Scan the new sign". */
export const WORKDAY_SCAN_ID = 'workday-scan'
/** The workday view's status lines ("Ended ..." once the workday has ended), where End workday leads. */
export const WORKDAY_STATUS_ID = 'workday-status'

/** The first element on the page with one of these ids, or null. */
export function firstFocusTarget(...ids: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null
  for (const id of ids) {
    const el = document.getElementById(id)
    if (el) return el
  }
  return null
}
