// The `test` every spec imports. On top of Playwright's own fixtures it
// installs, for every test and before the first page opens:
//   - the safety guard (feedback, every push route, Delete forever and
//     sign-in requests are blocked, and fail the test),
//   - the AI record/replay router (ai),
//   - the Nominatim mock,
//   - a check that the test never grants the browser's notifications
//     permission,
// and gives the spec `app`, the screen helpers. A test fails at the end if
// the guard blocked anything or the router stopped a call, even when its
// own steps passed, and even when it is marked test.fail().
//
//   import { test, expect, photos } from '../support/test'
//
//   test('[F12] clearway sign', async ({ app }) => {
//     await app.open()
//     await app.scanSign(photos.clearway, { recording: 'clearway' })
//     await expect(app.verdict()).toBeVisible()
//   })
import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test'
import { AiRouter } from './ai-router'
import { ParkProofApp } from './app'
import { BASE_URL, MODE, RECORDINGS_DIR } from './env'
import { NominatimMock } from './nominatim'
import { Guard, Problems } from './safety'
import { signingSummary, watchSigningCalls, type SigningAnswer } from './signing'

/** Another phone or browser in the same test, with its own storage, guarded like the first. */
export interface Device {
  context: BrowserContext
  page: Page
  app: ParkProofApp
  /** This device's own AI router: name its recordings on it (device.ai.use or device.app.scanSign). */
  ai: AiRouter
}

interface Fixtures {
  /** The screen helpers, on `page`. */
  app: ParkProofApp
  /** The AI router: ai.use('<recording>') names the answers the next AI calls get. */
  ai: AiRouter
  /** What the safety guard blocked (normally nothing). */
  guard: Guard
  nominatim: NominatimMock
  /** Problems found outside the test's own steps. The test fails with them at the end. */
  problems: Problems
  /**
   * Every answer the test's own browser had from ParkProof's signing route
   * (/sign-session), in order. The report says how often the server's
   * limit of 30 a minute per IP address held a part back (support/signing.ts).
   */
  signing: SigningAnswer[]
  /**
   * Open another device: the plan's "second browser" or "device B". It
   * starts empty (nothing saved, signed out) and has the same emulation as
   * the test's own page unless `overrides` says otherwise (DEVICES.desktop,
   * { permissions: [] }...). Never use browser.newContext() directly: a
   * context made that way has no safety guard and no AI router.
   */
  newDevice: (overrides?: BrowserContextOptions) => Promise<Device>
  /** Fails the test before it starts when its `permissions` option grants notifications. */
  notificationsNeverGranted: void
}

/**
 * Throws when `permissions` would grant the browser's notifications
 * permission. The suite never does: a granted permission lets the browser
 * make a real push subscription. A test that needs the page to see
 * notifications allowed uses emulateNotifications (support/area-gh.ts),
 * which changes only what the page sees.
 */
function refuseNotifications(permissions: readonly string[] | undefined, where: string): void {
  if (permissions?.includes('notifications')) {
    throw new Error(
      `${where} grants the "notifications" permission, which the suite never does: the browser could then make a real ` +
        `push subscription. Show the page a stand-in instead (emulateNotifications in support/area-gh.ts).`,
    )
  }
}

