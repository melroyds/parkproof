// Helpers for the field test's sections G and H, used by
// specs/field-gh.android.spec.ts:
//   G. Saving with photos, re-check, and Remind me
//   H. Weekly reminders and calendar files
// Record A built the way the plan builds it (the stacked sign, a side, the
// permit gate, a car photo, the condition grid and a note), photos "taken
// now" with a camera button, the Remind me screen's chips and outcomes, a
// stand-in for the browser's notification permission, the weekly reminder
// editor, and a reader for the calendar files it downloads.
import { randomUUID } from 'node:crypto'
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { takePhotoNow, type ParkProofApp } from './app'
import { escapeRegExp, exactly, startsWith, t } from './labels'
import { photos } from './photos'

/** The driver's name E6 saves in Settings. Made up, so no real name goes into a signed record. */
export const DRIVER_NAME = 'Test Driver'

/** G4's damage note, the plan's own example. */
export const DAMAGE_NOTE = 'Small scratch on rear bumper'

/**
 * Record A's sign: the real stacked sign in the repo (permit zone at
 * weekends, 1/4P on the left and 2P on the right on weekdays), whose read
 * the harness already recorded as `parking-sign`. Reusing it means the
 * photo is never sent to the AI a second time. The recorded read (a Sunday
 * evening) answers "you can park now" with a permit zone gate and a
 * Left/Right question; replayed, its time limit stays about 80 minutes
 * ahead. Read live, the answer depends on the hour: on a weekday night the
 * permit zone isn't in force, so there's no gate to tick (see RecordARead).
 */
export const RECORD_A = {
  recording: 'parking-sign',
  /** The side G1 taps in the recorded read: 2P on weekdays. A live read can word it its own way (recordASide). */
  side: 'Right side',
  /** G9a's re-check of that side (e2e/recordings/sign-refresh/<name>.json). */
  recheck: 'gh-parking-sign-right',
} as const

/** One position of a sign reading's side question (RuleVariant in src/types.ts), the parts these tests read. */
export interface SignOption {
  label: string
  rules: string
  /** What the sign shows for this position, grouped by sign element (ON THE SIGN). */
  observations?: Array<{ scope: string; items: string[] }>
  can_park_now: boolean
  is_permit_zone?: boolean
  /** The area code a permit zone names, null when it names none. */
  permit_area?: string | null
  requires_ticket?: boolean
  requires_disabled_permit?: boolean
}

/** A sign reading as the app got it (ParkingRules in src/types.ts), the parts these tests read. */
export interface SignRead {
  can_park_now: boolean
  confidence?: string
  is_permit_zone?: boolean
  requires_ticket?: boolean
  requires_disabled_permit?: boolean
  clarification?: { question: string; options: SignOption[] } | null
}

/** Record A's reading, the side G1 taps, and whether that side's answer has the permit zone gate. */
export interface RecordARead {
  read: SignRead
  /** The label of the side G1 taps: the right-hand one (2P on weekdays), worded as the reading words it. */
  side: string
  option: SignOption
  /** The PERMIT ZONE card's "Yes, I hold a valid permit for this area" shows for this side (the zone is in force now). */
  permitGate: boolean
}

/** The side G1 taps in a reading of the stacked sign: the option naming the right-hand side, else the last one. */
export function recordASide(read: SignRead): SignOption {
  const options = read.clarification?.options ?? []
  const option = options.find((o) => /\bright\b/i.test(o.label)) ?? options[options.length - 1]
  if (!option) throw new Error('The reading of the stacked sign asks no side question')
  return option
}

export type Angle = 'front' | 'rear' | 'left' | 'right' | 'detail'
export const ANGLES: readonly Angle[] = ['front', 'rear', 'left', 'right', 'detail']

/** The fixture each condition tile gets. */
export const CONDITION_PHOTOS: Readonly<Record<Angle, string>> = {
  front: photos.conditionFront,
  rear: photos.conditionRear,
  left: photos.conditionLeft,
  right: photos.conditionRight,
  detail: photos.conditionDetail,
}

/** "Front", "Rear", "Left side", "Right side", "Close-up (optional)". */
export function angleLabel(angle: Angle): string {
  return t(`photoGrid.${angle}`)
}

// ── Photos ──

/**
 * Tap a camera button and answer its file chooser with a photo "taken
 * now", and say what the input asked for (its `capture`, "environment"
 * for the camera straight away). Headless Chromium has no camera, so the
 * button's file chooser stands in for it. The shared helper (support/app.ts)
 * hands the bytes over as a new file, which the browser dates now: a
 * fixture's path would carry the file's own date, and the app records a
 * file more than 2 minutes old as a library photo even from a camera button
 * (LIBRARY_AGE_MS in src/lib/session-photos.ts).
 */
