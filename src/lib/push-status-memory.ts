/**
 * What Settings' push box last found on this device, for as long as the
 * page is open. Settings mounts the box afresh each time it opens, and
 * until hasActiveSubscription (lib/push.ts) answers, the box used to show
 * its short "Enable push" state. Coming back to Settings from Privacy with
 * push on, the screen was put back where the driver left it while the box
 * was short, and then the box grew under it: the driver landed a few lines
 * higher than they left. The box now starts from what it last found, at
 * its real height, and still checks again.
 *
 * Only the two answers the check gives are kept. Blocked and unsupported
 * are read from the browser as the box mounts, and the busy and error
 * states belong to one visit.
 */
export type KnownPushStatus = 'subscribed' | 'notSubscribed'

let known: KnownPushStatus | null = null

export function lastKnownPushStatus(): KnownPushStatus | null {
  return known
}

export function rememberPushStatus(status: KnownPushStatus): void {
  known = status
}

/** Tests only: a fresh page, which has found nothing yet. */
export function forgetPushStatusForTests(): void {
  known = null
}
