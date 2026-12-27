// Helpers for the field test's sections E and F (Settings, permits, and
// reading signs from the library), used by specs/field-ef.android.spec.ts:
// Settings set up the way a driver does it (E6, E7), photos "taken" with a
// camera button, the sign answer the app actually got, top-to-bottom order
// checks, and a watch on the push API.
import { expect, test, type BrowserContext, type Locator, type Page, type Response } from '@playwright/test'
import { takePhotoNow, type ParkProofApp } from './app'
import { MODE } from './env'
import { escapeRegExp, exactly, startsWith, t } from './labels'

/** The driver's name E6 saves. Made up, so no real name goes into a signed record. */
export const DRIVER_NAME = 'Test Driver'

/** The area printed on plan photo 4 (photos.permitArea25), typed the way E7 says. */
export const PERMIT_AREA = 'Area 25'

/** Every back button's sage green on the dark vault (#A9CFBE, src/components/ui/BackButton.tsx). */
export const SAGE = 'rgb(169, 207, 190)'

export type PermitType = 'accessible' | 'resident' | 'business'

// ── Settings ──

/** Settings' "Your name on records you share (optional)". */
export function nameField(page: Page): Locator {
  return page.getByLabel(startsWith('prefs.driverNameLabel'))
}

/** A saved permit in My permits, by its type ("Resident parking permit"). */
export function permitRow(page: Page, type: PermitType): Locator {
  return page.getByRole('listitem').filter({ has: page.getByText(exactly(`prefs.permitType.${type}`)) })
}

/** The add-a-permit form's area field ("Area or zone on the permit (optional)"). */
export function permitAreaField(page: Page): Locator {
  return page.getByLabel(startsWith('prefs.areaLabel'))
}

/** "Add a permit", then the permit type. Leaves the form open. */
export async function openPermitForm(app: ParkProofApp, type: PermitType): Promise<void> {
  await app.tap('prefs.addPermit')
  await app.page.getByRole('radio', { name: exactly(`prefs.permitType.${type}`) }).check()
}

/** E7: a resident permit issued in Victoria, the area typed in, no expiry, saved. */
export async function addResidentPermit(app: ParkProofApp, area: string = PERMIT_AREA): Promise<void> {
  const { page } = app
  await openPermitForm(app, 'resident')
  await page.getByLabel(exactly('prefs.issuingStateLabel')).selectOption({ label: t('prefs.state.VIC') })
  await permitAreaField(page).fill(area)
  await app.tap('prefs.savePermit')
  await expect(permitRow(page, 'resident')).toContainText(t('prefs.permitArea', { area }))
}

/**
 * E8's accessible permit, saved: "Save permit", then "Save this permit" on
 * the warning that comes first.
 */
export async function addAccessiblePermit(app: ParkProofApp): Promise<void> {
  await openPermitForm(app, 'accessible')
  await app.tap('prefs.savePermit')
  await app.tap('prefs.accessibleConfirm')
  await expect(permitRow(app.page, 'accessible')).toBeVisible()
}

/** A saved permit's own Delete button ("Delete Accessible parking permit"). */
export function deletePermitButton(page: Page, type: PermitType): Locator {
  return page.getByRole('button', {
    name: exactly('prefs.deletePermitLabel', { permit: t(`prefs.permitType.${type}`) }),
  })
}

/**
 * What section E leaves behind for the F steps that build on it, saved
 * through Settings the way a driver does it: the driver's name (E6), a
 * resident permit (E7) and, for F16, an accessible permit (E8 kept).
 * Starts anywhere, ends on Home.
 */
export async function setUpSettings(
  app: ParkProofApp,
  options: { name?: string; residentArea?: string; accessible?: boolean },
): Promise<void> {
  await app.openSettings()
  if (options.name !== undefined) {
    await nameField(app.page).fill(options.name)
    await app.tap('prefs.saveName')
    await expect(app.page.getByText(exactly('prefs.saved'))).toBeVisible()
  }
  if (options.residentArea !== undefined) await addResidentPermit(app, options.residentArea)
  if (options.accessible) await addAccessiblePermit(app)
  await app.back()
  await app.waitForHome()
}

// ── Photos ──

/**
 * Tap a camera button and answer its file chooser with a photo "taken
 * now". The app counts a file more than 2 minutes old as a library photo
 * even from a camera button (LIBRARY_AGE_MS in src/lib/session-photos.ts),
 * and a fixture's path would carry the file's own date, so the bytes go in
 * as a new file, which the browser dates now (the shared takePhotoNow).
 */
export async function takeCameraPhoto(button: Locator, file: string): Promise<void> {
  await takePhotoNow(button, file)
}

// ── The sign answer the app got ──