export { takePhotoNow }
export type { ChooserInfo } from './app'

// ── Settings ──

/** E6, done the way a driver does it: Settings, the name, Save name. Ends on Home. */
export async function saveDriverName(app: ParkProofApp, name: string = DRIVER_NAME): Promise<void> {
  await app.openSettings()
  await app.page.getByLabel(startsWith('prefs.driverNameLabel')).fill(name)
  await app.tap('prefs.saveName')
  await expect(app.page.getByText(exactly('prefs.saved'))).toBeVisible()
  await app.back()
  await app.waitForHome()
}

// ── Reading Record A's sign ──

/** The scanner's Translate (or Translate anyway, when the photo check has doubts). */
export function translateButton(page: Page): Locator {
  return page.getByRole('button', {
    name: new RegExp(`^\\s*(?:${escapeRegExp(t('scanner.translate'))}|${escapeRegExp(t('scanner.translateAnyway'))})\\s*$`),
  })
}

/**
 * G1: Home (or wherever), the scanner, Take a photo of the stacked sign,
 * Translate. Ends on the side question when `stopOnClarify`, else on the
 * chosen side's answer. Returns the reading the app got (replayed or
 * live), the side to tap and whether it has the permit zone gate.
 */
export async function scanRecordASign(app: ParkProofApp, options: { stopOnClarify?: boolean } = {}): Promise<RecordARead> {
  app.ai.use(RECORD_A.recording, 'sign-translate')
  if (!(await app.heading('scanner.header').isVisible())) await app.openScanner()
  await takePhotoNow(app.button('scanner.takePhoto').first(), photos.parkingSign)
  await translateButton(app.page).click()
  expect(await app.waitForScanOutcome()).toBe('clarify')
  const read = await app.ai.lastResult<SignRead>('sign-translate')
  const option = recordASide(read)
  // The side's own flag is merged up once it's picked (RuleVariant.is_permit_zone).
  const permitGate = (option.is_permit_zone ?? read.is_permit_zone) === true
  if (!options.stopOnClarify) {
    await app.pickClarifyOption(option.label)
    expect(await app.waitForScanOutcome(10_000)).toBe('result')
  }
  return { read, side: option.label, option, permitGate }
}

/**
 * On the answer for Record A's side: tick the permit zone gate when this
 * side has one (G1's "Tick any gate that applies to you"), and check that
 * Save & remind me is then open. A live read on a weekday night has no
 * gate (the zone is in force at weekends): then there's nothing to tick,
 * and the report says so.
 */
export async function passRecordAGates(app: ParkProofApp, recordA: RecordARead): Promise<void> {
  const { page } = app
  if (recordA.permitGate) {
    await permitZoneTick(page).check()
  } else {
    await expect(permitZoneTick(page)).toHaveCount(0)
    test.info().annotations.push({
      type: 'note',
      description: `The reading the app got has no permit zone in force for "${recordA.side}" right now, so there was no gate to tick.`,
    })
  }
  await expect(saveAndRemindButton(page)).toBeEnabled()
}

/** The answer screen's ON THE SIGN card. */
export function onTheSignCard(app: ParkProofApp): Locator {
  return app.page.locator('section').filter({ has: app.heading('result.onTheSign') })
}

/** The permit zone gate's tick box, "Yes, I hold a valid permit for this area". */
export function permitZoneTick(page: Page): Locator {
  return page.getByRole('checkbox', { name: exactly('result.permitZone.ack') })
}

/** The answer screen's Save & remind me. */
export function saveAndRemindButton(page: Page): Locator {
  return page.getByRole('button', { name: exactly('result.logCta') })
}

// ── The logger ──

/** "Who's driving? (optional)", with the name it will save beside it while closed. */
export function driverToggle(page: Page): Locator {
  return page.getByRole('button', { name: startsWith('logger.driver.label') })
}

/** "Record the car's condition (optional)". */
export function conditionToggle(page: Page): Locator {
  return page.getByRole('button', { name: startsWith('logger.condition.toggle') })
}

/** The condition section's body (the grid and the note), once open. */
export function conditionBody(page: Page): Locator {
  return page.locator('section').filter({ has: conditionToggle(page) })
}

/** A condition tile before its photo: "Take a photo: Front". */
export function conditionTile(page: Page, angle: Angle): Locator {
  return page.getByRole('button', { name: exactly('photoGrid.take', { angle: angleLabel(angle) }) })
}

/** A condition tile after its photo: the list item holding "Retake: Front". */
export function takenTile(page: Page, angle: Angle): Locator {
  return page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: exactly('photoGrid.retake', { angle: angleLabel(angle) }) }) })
}

