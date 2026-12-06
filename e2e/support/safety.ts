// Production safety. The suite drives the live site, so anything that would
// reach a real person's data, the owner's logs or an account is blocked
// before it leaves the browser, and the test that caused it fails.
import type { BrowserContext, Request } from '@playwright/test'

/**
 * Everything that went wrong outside the page's own assertions: a blocked
 * request, an AI call with no recording. The fixtures fail the test with
 * these at teardown, and the app helpers stop waiting as soon as one is
 * added, so a test fails with the reason instead of a timeout.
 */
export class Problems {
  readonly list: string[] = []
  private listeners = new Set<(message: string) => void>()

  add(message: string): void {
    this.list.push(message)
    for (const listener of this.listeners) listener(message)
  }

  /** Call `listener` for every problem from now on. Returns the unsubscribe. */
  onAdd(listener: (message: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** `work`, unless a problem comes first (or has already). */
  async race<T>(work: Promise<T>): Promise<T> {
    if (this.list.length > 0) throw new Error(this.list[0])
    let off: () => void = () => {}
    const failed = new Promise<never>((_, reject) => {
      off = this.onAdd((message) => reject(new Error(message)))
    })
    try {
      return await Promise.race([work, failed])
    } finally {
      off()
    }
  }
}

interface Forbidden {
  name: string
  matches: (url: URL) => boolean
  why: string
}

const AUTH_HOSTS = new Set(['accounts.google.com', 'appleid.apple.com'])

/**
 * Requests the suite must never make on production. The feedback and push
 * entries are the task's rules; the rest keep the suite signed out.
 *
 * No test sends a push request today (a replay run logging every /push/
 * request found none on 7 Dec 2026): the browser's notifications
 * permission is never granted, so ParkProof never gets a push registration,
 * and without one it books, cancels and syncs no push reminders. So every
 * push route is blocked, not answered: one showing up means something
 * changed, and the test says so.
 */
export const FORBIDDEN: readonly Forbidden[] = [
  {
    name: 'feedback',
    matches: (u) => /\/(?:user-)?feedback$/.test(u.pathname),
    why: '"Did we read this right?" and Send feedback write to the live logs and the feedback bucket. Never tap them.',
  },
  {
    name: 'push subscribe',
    matches: (u) => u.pathname.endsWith('/push/subscribe'),
    why: 'it stores a real push subscription. Never enable push in a test.',
  },
  {
    name: 'push reminders',
    // /push/schedule, /push/cancel, /push/recurring, /push/recurring/cancel, and any push route added later.
    matches: (u) => u.pathname.includes('/push/'),
    why:
      'it books or cancels push reminders on the live scheduler, or reads the push table. The suite never has a push ' +
      'registration, so ParkProof should never send one: find out what made it.',
  },
  {
    name: 'delete account',
    matches: (u) => u.pathname.endsWith('/me/delete'),
    why: 'Delete forever. Never tap it.',
  },
  {
    name: 'sign in',
    matches: (u) =>
      u.hostname.endsWith('.amazoncognito.com') || u.hostname.startsWith('cognito-idp.') || AUTH_HOSTS.has(u.hostname),
    why: 'the suite never signs in or creates an account.',
  },
]

export function forbiddenFor(url: string): Forbidden | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return FORBIDDEN.find((f) => f.matches(parsed)) ?? null
}

/**
 * Blocks every forbidden request in the context (pages, popups and the
 * service worker) and reports each one as a problem, so the test fails.
 */
export class Guard {
  readonly blocked: string[] = []
  private readonly problems: Problems

  constructor(problems: Problems) {
    this.problems = problems
  }

  async install(context: BrowserContext): Promise<void> {
    context.on('request', (request: Request) => {
      const hit = forbiddenFor(request.url())
      if (!hit) return
      const line = `${request.method()} ${request.url()}`
      this.blocked.push(line)
      this.problems.add(`Blocked a request the suite must never make (${hit.name}): ${line}. Why: ${hit.why}`)
    })
    await context.route(
      (url) => forbiddenFor(url.href) !== null,
      (route) => route.abort('blockedbyclient'),
    )
  }
}
