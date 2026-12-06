// Runs once, before any test. The suite drives production, so it refuses to
// start with more than MAX_WORKERS workers: --workers=N (or -j N) on the
// command line overrides the config's own `workers` without a word, and
// every extra worker is more load on the live site, more signing against
// its limit of 30 a minute per IP address, and more on the owner's AWS bill.
import type { FullConfig } from '@playwright/test'

/** The most workers a run may use (playwright.config.ts uses it too). */
export const MAX_WORKERS = 2

export default function globalSetup(config: FullConfig): void {
  if (config.workers > MAX_WORKERS) {
    throw new Error(
      `This run asks for ${config.workers} workers. The e2e suite drives the live site and runs ${MAX_WORKERS} at most: ` +
        `leave out --workers (or -j), or give it ${MAX_WORKERS} or fewer.`,
    )
  }
}
