// Settings every part of the suite reads: the mode, the site under test and
// the folders. Read once, from the environment, when Playwright loads.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * How the AI routes (sign reading, notice reading, appeal drafting) are
 * answered:
 * - replay (default): from e2e/recordings only. A missing recording fails
 *   the test; the AI is never called.
 * - record: from e2e/recordings when there is one, otherwise the call goes
 *   to the live AI once and its answer is saved. Costs money for each new
 *   recording.
 * - live: every call goes to the live AI and nothing is saved. Costs money
 *   for every call.
 */
export type E2EMode = 'replay' | 'record' | 'live'

function readMode(raw: string | undefined): E2EMode {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === '') return 'replay'
  if (value === 'replay' || value === 'record' || value === 'live') return value
  throw new Error(`E2E_MODE must be replay, record or live, not "${raw}"`)
}

export const MODE: E2EMode = readMode(process.env.E2E_MODE)

/** The site under test, without a trailing slash. */
export const BASE_URL = (process.env.E2E_BASE_URL || 'https://www.parkproof.com.au').replace(/\/+$/, '')

/** Where the app lives on the site. */
export const APP_PATH = '/app/'

/** The e2e folder. */
export const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const REPO_ROOT = path.resolve(E2E_DIR, '..')
export const RECORDINGS_DIR = process.env.E2E_RECORDINGS_DIR
  ? path.resolve(process.env.E2E_RECORDINGS_DIR)
  : path.join(E2E_DIR, 'recordings')
export const FIXTURES_DIR = path.join(E2E_DIR, 'fixtures')
/**
 * Where a run writes its reports and artifacts (results.json, html/,
 * artifacts/). Default e2e/results. Two runs at once need a folder each:
 * Playwright empties the artifacts folder when a run starts, and each run
 * rewrites the reports. Set E2E_RESULTS_DIR for the second one.
 */
export const RESULTS_DIR = process.env.E2E_RESULTS_DIR
  ? path.resolve(process.env.E2E_RESULTS_DIR)
  : path.join(E2E_DIR, 'results')

/**
 * A public landmark every test stands at unless it says otherwise:
 * Flinders Street Station, Melbourne. Never a real person's address.
 */
export const LANDMARK = { latitude: -37.8183, longitude: 144.9671, accuracy: 10 } as const
