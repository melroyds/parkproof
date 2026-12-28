/**
 * Feature flags read from Vite's build-time env.
 *
 * VITE_FEATURE_WORKDAY gates the whole of workday mode (build spec T6a): on
 * in `npm run dev`, off in production builds unless the build sets it. The
 * rule itself is in workday-flag.ts, where the build config reads it too.
 */
import { workdayFlagFrom } from './workday-flag'

export { workdayFlagFrom, type FlagEnv } from './workday-flag'

const WORKDAY_ENABLED = workdayFlagFrom({
  DEV: import.meta.env.DEV,
  VITE_FEATURE_WORKDAY: import.meta.env.VITE_FEATURE_WORKDAY as string | undefined,
})

/** Whether workday mode is available in this build. Every workday entry point checks it. */
export function isWorkdayEnabled(): boolean {
  return WORKDAY_ENABLED
}
