// ParkProof's signing calls (POST /sign-session), as the browser saw them.
//
// Signing always goes to the live server: real KMS signatures are what the
// evidence checks are about. The server signs at most 30 parts a minute
// from one IP address (checkRateLimit(event, 'sign', 30) in lambda/index.js,
// counted per clock minute), and every test on this machine shares the
// address. A part refused with 429 isn't lost: ParkProof keeps it as "Not
// signed yet" and signs it on its next sweep (src/lib/signing.ts
// runSigningSweep, at most once a minute per record), which runs when the
// app loads, when the phone comes back online and when the app comes back
// on screen. A phone gets those triggers all the time; a test page doesn't,
// so app.waitForSignedParts gives the app the "back online" one while it
// waits (see app.ts).
//
// The suite watches every context's signing answers (the `signing` fixture
// in test.ts does it for the test's own page, newDevice for the others), so
// a wait can tell a part the rate limit held back from one that's lost, and
// the report says how often the limit was met.
import type { BrowserContext } from '@playwright/test'

/** ParkProof's server signs at most this many parts a minute for one IP address. */
export const SIGNING_LIMIT_PER_MINUTE = 30

/** One answer from /sign-session. */
export interface SigningAnswer {
  status: number
  /** When it came (Date.now()). */
  at: number
}

const watched = new WeakMap<BrowserContext, SigningAnswer[]>()

/**
 * Every /sign-session answer this context has had since the watch began
 * (from the test's first page on, for the contexts the fixtures make).
 * Calling it again for the same context returns the same list.
 */
export function watchSigningCalls(context: BrowserContext): SigningAnswer[] {
  const known = watched.get(context)
  if (known) return known
  const answers: SigningAnswer[] = []
  watched.set(context, answers)
  context.on('response', (response) => {
    if (response.request().method() !== 'POST') return
    let pathname: string
    try {
      pathname = new URL(response.url()).pathname
    } catch {
      return
    }
    if (pathname.endsWith('/sign-session')) answers.push({ status: response.status(), at: Date.now() })
  })
  return answers
}

/** Answers that held a part back for now (429, a 5xx): ParkProof signs the part on a later sweep. */
export function heldBack(answers: readonly SigningAnswer[], since = 0): number {
  return answers.filter((a) => a.at >= since && (a.status === 429 || a.status >= 500)).length
}

/** A line for the report about a context's signing, or null when every call was signed at once. */
export function signingSummary(answers: readonly SigningAnswer[]): string | null {
  const limited = answers.filter((a) => a.status === 429).length
  const failed = answers.filter((a) => a.status >= 500).length
  const refused = answers.filter((a) => a.status >= 400 && a.status < 500 && a.status !== 429).length
  if (limited + failed + refused === 0) return null
  const parts = [
    limited ? `${limited} answered 429 (the server's limit of ${SIGNING_LIMIT_PER_MINUTE} a minute per IP address; ParkProof signs those parts on its next sweep)` : '',
    failed ? `${failed} answered with a server error (5xx), also retried on the next sweep` : '',
    refused ? `${refused} refused for good (4xx other than 429)` : '',
  ].filter(Boolean)
  return `${answers.length} signing call(s): ${parts.join('; ')}.`
}