export const test = base.extend<Fixtures>({
  problems: [
    // Playwright needs the destructuring pattern even when a fixture uses no other fixture.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, testInfo) => {
      const problems = new Problems()
      await use(problems)
      if (problems.list.length > 0) {
        await testInfo.attach('problems.txt', { body: problems.list.join('\n'), contentType: 'text/plain' })
        // A blocked request or a stopped AI call fails the run even in a test
        // marked test.fail(): without this it would count
        // as the failure that test expects.
        testInfo.expectedStatus = 'passed'
        throw new Error(`Safety or recording problem:\n- ${problems.list.join('\n- ')}`)
      }
    },
    { auto: true },
  ],
  notificationsNeverGranted: [
    async ({ permissions }, use) => {
      refuseNotifications(permissions, "This test's permissions option")
      await use()
    },
    { auto: true },
  ],
  guard: [
    async ({ context, problems }, use) => {
      const guard = new Guard(problems)
      await guard.install(context)
      await use(guard)
    },
    { auto: true },
  ],
  signing: [
    async ({ context }, use, testInfo) => {
      const answers = watchSigningCalls(context)
      await use(answers)
      const summary = signingSummary(answers)
      if (summary) testInfo.annotations.push({ type: 'signing', description: summary })
    },
    { auto: true },
  ],
  nominatim: [
    async ({ context, problems }, use) => {
      const mock = new NominatimMock(MODE, RECORDINGS_DIR, problems)
      await mock.install(context)
      await use(mock)
    },
    { auto: true },
  ],
  ai: [
    async ({ context, problems }, use, testInfo) => {
      const router = new AiRouter({ mode: MODE, recordingsDir: RECORDINGS_DIR, baseUrl: BASE_URL, problems })
      await router.install(context)
      await use(router)
      router.dispose()
      if (router.calls.length > 0) {
        await testInfo.attach('ai-calls.json', {
          body: JSON.stringify(router.calls, null, 2),
          contentType: 'application/json',
        })
      }
    },
    { auto: true },
  ],
  app: async ({ page, ai, problems }, use) => {
    const app = new ParkProofApp(page, ai, problems)
    await app.autoDismissBackupPrompt()
    // Playwright's fixture callback, not React's use().
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(app)
  },
  newDevice: async (
    {
      browser,
      problems,
      baseURL,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      geolocation,
      permissions,
      locale,
      timezoneId,
      serviceWorkers,
    },
    use,
    testInfo,
  ) => {
    const devices: Device[] = []
    // Playwright's fixture callback, not React's use().
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(async (overrides: BrowserContextOptions = {}) => {
      const options: BrowserContextOptions = {
        baseURL,
        viewport,
        userAgent,
        deviceScaleFactor,
        isMobile,
        hasTouch,
        geolocation,
        permissions,
        locale,
        timezoneId,
        serviceWorkers,
        acceptDownloads: true,
        ...overrides,
      }
      refuseNotifications(options.permissions, 'newDevice()')
      const context = await browser.newContext(options)
      await new Guard(problems).install(context)
      watchSigningCalls(context)
      await new NominatimMock(MODE, RECORDINGS_DIR, problems).install(context)
      const ai = new AiRouter({ mode: MODE, recordingsDir: RECORDINGS_DIR, baseUrl: BASE_URL, problems })
      await ai.install(context)
      const page = await context.newPage()
      const app = new ParkProofApp(page, ai, problems)
      await app.autoDismissBackupPrompt()
      const device: Device = { context, page, app, ai }
      devices.push(device)
      return device
    })
    for (const [i, device] of devices.entries()) {
      device.ai.dispose()
      if (device.ai.calls.length > 0) {
        await testInfo.attach(`ai-calls-device-${i + 2}.json`, {
          body: JSON.stringify(device.ai.calls, null, 2),
          contentType: 'application/json',
        })
      }
      const summary = signingSummary(watchSigningCalls(device.context))
      if (summary) testInfo.annotations.push({ type: 'signing', description: `Device ${i + 2}: ${summary}` })
      await device.context.close()
    }
  },
})

export { expect }
export { photos } from './photos'
export { download } from './download'
export { verifyEvidence, verifyEvidenceFile, tamperEvidence, fetchPublicKey, readEvidenceFile, REPO_PUBLIC_KEY_PEM } from './evidence'
export type { EvidenceFile, EvidenceReport, Tamper } from './evidence'
export { t, exactly, startsWith, containing, escapeRegExp } from './labels'
export { MODE, BASE_URL, APP_PATH, LANDMARK } from './env'
export type { AiKind, AiAnswer } from './ai-router'
export { answerPhotoButton, takePhotoNow, VERDICT, answerKindOf } from './app'
export type { ScanOutcome, ScanOptions, ChooserInfo, AnswerKind } from './app'
export { DEVICES } from './devices'
export { SIGNING_LIMIT_PER_MINUTE, heldBack } from './signing'
export type { SigningAnswer } from './signing'