/** The condition note ("Damage you noticed"), in the logger or the add-photos sheet. */
export function damageNoteField(page: Page): Locator {
  return page.getByLabel(exactly('logger.condition.noteLabel'))
}

/** The proof section when a gate opened it: its heading "Proof of payment or permit". */
export function proofHeading(page: Page): Locator {
  return page.getByRole('heading', { name: exactly('logger.proof.heading') })
}

/** The proof section when no gate applies: the closed toggle "Proof of payment or permit (optional)". */
export function proofToggle(page: Page): Locator {
  return page.getByRole('button', { name: startsWith('logger.proof.toggle') })
}

/** "Add a photo of your ticket or permit (optional)", the proof section's camera button. */
export function proofAddButton(page: Page): Locator {
  return page.getByRole('button', { name: exactly('logger.proof.addMeterTicketOrPermit') })
}

/** The type picker under a proof photo ("WHAT THE PHOTO SHOWS"). */
export function proofTypePicker(page: Page): Locator {
  return page.getByRole('group', { name: exactly('proof.typeLegend') })
}

/**
 * Remember every text a status region ([role=status]) shows from now on,
 * so a state that only flashes by ("Saving photo…") can still be checked.
 * Returns a reader for what was seen.
 */
export async function watchStatusTexts(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __e2eStatusSeen?: string[] }
    if (w.__e2eStatusSeen) return
    const seen: string[] = []
    w.__e2eStatusSeen = seen
    const note = () => {
      for (const el of Array.from(document.querySelectorAll('[role="status"]'))) {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (text && !seen.includes(text)) seen.push(text)
      }
    }
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true })
    note()
  })
  return () => page.evaluate(() => (window as unknown as { __e2eStatusSeen?: string[] }).__e2eStatusSeen ?? [])
}

/** G4: open the condition section and take every angle with the camera, then type the note. */
export async function fillConditionSection(app: ParkProofApp, note: string = DAMAGE_NOTE): Promise<void> {
  const { page } = app
  const toggle = conditionToggle(page)
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  for (const angle of ANGLES) {
    await takePhotoNow(conditionTile(page, angle), CONDITION_PHOTOS[angle])
    await expect(takenTile(page, angle).getByText(exactly('photoGrid.saved'))).toBeVisible()
  }
  await damageNoteField(page).fill(note)
}

export interface RecordAOptions {
  /** G3's car photo, with the camera. Default true. */
  car?: boolean
  /** G4: the five condition photos and the damage note. Default false. */
  condition?: boolean
}

/**
 * Record A without the checks: the stacked sign, the right side, the
 * permit gate ticked when the side has one, Save & remind me, the
 * location, the car photo, the condition photos and note when asked, Save
 * record. Ends on the reminder screen. Saving signs the record on the live
 * server (/sign-session). Returns the reading and the side it saved.
 */
export async function saveRecordA(app: ParkProofApp, options: RecordAOptions = {}): Promise<RecordARead> {
  const { page } = app
  const recordA = await scanRecordASign(app)
  await passRecordAGates(app, recordA)
  await saveAndRemindButton(page).click()
  await expect(app.heading('logger.header')).toBeVisible()
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  if (options.car !== false) {
    await takePhotoNow(app.button('scanner.takePhoto').first(), photos.car)
    await expect(page.getByRole('img', { name: exactly('logger.carAtSpot') })).toBeVisible()
  }
  if (options.condition) await fillConditionSection(app)
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
  return recordA
}

/**
 * G13: Home, Scan another sign, "No sign here? Just log my park →", then
 * "Skip: just save GPS + time", or a surroundings photo from the library
 * and "Continue to log", then Save record. Ends on the reminder screen.
 */
export async function saveNoSignRecord(app: ParkProofApp, options: { surroundings?: string } = {}): Promise<void> {
  await app.openScanner()
  await app.tap('scanner.noSignHere')
  if (options.surroundings) {
    await app.choosePhoto('scanner.noSignFromLibrary', options.surroundings)
    await app.tap('scanner.noSignContinue')
  } else {
    await app.tap('scanner.noSignSkip')
  }
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
}

/**
 * Wait until every record saved in this browser is signed: link 0 and each
 * part after it have ParkProof's signature (none still waiting). Read from
 * the records store, for steps that need the signing done before they go
 * on (offline, the backup box), not as a check of what the screen says.
 */
