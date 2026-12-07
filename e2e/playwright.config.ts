// End-to-end tests against the live site (or E2E_BASE_URL). See e2e/README.md.
//
// Projects, chosen by the spec's file name:
//   *.android.spec.ts   Pixel 7 (Chromium)
//   *.iphone.spec.ts    iPhone 15 Pro screen and user agent (Chromium)
//   *.desktop.spec.ts   Desktop Chrome
//   *.all.spec.ts       all three
//   *.spec.ts           (no device) Android
import path from 'node:path'
import { defineConfig } from '@playwright/test'
import { DEVICES } from './support/devices'
import { BASE_URL, LANDMARK, MODE, RESULTS_DIR } from './support/env'
import { MAX_WORKERS } from './support/global-setup'

// A fresh sign read on the live AI can take 75 s; replays answer in a
// second or two. A wait for signed parts that meets the server's signing
// limit adds its own time (app.waitForSignedParts extends the test's timeout).
const TEST_TIMEOUT = MODE === 'replay' ? 120_000 : 300_000

export default defineConfig({
  testDir: './specs',
  // e2e/results, or E2E_RESULTS_DIR for a run beside another one (support/env.ts).
  outputDir: path.join(RESULTS_DIR, 'artifacts'),
  // Refuses a run with more than MAX_WORKERS workers (--workers=N overrides `workers` below).
  globalSetup: './support/global-setup.ts',
  timeout: TEST_TIMEOUT,
  expect: { timeout: 15_000 },
  // A retry makes the test's AI calls again: free in replay, paid in record and live mode.
  retries: MODE === 'replay' ? 1 : 0,
  // Two at most: this is production, and it's the owner's AWS bill.
  workers: MAX_WORKERS,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(RESULTS_DIR, 'results.json') }],
    ['html', { outputFolder: path.join(RESULTS_DIR, 'html'), open: 'never' }],
  ],
  use: {
    baseURL: BASE_URL,
    browserName: 'chromium',
    geolocation: { latitude: LANDMARK.latitude, longitude: LANDMARK.longitude, accuracy: LANDMARK.accuracy },
    // Location only. Never 'notifications': a granted permission can make a real push subscription.
    // support/test.ts fails a test (or a newDevice) that asks for it.
    permissions: ['geolocation'],
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'android',
      testMatch: /\.spec\.ts$/,
      testIgnore: /\.(?:iphone|desktop)\.spec\.ts$/,
      use: { ...DEVICES.android, browserName: 'chromium' },
    },
    {
      name: 'iphone',
      testMatch: /\.(?:iphone|all)\.spec\.ts$/,
      use: { ...DEVICES.iphone, browserName: 'chromium' },
    },
    {
      name: 'desktop',
      testMatch: /\.(?:desktop|all)\.spec\.ts$/,
      use: { ...DEVICES.desktop, browserName: 'chromium' },
    },
  ],
})