/** The parts of a sign answer (ParkingRules in src/types.ts) these tests read. */
export interface SignAnswer {
  sign_status?: string
  rules?: string
  sign_issues?: string[]
  can_park_now: boolean
  until: string | null
  confidence?: string
  requires_ticket?: boolean
  requires_disabled_permit?: boolean
  is_permit_zone?: boolean
  permit_area?: string | null
  permit_exception?: Array<{ applies: boolean; permit_type: string | null; text: string }>
  observations?: Array<{ scope: string; items: string[] }>
  recurring_restrictions?: Array<{
    kind: string
    days: string[]
    start: string
    end: string
    week_of_month?: number[]
    exceptions_text?: string
    label?: string
  }>
}

const SIGN_ROUTE = /\/sign-translate(?:\/status\/[^/]+)?$/

/** The sign answer in a /sign-translate response: a finished job's result, or a re-check's own body. */
async function signAnswerIn(response: Response): Promise<SignAnswer | null> {
  if (response.request().method() === 'OPTIONS') return null
  if (!SIGN_ROUTE.test(new URL(response.url()).pathname)) return null
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return null
  }
  if (!body || typeof body !== 'object') return null
  const reply = body as Record<string, unknown>
  const result = reply.status === 'done' ? reply.result : 'job_id' in reply || 'status' in reply ? null : reply
  return result && typeof result === 'object' && 'can_park_now' in result ? (result as SignAnswer) : null
}

/**
 * The next sign answer the app gets, whatever the AI router's mode: a
 * fresh read finishes in a status poll, replayed or not, and a re-check
 * answers its POST. In replay its times are the moved-forward ones the app
 * shows. Start waiting before the scan:
 *
 *   const answer = nextSignAnswer(page)
 *   await app.scanSign(photos.clearway, { recording: 'ef-clearway-resident' })
 *   const read = await answer
 */
export function nextSignAnswer(page: Page): Promise<SignAnswer> {
  const timeout = MODE === 'replay' ? 30_000 : 150_000
  const answer = page
    .waitForResponse(async (response) => (await signAnswerIn(response)) !== null, { timeout })
    .then(async (response) => {
      const read = await signAnswerIn(response)
      if (!read) throw new Error('The sign answer went away between two reads of the same response')
      return read
    })
  // A scan that fails first leaves this waiting: that failure is the one to report, not this.
  answer.catch(() => {})
  return answer
}

/** The permit exception the sign prints for a permit type, when it applies. */
export function printedException(read: SignAnswer, type: PermitType): { text: string } | null {
  return (read.permit_exception ?? []).find((e) => e.applies && e.permit_type === type) ?? null
}

// ── Screens ──

/** The answer screen's ON THE SIGN card. */
export function onTheSignCard(app: ParkProofApp): Locator {
  return app.page.locator('section').filter({ has: app.heading('result.onTheSign') })
}

/**
 * The screen's own back button (E3, F18): its label, drawn in sage green on
 * the dark green, and wholly on the screen at the top of the screen.
 * Emulation has no status bar or gesture bar, so "fully below the status
 * bar" stays a person's check.
 *
 * A screen opens at the scroll position of the screen before it (no view
 * scrolls to the top), so one opened from low on Home can open scrolled
 * down, with its back button above the screen. The plan doesn't ask about
 * that, so it doesn't fail the step: it's noted on the test as a "finding"
 * annotation (the JSON report keeps it), and the button is checked at the
 * top of the screen.
 */
export async function expectBackButton(app: ParkProofApp, screen: string, labelKey: string): Promise<void> {
  const { page } = app
  const back = app.backButton()
  await expect(back).toHaveText(exactly(labelKey))
  await expect(back).toHaveCSS('color', SAGE)
  const scrolledBy = await page.evaluate(() => Math.round(window.scrollY))
  const box = await back.boundingBox()
  if (scrolledBy > 0 && box && box.y < 0) {
    test.info().annotations.push({
      type: 'finding',
      description:
        `${screen} opened ${scrolledBy} px down, with "${t(labelKey)}" off the top of the screen: it kept the scroll ` +
        `position of the screen before instead of starting at the top.`,
    })
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(back).toBeInViewport({ ratio: 1 })
}

/** The answer screen's main button, whichever of its labels it shows. */
export function resultSaveButton(page: Page, labelKey: string): Locator {
  return page.getByRole('button', { name: exactly(labelKey) })
}

/** The rows of History (each opens a record): every button there but the back button. */
export function historyRows(page: Page): Locator {
  return page.getByRole('main').getByRole('button', { name: /^(?!\s*←)/ })
}

/**
 * A Home glass row's accessible name: its title, an optional line under
 * it, then its right-hand label ("Settings Sign in to sync").
 */
export function rowName(titleKey: string, detail: string): RegExp {
  return new RegExp(`^\\s*${escapeRegExp(t(titleKey))}(?:\\s*.+?)?\\s*${escapeRegExp(detail)}\\s*$`)
}

/** Text matching any of the patterns (for copy with two accepted variants). */
export function anyOf(...patterns: RegExp[]): RegExp {
  return new RegExp(patterns.map((p) => `(?:${p.source})`).join('|'))
}

/**
 * Each locator is on screen, and each starts lower on the page than the one
 * before it: the plan's "top to bottom" and "then".
 */
export async function expectTopToBottom(items: ReadonlyArray<readonly [string, Locator]>): Promise<void> {
  let above: { name: string; top: number } | null = null
  for (const [name, locator] of items) {
    await expect(locator, `${name} is on the screen`).toBeVisible()
    const box = await locator.boundingBox()
    if (!box) throw new Error(`${name} has no position on the page`)
    if (above) expect(box.y, `${name} is below ${above.name}`).toBeGreaterThan(above.top)
    above = { name, top: box.y }
  }
}

// ── F16's accessible bay sign ──

/**
 * F16 needs an accessible bay's sign, and e2e/fixtures has none, so this
 * one is drawn at test time in the same style as make-fixtures.mjs: a
 * white plate on a pole in a street, a green P, the blue accessible parking
 * symbol, ONLY, AT ALL TIMES. Synthetic, nothing real. The bytes can differ
 * between runs (fonts), which doesn't matter: a recording is found by its
 * name and the saved permits, not the photo.
 */
export const ACCESSIBLE_BAY_SIGN_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: 900px; height: 1200px; overflow: hidden; }
  body { position: relative; font-family: 'Bahnschrift', 'Arial Narrow', 'Roboto Condensed', Arial, sans-serif; }
  .line { font-weight: 700; font-stretch: condensed; letter-spacing: 1px; line-height: 1; }