export async function waitForRecordsSigned(page: Page, options: { parts?: number; timeout?: number } = {}): Promise<void> {
  const parts = options.parts ?? 2
  const allSigned = () =>
    page.waitForFunction(
      (wanted) => {
        let records: Array<{ signature?: unknown; addenda?: Array<{ bundle?: unknown; rejected?: unknown }> }>
        try {
          records = JSON.parse(localStorage.getItem('parkproof.sessions.v1') ?? '[]')
        } catch {
          return false
        }
        if (!Array.isArray(records) || records.length === 0) return false
        return records.every((r) => {
          const addenda = Array.isArray(r.addenda) ? r.addenda : []
          const signed = (r.signature ? 1 : 0) + addenda.filter((a) => a && a.bundle).length
          return signed >= wanted && addenda.every((a) => a && (a.bundle || a.rejected))
        })
      },
      parts,
      { timeout: 15_000, polling: 500 },
    )
  // The server's limit of 30 signatures a minute per IP address can hold a
  // part back; ParkProof signs it on its next sweep, which coming back
  // online starts (at most once a minute per record). So, like
  // app.waitForSignedParts, nudge it every 15 s, for up to 3 minutes.
  const deadline = Date.now() + (options.timeout ?? 180_000)
  let nudged = false
  for (;;) {
    try {
      await allSigned()
      return
    } catch (err) {
      if (Date.now() >= deadline) throw err
    }
    if (!nudged) {
      nudged = true
      const info = test.info()
      if (info.timeout > 0) info.setTimeout(info.timeout + 180_000)
      info.annotations.push({ type: 'signing', description: "A record wasn't signed within 15 s: nudged ParkProof's signing sweep (an online event) until it was." })
    }
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
  }
}

/** Each locator is on the page, and each starts lower than the one before it. */
export async function expectTopToBottom(items: ReadonlyArray<readonly [string, Locator]>): Promise<void> {
  for (const [name, locator] of items) await expect(locator, `${name} is on the screen`).toBeVisible()
  let above: { name: string; top: number } | null = null
  for (const [name, locator] of items) {
    const box = await locator.boundingBox()
    if (!box) throw new Error(`${name} has no position on the page`)
    if (above) expect(box.y, `${name} is below ${above.name}`).toBeGreaterThan(above.top)
    above = { name, top: box.y }
  }
}

// ── The reminder screen ──

/** An expiry chip ("30 min", "At expiry"); its accessible name goes on with when it fires. */
export function expiryChip(page: Page, minutesBefore: number): Locator {
  const label = minutesBefore === 0 ? t('reminders.chipAtExpiry') : t('reminders.chipMin', { count: minutesBefore })
  return page.getByRole('button', { name: new RegExp(`^${escapeRegExp(label)},`) })
}

/** A no-sign record's chip ("30 min", "1 hour", "2 hours"...). */
export function checkInChip(page: Page, minutesFromNow: number): Locator {
  const label =
    minutesFromNow < 60
      ? t('reminders.noSign.chipMin', { count: minutesFromNow })
      : t('reminders.noSign.chipHour', { count: minutesFromNow / 60 })
  return page.getByRole('button', { name: label, exact: true })
}

/** "You'll be reminded at ..." under the chips. */
export function reminderSummary(page: Page): Locator {
  return page.getByText(exactly('reminders.summaryWithSelections'))
}

/** The one Remind me button ("Setting up…" while it works). */
export function remindMeButton(page: Page): Locator {
  return page.getByRole('button', {
    name: new RegExp(`^\\s*(?:${escapeRegExp(t('reminders.remindMe.cta'))}|${escapeRegExp(t('reminders.remindMe.busy'))})\\s*$`),
  })
}

/** The closed-by-default "Tips for Android phones" under a Remind me button. */
export function androidTips(page: Page): Locator {
  return page.locator('details').filter({ has: page.getByText(exactly('reminders.androidTips.summary')) })
}

/** The time a chip's "Fires at ..." tooltip names ("4:45 pm"). */
export async function chipFireTime(chip: Locator): Promise<string> {
  const title = (await chip.getAttribute('title')) ?? ''
  const match = /(\d{1,2}:\d{2}\s*[ap]m)/i.exec(title)
  if (!match) throw new Error(`The chip's tooltip "${title}" names no time`)
  return match[1]
}

/** A clock time as a pattern that ignores the kind of space before am/pm. */
export function clockPattern(time: string): string {
  return escapeRegExp(time.trim()).replace(/\s+/g, '\\s*')
}

// ── The browser's notification permission ──

export type PermissionState = 'default' | 'denied' | 'granted'

interface NotificationStandIn {
  permission: PermissionState
  answer: 'granted' | 'denied'
  /** Times the browser would have shown its prompt (requestPermission while not yet asked). */
  prompts: number
  /** Every requestPermission call, prompt or not. */
  calls: number
}

