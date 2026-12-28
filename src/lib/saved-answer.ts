// The answer the result screen's card gave the driver when they saved a
// record (`saved_answer` on ParkingSession). It is the card's own verdict,
// worked out from the same state the card is drawn from (savedAnswerFor in
// answer-state.ts), so the record can't say what the card didn't:
//   - 'can_park': "You can park here", "You can probably park here", "You
//     can park if you pay", or a permit condition's "With your permit: You
//     can park here", for a driver answer-state.ts counts as a holder;
//   - 'dont_park': "Don't park here", or a permit condition's "Don't park
//     here without a permit." for anyone else.
// Set once at save, on a record read from a sign (a no-sign record has
// none), and never changed. Not signed and never in arrival_context: a
// verdict isn't evidence, and an older Lambda refuses a key it doesn't
// know. It stays on the device and in the owner's own cloud row, and goes
// in no share link, evidence file or appeal request: in the driver's own
// documents, "ParkProof said don't park" would work against them.
//
// Records saved before it have none. A record without one can't tell what
// the driver was told, so nothing that reads it says parking was allowed
// unless the record shows it some other way (the PDF's guidance row keeps
// its line for an older record with an expiry, since only an answer that
// let the driver park had one).
import type { ParkingSession, SavedAnswer } from '../types'

/** Every value the field takes. lambda/cloud-sync.js keeps the same list (saved-answer.test.ts holds them equal). */
export const SAVED_ANSWERS: readonly SavedAnswer[] = Object.freeze(['can_park', 'dont_park'] as const)

/** A value the field may hold. Anything else (a typo, an old or tampered copy) counts as none. */
export function isSavedAnswer(value: unknown): value is SavedAnswer {
  return value === 'can_park' || value === 'dont_park'
}

/**
 * The record's saved answer, or null when it has none: a no-sign record, a
 * shared copy, a record saved before the field, or a value that isn't one.
 */
export function savedAnswerOf(session: Pick<ParkingSession, 'saved_answer'>): SavedAnswer | null {
  return isSavedAnswer(session.saved_answer) ? session.saved_answer : null
}