</style></head><body>
  <div style="position:absolute;inset:0;background:linear-gradient(#7fb2e6 0%, #b9d6f2 45%, #dfe9f1 62%)"></div>
  <div style="position:absolute;left:-80px;top:120px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle at 40% 40%, #4f7f3a, #2c4f22 70%);filter:blur(3px)"></div>
  <div style="position:absolute;right:-40px;top:430px;width:420px;height:420px;background:#d9c7a7;border-left:10px solid #b9a27d"></div>
  <div style="position:absolute;left:0;right:0;bottom:0;height:230px;background:repeating-linear-gradient(90deg,#a9a49b 0 148px,#8f8a82 148px 151px),#a9a49b"></div>
  <div style="position:absolute;left:0;right:0;bottom:237px;height:60px;background:#5e8a3c"></div>
  <div style="position:absolute;inset:0;transform:perspective(1500px) rotateY(-9deg) rotateX(2deg)">
    <div style="position:absolute;left:432px;top:0;width:36px;height:1200px;background:linear-gradient(90deg,#6f747a,#c9ced3 35%,#9aa0a6 60%,#5d6268)"></div>
    <div style="position:absolute;left:170px;top:130px;width:560px;height:760px;background:#fbfbf8;border-radius:22px;box-shadow:0 10px 26px rgba(0,0,0,0.35), inset 0 0 0 6px #fbfbf8, inset 0 0 0 9px #1c1c1c">
      <div style="position:absolute;inset:50px 30px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center">
        <div class="line" style="color:#00843d;font-size:230px">P</div>
        <svg width="220" height="220" viewBox="0 0 100 100" aria-label="International Symbol of Access">
          <rect width="100" height="100" rx="6" fill="#1f5fb5"/>
          <circle cx="45" cy="17" r="8" fill="#fff"/>
          <path d="M43 30 L46 57 L69 57 L78 80" stroke="#fff" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M44 42 L63 42" stroke="#fff" stroke-width="7" stroke-linecap="round"/>
          <path d="M33 47 A 21 21 0 1 0 64 73" stroke="#fff" stroke-width="7" fill="none" stroke-linecap="round"/>
        </svg>
        <div class="line" style="color:#00843d;font-size:110px">ONLY</div>
        <div class="line" style="color:#00843d;font-size:64px">AT ALL TIMES</div>
        <svg width="420" height="64" viewBox="0 0 420 64"><path d="M6 32 L66 4 L66 22 L354 22 L354 4 L414 32 L354 60 L354 42 L66 42 L66 60 Z" fill="#00843d"/></svg>
      </div>
    </div>
  </div>
</body></html>`

/**
 * Draw the accessible bay sign into `file` (a JPEG, 900 x 1200) on `page`,
 * a page with no ParkProof on it: a second device's page from newDevice,
 * so the drawing gets its own 900 x 1200 window and the guard all the same.
 */
export async function drawAccessibleBaySign(page: Page, file: string): Promise<string> {
  await page.setContent(ACCESSIBLE_BAY_SIGN_HTML, { waitUntil: 'load' })
  await page.screenshot({ path: file, type: 'jpeg', quality: 86 })
  return file
}

// ── Push ──

/**
 * Every request to ParkProof's push API made in this context (subscribe,
 * schedule, weekly reminders...). These tests make none: notifications are
 * never granted, and Enable push is never tapped.
 */
export function watchPushRequests(context: BrowserContext): string[] {
  const seen: string[] = []
  context.on('request', (request) => {
    let pathname: string
    try {
      pathname = new URL(request.url()).pathname
    } catch {
      return
    }
    if (pathname.includes('/push/')) seen.push(`${request.method()} ${request.url()}`)
  })
  return seen
}