/**
 * Stand in for the browser's notification permission, as the page sees it,
 * before ParkProof loads: Notification.permission reads `permission`, and
 * Notification.requestPermission() while it is 'default' counts a prompt
 * and answers `answer`, the way a driver taps Allow or Don't allow.
 *
 * Only the page's view changes. The browser's own permission stays as
 * headless Chromium has it (denied), so the push service never gives this
 * page a subscription, nothing can be pushed to it, and the safety guard
 * still blocks /push/subscribe. That keeps the suite's rule: notifications
 * are never really granted.
 *
 * 'default' plays a browser that hasn't asked yet (G18), 'granted' one
 * where notifications were allowed (E9, G21), 'denied' one that blocked
 * them.
 */
export async function emulateNotifications(
  context: BrowserContext,
  options: { permission: PermissionState; answer?: 'granted' | 'denied' },
): Promise<void> {
  await context.addInitScript(
    (initial: { permission: PermissionState; answer: 'granted' | 'denied' }) => {
      const N = (window as unknown as { Notification?: unknown }).Notification as
        | (Record<string, unknown> & object)
        | undefined
      if (!N) return
      const state = { permission: initial.permission, answer: initial.answer, prompts: 0, calls: 0 }
      Object.defineProperty(window, '__e2eNotifications', { value: state, configurable: true })
      Object.defineProperty(N, 'permission', { configurable: true, get: () => state.permission })
      Object.defineProperty(N, 'requestPermission', {
        configurable: true,
        writable: true,
        value: (callback?: (permission: string) => void) => {
          state.calls++
          if (state.permission === 'default') {
            state.prompts++
            state.permission = state.answer
          }
          const result = Promise.resolve(state.permission)
          if (typeof callback === 'function') void result.then(callback)
          return result
        },
      })
    },
    { permission: options.permission, answer: options.answer ?? 'denied' },
  )
}

/** What the stand-in has seen so far on this page. */
export async function notificationStandIn(page: Page): Promise<NotificationStandIn> {
  return page.evaluate(() => {
    const state = (window as unknown as { __e2eNotifications?: NotificationStandIn }).__e2eNotifications
    if (!state) throw new Error('emulateNotifications() was not called before the page loaded')
    return { ...state }
  })
}

/** Change the permission the page sees, as the browser's site settings would (G21's Allow). */
export async function setNotificationPermission(page: Page, permission: PermissionState): Promise<void> {
  await page.evaluate((value) => {
    const state = (window as unknown as { __e2eNotifications?: NotificationStandIn }).__e2eNotifications
    if (!state) throw new Error('emulateNotifications() was not called before the page loaded')
    state.permission = value
  }, permission)
}

/**
 * Every request this context makes to ParkProof's push API (subscribe,
 * schedule, cancel, the weekly routes). These tests expect none: push
 * can't be set up in headless Chromium, and no test may book a real
 * reminder. The safety guard blocks /push/subscribe on its own; this also
 * catches a booking.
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

/**
 * Every /sign-session answer in this context that refused to sign ("429
 * POST ..."). A 429 is the server's limit of 30 a minute from one address,
 * which a busy run can reach: the part then waits for the app's next sweep
 * (at most once a minute), and a wait for "2 parts signed" can run out. A
 * 400 is a part the server refused for good. Either is worth saying when a
 * test fails.
 */
export function watchSigningRefusals(context: BrowserContext): string[] {
  const refused: string[] = []
  context.on('response', (response) => {
    if (response.request().method() !== 'POST' || !response.url().endsWith('/sign-session')) return
    if (response.status() >= 400) refused.push(`${response.status()} POST ${response.url()}`)
  })
  return refused
}

/**
 * Wait until ParkProof's service worker controls the page. On Android an
 * open tab can only show an alert through it, so until then the app (rightly)
 * says no reminder can alert this phone. It takes over once it has saved
 * every file in its precache, one after another: the live app's 61 took
 * 32 s on a slow line on 23 Dec 2026 (the design audit's Tier 2 cut the
 * precache to 38).
 */
export async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, undefined, { timeout: 60_000 })
}

// ── The record screen ──

/** "SIGNED PARTS OF THIS RECORD", the chain panel's toggle (its name goes on with "2 parts signed"). */
export function chainToggle(page: Page): Locator {
  return page.getByRole('button', { name: new RegExp(`^\\s*${escapeRegExp(t('chain.heading'))}`) })
}

/** The chain panel. */
export function chainPanel(page: Page): Locator {
  return page.locator('section').filter({ has: chainToggle(page) })
}

/** Open the chain panel if it is closed. */
export async function openChainPanel(page: Page): Promise<void> {
  const toggle = chainToggle(page)
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
}

/** One part in the chain panel ("Arrival", "Details at parking"...), by its chain.kind key. */
export function chainPart(page: Page, kindKey: string): Locator {
  return chainPanel(page).getByRole('listitem').filter({ has: page.getByText(exactly(kindKey)) })
}

/**
 * The photo rows of a finished check (under "PHOTOS"): every row in the
 * panel that gives a photo's result, whatever the result.
 */
export function checkedPhotoRows(page: Page): Locator {
  const results = [
    escapeRegExp(t('verifier.photo.matches')),
    escapeRegExp(t('verifier.photo.differs')),
    // "Photo not on this device. ..." in its signed and development-key forms.
    escapeRegExp(t('session.photoNotOnDevice', { fingerprint: '' }).split('.')[0]),
  ]
  return chainPanel(page)
    .getByRole('listitem')
    .filter({ hasText: new RegExp(results.join('|')) })
}

/**
 * A group of the record's evidence photos ("Condition when parked", "Proof
 * of payment or permit"): the block its heading starts. The card around
 * the groups is a section too, so the group is found from its heading.
 */
export function evidenceGroup(page: Page, groupKey: string): Locator {
  return page.getByRole('heading', { name: exactly(groupKey), level: 3 }).locator('..')
}

// ── Weekly reminders ──

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'
export const WEEKDAYS: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

/** The zone every device in the suite runs in, and the one new weekly reminders use. */
export const ZONE = 'Australia/Melbourne'

export interface WallClock {
  /** 'YYYY-MM-DD' in Melbourne. */
  date: string
  /** 'HH:MM', 24-hour, in Melbourne. */
  hhmm: string
  weekday: Weekday
}

/** A moment on Melbourne's wall clock. */
export function melbourne(at: Date | number): WallClock {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(new Date(at))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const weekday = ({ Mon: 'MO', Tue: 'TU', Wed: 'WE', Thu: 'TH', Fri: 'FR', Sat: 'SA', Sun: 'SU' } as const)[
    part('weekday').slice(0, 3) as 'Mon'
  ]
  if (!weekday) throw new Error(`Unknown weekday "${part('weekday')}"`)
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hhmm: `${part('hour')}:${part('minute')}`, weekday }
}

/** Tomorrow on Melbourne's calendar: its date and weekday. */
export function melbourneTomorrow(now: number = Date.now()): { date: string; weekday: Weekday } {
  return addDays(melbourne(now).date, 1)
}

/** `ms` rounded up to the next whole 5 minutes (Melbourne's offset is whole hours, so its clock rounds the same). */
export function roundUpTo5Minutes(ms: number): number {
  const step = 5 * 60_000
  return Math.ceil(ms / step) * step
}

/** "7 am", "9:30 pm": the app's own way of writing a weekly reminder's times (recurring-copy.ts formatClock). */
export function formatClock(hhmm: string, suffix = true): string {
  const h = Number(hhmm.slice(0, 2))
  const m = Number(hhmm.slice(3, 5))
  const hour12 = h % 12 === 0 ? 12 : h % 12
  const base = m === 0 ? String(hour12) : `${hour12}:${hhmm.slice(3, 5)}`
  return suffix ? `${base} ${h < 12 ? 'am' : 'pm'}` : base
}

/** "7 to 9 am", "11 am to 1 pm" (recurring-copy.ts timeRangeText). */
export function timeRangeText(start: string, end: string): string {
  const samePeriod = Number(start.slice(0, 2)) < 12 === Number(end.slice(0, 2)) < 12 && end > start
  return t('recurring.timeRange', { start: formatClock(start, !samePeriod), end: formatClock(end) })
}

/** "Tuesday", or "Monday to Friday" for three or more days in a row (recurring-copy.ts daysText, for these two cases). */
export function daysText(days: readonly Weekday[]): string {
  const idx = WEEKDAYS.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0)
  const name = (i: number) => t(`recurring.days.${WEEKDAYS[i]}`)
  if (idx.length === 1) return name(idx[0])
  if (idx.length >= 3 && idx[idx.length - 1] - idx[0] === idx.length - 1) {
    return t('recurring.dayRange', { from: name(idx[0]), to: name(idx[idx.length - 1]) })
  }
  throw new Error('daysText covers one day, or three or more days in a row')
}

/** "Every week on Tuesday, 7 to 9 am", "Every week on Monday to Friday, 7 to 9 am". */
export function weeklySummary(days: Weekday | readonly Weekday[], start: string, end: string): string {
  return t('recurring.summary', {
    schedule: t('recurring.schedule.weekly', { days: daysText(typeof days === 'string' ? [days] : days) }),
    range: timeRangeText(start, end),
  })
}

/** "4:45 pm" for an 'HH:MM' time, as a pattern (the app's clock may use a narrow space). */
export function clock12Pattern(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2))
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${hhmm.slice(3, 5)}\\s*${h < 12 ? 'am' : 'pm'}`
}

/** A weekly reminder as the app stores it (RecurringRule in src/types.ts). */
export interface StoredRule {
  id: string
  label: string
  kind: 'street_cleaning' | 'clearway' | 'no_stopping' | 'other'
  days: Weekday[]
  start: string
  end: string
  frequency: 'weekly' | 'fortnightly' | 'monthly_nth'
  nth: number[]
  anchor_date: string
  timezone: string
  address: string | null
  remind_evening_before: string | null
  remind_minutes_before: number | null
  push: boolean
  paused: boolean
  sequence: number
}

/** Record W's weekly reminder's name. */
export const RECORD_W_RULE_NAME = 'Clearway'

/**
 * What section F leaves behind for H1: Record W's weekly reminder, which F
 * makes from the clearway sign (plan photo 5) with "Remind me every week":
 * Clearway, Monday to Friday, 7 to 9 am, every week, 8 pm the evening
 * before and 1 hour before, notify on (ruleFromRestriction's defaults).
 */
export function recordWRule(now: number = Date.now()): StoredRule {
  return {
    id: randomUUID(),
    label: RECORD_W_RULE_NAME,
    kind: 'clearway',
    days: ['MO', 'TU', 'WE', 'TH', 'FR'],
    start: '07:00',
    end: '09:00',
    frequency: 'weekly',
    nth: [],
    anchor_date: melbourne(now).date,
    timezone: ZONE,
    address: null,
    remind_evening_before: '20:00',
    remind_minutes_before: 60,
    push: true,
    paused: false,
    sequence: 0,
  }
}

/**
 * Put weekly reminders in the app's store (parkproof.recurring.v1) before
 * ParkProof first loads, as a phone that already has them. Only into an
 * empty store, so a reload never brings back a reminder the test deleted.
 * A stored reminder is enough for Home to show the weekly row on a first
 * visit, so no record (and no signing) is needed to reach the list.
 */
export async function seedWeeklyRules(context: BrowserContext, rules: readonly StoredRule[]): Promise<void> {
  await context.addInitScript((items: readonly StoredRule[]) => {
    try {
      if (!location.pathname.startsWith('/app')) return
      if (localStorage.getItem('parkproof.recurring.v1') === null) {
        localStorage.setItem('parkproof.recurring.v1', JSON.stringify(items))
      }
    } catch {
      // A document without storage (about:blank): nothing to seed.
    }
  }, rules)
}

/** 'YYYY-MM-DD' plus `days` calendar days, and that date's weekday. */
export function addDays(date: string, days: number): { date: string; weekday: Weekday } {
  const [y, m, d] = date.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + days))
  return { date: next.toISOString().slice(0, 10), weekday: WEEKDAYS[(next.getUTCDay() + 6) % 7] }
}

/**
 * For a rule on `days` from `start` to `end` (same day): is it on at
 * `now`, and when does it next start (Melbourne wall clock)?
 */
export function weeklyTiming(
  rule: Pick<StoredRule, 'days' | 'start' | 'end'>,
  now: number = Date.now(),
): { onNow: boolean; next: { date: string; hhmm: string } } {
  const wall = melbourne(now)
  const onNow = rule.days.includes(wall.weekday) && wall.hhmm >= rule.start && wall.hhmm < rule.end
  for (let n = 0; n <= 7; n++) {
    const day = addDays(wall.date, n)
    if (rule.days.includes(day.weekday) && (n > 0 || wall.hhmm < rule.start)) {
      return { onNow, next: { date: day.date, hhmm: rule.start } }
    }
  }
  throw new Error('A weekly rule with no day in the next week')
}

/** A weekly reminder's card in the list, by its name. */
export function ruleCard(page: Page, name: string): Locator {
  return page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true, level: 3 }) })
}

/** A card's own button: "Edit: Test sweep", "Pause: Test sweep", "Add to calendar: Test sweep". */
export function ruleButton(page: Page, key: 'common.edit' | 'recurring.pause' | 'recurring.resume' | 'recurring.calendar', name: string): Locator {
  return page.getByRole('button', { name: `${t(key)}: ${name}`, exact: true })
}

export interface RuleInput {
  name: string
  /** The one day it is on. */
  day: Weekday
  /** 'HH:MM'. Left as the editor has it (7:00) when missing. */
  start?: string
  /** 'HH:MM'. Left as the editor has it (9:00) when missing. */
  end?: string
  /** Keep "The evening before, at" ticked (8 pm). Default true, as a new reminder starts. */
  evening?: boolean
  /** "Before it starts": minutes, or null to untick it. Default 60, as a new reminder starts. */
  before?: number | null
}

/** A day chip in the editor (its native checkbox is visually hidden in a chip). */
function dayChip(page: Page, day: Weekday): Locator {
  return page.locator('label').filter({ has: page.getByRole('checkbox', { name: t(`recurring.days.${day}`), exact: true }) })
}

/** A day's tick box in the editor ("Monday"). */
export function dayCheckbox(page: Page, day: Weekday): Locator {
  return page.getByRole('checkbox', { name: t(`recurring.days.${day}`), exact: true })
}

/**
 * Fill the open editor the way H2 and H7 say: the name, only `day` ticked
 * (tapping Mon off unless it is the day), the times, the two reminder
 * choices, "Notify me on this phone" left on. Doesn't save.
 */
export async function fillRule(page: Page, input: RuleInput): Promise<void> {
  await page.getByLabel(t('recurring.field.label'), { exact: true }).fill(input.name)
  // Tick the day first, then untick the others, as a driver taps.
  if (!(await dayCheckbox(page, input.day).isChecked())) await dayChip(page, input.day).click()
  for (const day of WEEKDAYS) {
    if (day !== input.day && (await dayCheckbox(page, day).isChecked())) await dayChip(page, day).click()
  }
  for (const day of WEEKDAYS) {
    if (day === input.day) await expect(dayCheckbox(page, day)).toBeChecked()
    else await expect(dayCheckbox(page, day)).not.toBeChecked()
  }
  if (input.start) await page.getByLabel(t('recurring.field.start'), { exact: true }).fill(input.start)
  if (input.end) await page.getByLabel(t('recurring.field.end'), { exact: true }).fill(input.end)
  const evening = page.getByRole('checkbox', { name: t('recurring.remind.evening'), exact: true })
  if (input.evening === false) await evening.uncheck()
  const before = page.getByRole('checkbox', { name: t('recurring.remind.before'), exact: true })
  if (input.before === null) {
    await before.uncheck()
  } else if (input.before !== undefined) {
    const label =
      input.before >= 60 && input.before % 60 === 0
        ? t('recurring.remind.hours', { count: input.before / 60 })
        : t('recurring.remind.minutes', { count: input.before })
    await page.getByRole('combobox', { name: t('recurring.remind.before'), exact: true }).selectOption({ label })
  }
  await expect(page.getByRole('checkbox', { name: t('recurring.field.push'), exact: true })).toBeChecked()
}

/** On the weekly list: Add a weekly reminder, fill it in, Save. Ends back on the list. */
export async function addWeeklyReminder(app: ParkProofApp, input: RuleInput): Promise<void> {
  await app.tap('recurring.add')
  await expect(app.heading('recurring.editTitleNew')).toBeVisible()
  await fillRule(app.page, input)
  await app.page.getByRole('button', { name: t('common.save'), exact: true }).click()
  await expect(app.heading('recurring.title')).toBeVisible()
  await expect(ruleCard(app.page, input.name)).toBeVisible()
}

// ── Calendar files ──

export interface IcsComponent {
  /** Property lines, unfolded, as [name with parameters, raw value]. */
  props: Array<[string, string]>
  /** VALARMs inside a VEVENT. */
  alarms: IcsComponent[]
}

/** RFC 5545 text, unescaped ("\\," to ",", "\\n" to a line break). */
export function icsText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

/** The VEVENTs of a calendar file, with their VALARMs. Folded lines are joined first. */
export function parseIcsEvents(text: string): IcsComponent[] {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l.length > 0)
  const events: IcsComponent[] = []
  let event: IcsComponent | null = null
  let alarm: IcsComponent | null = null
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') event = { props: [], alarms: [] }
    else if (line === 'END:VEVENT') {
      if (event) events.push(event)
      event = null
    } else if (line === 'BEGIN:VALARM') alarm = { props: [], alarms: [] }
    else if (line === 'END:VALARM') {
      if (alarm && event) event.alarms.push(alarm)
      alarm = null
    } else {
      const colon = line.indexOf(':')
      if (colon < 0) continue
      const entry: [string, string] = [line.slice(0, colon), line.slice(colon + 1)]
      if (alarm) alarm.props.push(entry)
      else if (event) event.props.push(entry)
    }
  }
  return events
}

/** A property's value (the first one named `name`, parameters ignored), or null. */
export function icsProp(component: IcsComponent, name: string): string | null {
  const hit = component.props.find(([key]) => key === name || key.startsWith(`${name};`))
  return hit ? hit[1] : null
}
