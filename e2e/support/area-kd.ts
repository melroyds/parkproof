// Helpers for the field test's section K (Got a fine?, and the language
// check) and the desk steps D3 to D12 (the evidence file, the PDF route and
// the website), used by specs/field-k.android.spec.ts and
// specs/desk.desktop.spec.ts:
//   - making the records the steps need (Record A with a driver, a handover
//     and a departure; Record M with condition photos and a proof photo),
//   - the notice screen's date and time boxes,
//   - the language pill and the "no English left, no em-dash" screen check,
//   - reading a downloaded PDF's text in Node (jsPDF's output: plain
//     content streams, WinAnsi built-in fonts and Identity-H Noto fonts
//     with a ToUnicode map), so the PDF steps (K8, K10, K11, D6) can be
//     checked without a person opening the file,
//   - following the /verify/ page's PowerShell commands, and openssl and
//     certutil when the machine has them,
//   - the website's visible text.
// Nothing here signs in, sends feedback or calls the AI directly: AI
// answers come through the router (e2e/recordings, kd-* names) and signing
// stays live.
import { spawnSync } from 'node:child_process'
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { ParkProofApp } from './app'
import { RECORDINGS_DIR, REPO_ROOT } from './env'
import { containing, escapeRegExp, exactly, startsWith, t, type Vars } from './labels'
import { photos } from './photos'

// ─── Names ─────────────────────────────────────────────────────────────────

/** Who the records say was driving. Made up, so no real name goes into a signed record. */
export const DRIVER = 'Test Driver'
/** Who the car is handed to (plan I11). Made up as well. */
export const NEXT_DRIVER = 'Alex Example'
/** Record M's damage note (plan IP2). */
export const DAMAGE_NOTE = 'Small scratch on rear bumper'

/** The AI recordings these specs use (e2e/recordings/<kind>/<name>.json). */
export const REC = {
  /** Plan photo 1, "2P at all times", read with no saved permits. */
  sign: 'kd-sign-2p',
  /** Plan photo 6, the fictional Testville notice. */
  notice: 'kd-notice-testville',
  /** K1's coffee cup through the notice reader. */
  cup: 'kd-cup-not-a-notice',
  /** K6: an appeal drafted from the Testville notice and Record A. */
  appeal: 'kd-appeal-testville-record-a',
} as const

/** The zone every device stands in (the landmark is in Melbourne). */
export const ZONE = 'Australia/Melbourne'

export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/**
 * The phone's clock (this machine's) and ParkProof's server clock can be a
 * few seconds apart (a record's phone arrived_at can come after its
 * server signed_at). Times the tests pick stay this far from a minute's edge.
 */
export const CLOCK_MARGIN = 10_000

// ─── Records as the app stores them ────────────────────────────────────────

export interface StoredBundle {
  schema: string
  key_alias: string
  signed_at: string
  canonical_payload: string
  signature_base64: string
}

export interface StoredAddendum {
  id: string
  seq: number
  kind: string
  captured_at: string
  data: Record<string, unknown> | null
  bundle?: StoredBundle | null
  rejected?: boolean
}

/** The parts of a ParkingSession (src/types.ts) these tests read. */
export interface StoredRecord {
  id: string
  arrived_at: string
  ended_at?: string | null
  rules?: string
  location?: { lat: number; lng: number; address?: string | null } | null
  signature?: StoredBundle | null
  addenda?: StoredAddendum[]
  driver_name?: string | null
}

/** Every record on this device (parkproof.sessions.v1), as stored. */
export async function storedRecords(page: Page): Promise<StoredRecord[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('parkproof.sessions.v1') ?? '[]') as StoredRecord[])
}

/** The one record a test made. */
export async function onlyRecord(page: Page): Promise<StoredRecord> {
  const records = await storedRecords(page)
  expect(records, 'the test should have made exactly one record').toHaveLength(1)
  return records[0]
}

/** A record's part of one kind (the signed one when there are two). */
export function partOf(record: StoredRecord, kind: string): StoredAddendum | undefined {
  const parts = (record.addenda ?? []).filter((a) => a.kind === kind && !a.rejected)
  return parts.find((a) => !!a.bundle) ?? parts[0]
}

/** A part's data as ParkProof signed it (the signed payload's data). */
export function signedData(part: StoredAddendum | undefined): Record<string, unknown> {
  if (!part?.bundle) throw new Error(`The ${part?.kind ?? 'missing'} part isn't signed`)
  return (JSON.parse(part.bundle.canonical_payload) as { data: Record<string, unknown> }).data
}

export const ms = (iso: string | null | undefined): number => {
  const value = Date.parse(iso ?? '')
  if (!Number.isFinite(value)) throw new Error(`Not a time: ${String(iso)}`)
  return value
}

// ─── Times, as the notice screen shows them ───────────────────────────────

/**
 * A moment as src/lib/time-format.ts formatInZone writes it ("Sun 6 Dec,
 * 11:31 pm AEDT"): the same Intl parts, put together the same way.
 */
export function inZone(at: number, zone: string = ZONE): string {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).formatToParts(new Date(at))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')} ${part('day')} ${part('month')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()} ${part('timeZoneName')}`
}

/** The values the notice's date and time boxes take for a moment ('YYYY-MM-DD', 'HH:MM'), in the record's zone. */
export function noticeBoxes(at: number, zone: string = ZONE): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` }
}

export const floorMinute = (at: number): number => Math.floor(at / MINUTE) * MINUTE

/** Whole minutes between two moments as the notice screen counts them (src/lib/notice-compare.ts). */
export function minutesBetween(from: number, to: number): number {
  return Math.round((floorMinute(to) - floorMinute(from)) / MINUTE)
}

/** "10 minutes", "1 hour", "1 hour 5 minutes", as notice-compare's formatNoticeDuration writes them. */
export function noticeDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return t('notice.duration.minutes', { count: rest })
  if (rest === 0) return t('notice.duration.hours', { count: hours })
  return t('notice.duration.hoursMinutes', {
    hours: t('notice.duration.hours', { count: hours }),
    minutes: t('notice.duration.minutes', { count: rest }),
  })
}

// ─── Photos "taken now" ────────────────────────────────────────────────────

/**
 * Tap a camera button and answer its file chooser with a photo taken now.
 * A fixture's path would carry the file's own date, and the app counts a
 * file more than 2 minutes old as a library photo (src/lib/session-photos.ts
 * LIBRARY_AGE_MS), so the bytes go in as a new file, which is dated now.
 */
export async function takePhoto(button: Locator, file: string, name: string = `camera-${path.basename(file)}`): Promise<void> {
  const page = button.page()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  await chooser.setFiles({ name, mimeType: 'image/jpeg', buffer: readFileSync(file) })
}

// ─── Making records ────────────────────────────────────────────────────────

export type Angle = 'front' | 'rear' | 'left' | 'right' | 'detail'

const ANGLE_PHOTOS: Record<Angle, string> = {
  front: photos.conditionFront,
  rear: photos.conditionRear,
  left: photos.conditionLeft,
  right: photos.conditionRight,
  detail: photos.conditionDetail,
}

const ANGLE_KEYS: Record<Angle, string> = {
  front: 'photoGrid.front',
  rear: 'photoGrid.rear',
  left: 'photoGrid.left',
  right: 'photoGrid.right',
  detail: 'photoGrid.detail',
}

export interface LoggerOptions {
  /** "Who's driving? (optional)". */
  driver?: string
  /** The car photo, taken with the camera button. */
  carPhoto?: string
  /** "Record the car's condition (optional)": these angles, taken with the camera. */
  condition?: Angle[]
  /** The damage note under the condition grid. */
  note?: string
}

/**
 * On the logger ("Log this parking record" or "Log a park with no sign"):
 * wait for the location, fill in what `options` asks for in the plan's
 * section order (car photo, driver, condition), then Save record. Ends on
 * "Set reminders". Saving signs the record live.
 */
export async function fillLoggerAndSave(app: ParkProofApp, options: LoggerOptions = {}): Promise<void> {
  const { page } = app
  await paceSigning(page)
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  if (options.carPhoto) {
    await takePhoto(app.button('scanner.takePhoto').first(), options.carPhoto)
    await expect(page.getByRole('img', { name: exactly('logger.carAtSpot') })).toBeVisible()
  }
  if (options.driver !== undefined) {
    await app.button('logger.driver.label').first().click()
    await page.getByLabel(exactly('logger.driver.label')).fill(options.driver)
  }
  if (options.condition?.length || options.note) {
    await app.button('logger.condition.toggle').first().click()
    for (const angle of options.condition ?? []) {
      const take = page.getByRole('button', { name: exactly('photoGrid.take', { angle: t(ANGLE_KEYS[angle]) }) })
      await takePhoto(take, ANGLE_PHOTOS[angle], `camera-${angle}.jpg`)
      await expect(page.getByRole('button', { name: exactly('photoGrid.retake', { angle: t(ANGLE_KEYS[angle]) }) })).toBeVisible()
    }
    await expect(page.getByText(exactly('photoGrid.saved'))).toHaveCount(options.condition?.length ?? 0, { timeout: 15_000 })
    if (options.note) await page.getByLabel(exactly('logger.condition.noteLabel')).fill(options.note)
  }
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
}

/** The answer screen's Save & remind me (or Log it anyway), then the logger. */
export async function saveFromAnswer(app: ParkProofApp, options: LoggerOptions = {}): Promise<void> {
  const save = app.page.getByRole('button', {
    name: new RegExp(`^\\s*(?:${escapeRegExp(t('result.logCta'))}|${escapeRegExp(t('result.cantParkOverrideCta'))})\\s*$`),
  })
  await save.first().click()
  await expect(app.heading('logger.header')).toBeVisible()
  await fillLoggerAndSave(app, options)
}

// ─── Signing, at ParkProof's pace ──────────────────────────────────────────
//
// ParkProof signs at most 30 parts a minute from one connection
// (checkRateLimit(event, 'sign', 30) in lambda/index.js), and every test on
// this machine shares one. A part refused with 429 stays "Not signed yet"
// until the app's next sweep, at most once a minute per record. So these
// tests hold their own signing requests to 12 a minute per worker (24 for
// two workers), and wait for a part patiently, nudging the sweep the way
// coming back online does.

const SIGN_WINDOW_MS = 60_000
const SIGNS_PER_WORKER = 12
const recentSigns: number[] = []
const paced = new WeakSet<Page>()
const refusals = new WeakMap<Page, number>()

async function signingSlot(): Promise<void> {
  for (;;) {
    const now = Date.now()
    while (recentSigns.length > 0 && now - recentSigns[0] >= SIGN_WINDOW_MS) recentSigns.shift()
    if (recentSigns.length < SIGNS_PER_WORKER) {
      recentSigns.push(now)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, recentSigns[0] + SIGN_WINDOW_MS - now + 50))
  }
}

/**
 * Hold this page's signing requests to this worker's share of ParkProof's
 * limit, and count the ones it refuses anyway (other tests sign from this
 * machine too). The requests still go to the live server, unchanged.
 */
export async function paceSigning(page: Page): Promise<void> {
  if (paced.has(page)) return
  paced.add(page)
  page.on('response', (response) => {
    if (response.status() === 429 && new URL(response.url()).pathname.endsWith('/sign-session')) {
      refusals.set(page, (refusals.get(page) ?? 0) + 1)
    }
  })
  await page.route(
    (url) => url.pathname.endsWith('/sign-session'),
    async (route) => {
      if (route.request().method() === 'POST') await signingSlot()
      await route.fallback()
    },
  )
}

/**
 * The parts a record has signed so far: wait until "SIGNED PARTS OF THIS
 * RECORD" says `count`. A part ParkProof refused for the rate limit is
 * signed on the app's next sweep: the shared app.waitForSignedParts nudges
 * the sweep and waits up to 3 minutes. This also notes this page's
 * refusals in the report.
 */
export async function waitForParts(app: ParkProofApp, count: number): Promise<void> {
  const { page } = app
  await app.waitForSignedParts(count)
  const refused = refusals.get(page) ?? 0
  if (refused > 0) {
    test.info().annotations.push({
      type: 'note',
      description: `ParkProof's signing rate limit refused ${refused} signing request(s) (429) in this test; the app signed them on its next sweep.`,
    })
    refusals.set(page, 0)
  }
}

/** "Hand the car over" on the open record (plan I10, I11): the next driver's name, Record the handover, Done. */
export async function handOver(app: ParkProofApp, to: string, from: string = DRIVER): Promise<void> {
  const { page } = app
  await app.tap('handover.action')
  const sheet = page.getByRole('dialog', { name: exactly('handover.action') })
  await expect(sheet).toBeVisible()
  await sheet.getByLabel(exactly('handover.nameLabel')).fill(to)
  await sheet.getByRole('button', { name: exactly('handover.submit') }).click()
  await expect(sheet.getByText(exactly('handover.doneFromTo', { from_driver: from, to_driver: to }))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('common.done') }).click()
  await expect(sheet).toBeHidden()
}

/** "I've left" on the open record, then "Confirm I've left" once the sheet has a location (plan J8). */
export async function leave(app: ParkProofApp): Promise<void> {
  const { page } = app
  await app.page.getByRole('button', { name: exactly('session.endSession') }).click()
  const sheet = page.getByRole('dialog', { name: exactly('active.iveLeft') })
  await expect(sheet).toBeVisible()
  // "Location captured, ±10 m": the departure carries the phone's location.
  await expect(sheet.getByText(containing('departure.located'))).toBeVisible({ timeout: 20_000 })
  await sheet.getByRole('button', { name: exactly('departure.confirm') }).click()
  await expect(sheet).toBeHidden()
}

export interface RecordAOptions {
  /** Hand the car over to NEXT_DRIVER (plan I11). Default true. */
  handover?: boolean
  /** Tap I've left (plan J8). Default true. */
  leave?: boolean
  /**
   * Tap I've left in a later minute than the one the record was logged in,
   * so a notice time can fall strictly inside the park (K4). Waits up to
   * 70 seconds. Default false.
   */
  laterMinute?: boolean
}

/**
 * Record A, the field test's main record: plan photo 1 (2P at all times)
 * read from the library (replayed), saved with the driver's name and a car
 * photo, the car handed over, then I've left. Starts on Home, ends on the
 * record screen with every part signed. Returns the record as stored.
 */
export async function makeRecordA(app: ParkProofApp, options: RecordAOptions = {}): Promise<StoredRecord> {
  const { handover = true, leave: tapLeave = true, laterMinute = false } = options
  expect(await app.scanSign(photos.sign2p, { recording: REC.sign })).toBe('result')
  expect((await app.answer()).canPark, 'plan photo 1 (2P at all times) should read as "You can park here"').toBe(true)
  await saveFromAnswer(app, { driver: DRIVER, carPhoto: photos.car })
  await app.doneWithReminders()
  await app.openActiveRecord()
  // Arrival and Details at parking, then a Handover and a Departure part.
  await waitForParts(app, 2)
  if (handover) {
    await handOver(app, NEXT_DRIVER)
    await waitForParts(app, 3)
  }
  if (tapLeave) {
    if (laterMinute) {
      // Ten seconds into the next minute: the phone's clock and ParkProof's
      // can be a few seconds apart, and the departure must be both tapped
      // and signed after the minute the record was logged in.
      const arrived = ms((await onlyRecord(app.page)).arrived_at)
      const wait = floorMinute(arrived) + MINUTE + CLOCK_MARGIN - Date.now()
      if (wait > 0) await app.page.waitForTimeout(wait)
    }
    await leave(app)
    await waitForParts(app, handover ? 4 : 3)
  }
  return onlyRecord(app.page)
}

/**
 * Record M (plan IP2), on the desktop: no sign ("No sign here? Just log my
 * park", "Skip: just save GPS + time"), condition photos Front and Rear with
 * the damage note, no car photo. Starts on Home, ends on Home.
 */
export async function makeRecordM(app: ParkProofApp): Promise<void> {
  await app.openScanner()
  await app.tap('scanner.noSignHere')
  await app.tap('scanner.noSignSkip')
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await fillLoggerAndSave(app, { condition: ['front', 'rear'], note: DAMAGE_NOTE })
  await app.doneWithReminders()
}

/**
 * Plan photo 4 (Permit Zone Area 25) read with a resident Area 25 permit
 * saved: the E and F writer's recording (specs/field-ef.android.spec.ts),
 * reused so this fixture's answer is recorded once. Its request summary
 * holds the permit, so the permit saved here must be the same one.
 */
export const SHARED_PERMIT_RECORDING = 'ef-permit-area-25-resident'
export const PERMIT_AREA = 'Area 25'

/** Settings, Add a permit: a resident permit issued in Victoria for `area` (plan E7). Ends on Home. */
export async function addResidentPermit(app: ParkProofApp, area: string = PERMIT_AREA): Promise<void> {
  const { page } = app
  await app.openSettings()
  await app.tap('prefs.addPermit')
  await page.getByRole('radio', { name: exactly('prefs.permitType.resident') }).check()
  await page.getByLabel(exactly('prefs.issuingStateLabel')).selectOption({ label: t('prefs.state.VIC') })
  await page.getByLabel(startsWith('prefs.areaLabel')).fill(area)
  await app.tap('prefs.savePermit')
  // "Victoria · Area or zone: Area 25".
  await expect(page.getByRole('listitem').getByText(containing('prefs.permitArea', { area }))).toBeVisible()
  await app.back()
  await app.waitForHome()
}

/**
 * On the open record, "Add a photo of your ticket or permit" (the record
 * screen's own proof step): `from: 'library'` takes the payment
 * confirmation link, `from: 'camera'` takes a photo now and marks it as
 * `type` ("Permit displayed" for D10). Then Add to record.
 */
export async function addProofPhoto(
  app: ParkProofApp,
  options: { from: 'library' | 'camera'; photo: string; type?: 'meterTicket' | 'paymentConfirmation' | 'permitDisplayed' | 'other' },
): Promise<void> {
  const { page } = app
  await app.tap('evidence.addMeterTicketOrPermit')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText(exactly('evidence.addIntro'))).toBeVisible()
  if (options.from === 'library') {
    await app.choosePhotoWith(sheet.getByRole('button', { name: startsWith('proof.fromLibrary') }), options.photo)
  } else {
    await takePhoto(sheet.getByRole('button', { name: startsWith('scanner.takePhoto') }), options.photo, 'camera-proof.jpg')
  }
  await expect(sheet.getByText(exactly('photoGrid.saved'))).toBeVisible({ timeout: 15_000 })
  const type = options.type ?? (options.from === 'library' ? 'paymentConfirmation' : undefined)
  if (type) {
    const radio = sheet.getByRole('radio', { name: exactly(`complianceType.${type}`) })
    if (!(await radio.isChecked())) await radio.check()
    await expect(radio).toBeChecked()
  }
  await sheet.getByRole('button', { name: exactly('evidence.addToRecord') }).click()
  await expect(sheet).toBeHidden({ timeout: 15_000 })
}

// ─── The notice screen ─────────────────────────────────────────────────────

/** "DATE ON THE NOTICE". */
export function noticeDateBox(page: Page): Locator {
  return page.getByLabel(exactly('notice.fields.date'))
}

/** "TIME ON THE NOTICE". */
export function noticeTimeBox(page: Page): Locator {
  return page.getByLabel(exactly('notice.fields.time'))
}

/** Type a moment into the notice's date and time boxes, in the record's zone. */
export async function setNoticeTime(page: Page, at: number): Promise<{ date: string; time: string }> {
  const boxes = noticeBoxes(at)
  await noticeDateBox(page).fill(boxes.date)
  await noticeTimeBox(page).fill(boxes.time)
  await expect(noticeDateBox(page)).toHaveValue(boxes.date)
  await expect(noticeTimeBox(page)).toHaveValue(boxes.time)
  return boxes
}

/** "COMPARED WITH THE NOTICE": the heading of the open card's comparison. */
export function comparisonHeading(page: Page): Locator {
  return page.getByRole('heading', { name: exactly('notice.compare.heading') })
}

/** One comparison line, the whole line. */
export function comparisonLine(page: Page, key: string, vars?: Vars): Locator {
  return page.getByRole('listitem').filter({ hasText: exactly(key, vars) }).filter({ hasNot: page.getByRole('listitem') })
}

// ─── The appeal draft ──────────────────────────────────────────────────────

/** The draft's parts as the review screen shows them (AppealDraft in src/types.ts). */
export interface AppealDraftText {
  ticket_summary: string
  appeal_subject: string
  appeal_letter: string
  notes: string
  evidence_strength?: string
}

const SENTENCE_SPLIT = /(?<=[.!?])\s+|\n+/

/**
 * Sentences that say a signature proves when the car arrived or left, or
 * where it was (the appeal prompt forbids them, plan K6). Strict: a "prove"
 * word with a signature word and a time-or-place word in one sentence.
 */
export function proofClaims(text: string): string[] {
  return text
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter(
      (s) =>
        /\bprov(?:e|es|en|ed|ing)\b/i.test(s) &&
        /\b(?:signature|signed|signing|cryptograph\w*|tamper[- ]evident)\b/i.test(s) &&
        /\b(?:arriv\w*|left|leav\w*|depart\w*|where|locat\w*|position\w*|parked at|time)\b/i.test(s),
    )
}

/**
 * Softer wording a person should read (plan K6, "note any sentence that
 * does"): a signature word with confirm, show, establish, demonstrate,
 * suggest, indicate or support, and a time-or-place word. Reported, not
 * failed.
 */
export function softClaims(text: string): string[] {
  return text
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter(
      (s) =>
        /\b(?:confirm\w*|show\w*|establish\w*|demonstrat\w*|evidenc\w*|suggest\w*|indicat\w*|support\w*)\b/i.test(s) &&
        /\b(?:signature|signed|cryptograph\w*|tamper[- ]evident)\b/i.test(s) &&
        /\b(?:arriv\w*|left|leav\w*|depart\w*|where|locat\w*|present)\b/i.test(s),
    )
}

// ─── Languages ─────────────────────────────────────────────────────────────

/** The languages the K tests switch to, by the name the language list shows. */
export const LANGUAGE_NAMES = {
  en: 'English',
  'zh-CN': '简体中文',
  vi: 'Tiếng Việt',
  ko: '한국어',
  hi: 'हिन्दी',
  pa: 'ਪੰਜਾਬੀ',
} as const
export type Lang = keyof typeof LANGUAGE_NAMES

/** The Noto font each language's PDF must embed (src/lib/pdf-fonts.ts), or null for the built-in fonts. */
export const PDF_FONT: Record<Lang, RegExp | null> = {
  en: null,
  'zh-CN': /^NotoSansSC/i,
  ko: /^NotoSansKR/i,
  vi: /^NotoSans(?!SC|KR|Devanagari|Gurmukhi)/i,
  hi: /^NotoSansDevanagari/i,
  pa: /^NotoSansGurmukhi/i,
}

type Tree = { [key: string]: string | Tree }
const localeCache = new Map<string, Tree>()

function locale(code: Lang): Tree {
  let tree = localeCache.get(code)
  if (!tree) {
    tree = JSON.parse(readFileSync(path.join(REPO_ROOT, 'src', 'locales', `${code}.json`), 'utf8')) as Tree
    localeCache.set(code, tree)
  }
  return tree
}

function lookupIn(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

/** A key's text in another language, the way labels.ts's t() gives English. */
export function lt(code: Lang, key: string, vars: Vars = {}): string {
  const tree = locale(code)
  let raw = lookupIn(tree, key)
  if (raw === undefined && typeof vars.count === 'number') {
    raw = lookupIn(tree, `${key}_${vars.count === 1 ? 'one' : 'other'}`) ?? lookupIn(tree, `${key}_other`)
  }
  if (raw === undefined) throw new Error(`${code}.json has no key "${key}"`)
  return raw
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match))
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9]*\s*\/?>/g, '')
}

/** Literal text as a pattern: the whole text, whitespace loose. */
export function whole(text: string): RegExp {
  return new RegExp(`^\\s*${escapeRegExp(text.trim()).replace(/\s+/g, '\\s+')}\\s*$`)
}

/** Literal text at the start of a name (a Home row's name is its title, then its right-hand label). */
export function leading(text: string): RegExp {
  return new RegExp(`^\\s*${escapeRegExp(text.trim()).replace(/\s+/g, '\\s+')}(?:\\s|$)`)
}

/** Home in `code`, waited for: its Settings row. */
export async function waitForHomeIn(page: Page, code: Lang): Promise<void> {
  await expect(page.getByRole('button', { name: leading(lt(code, 'home.settings')) })).toBeVisible({ timeout: 15_000 })
}

/**
 * The language pill on Home. Its name is the language it shows, in that
 * language's own words, then a hidden "Language" in the app's language
 * (audit A11Y-07): "English Language", "हिन्दी भाषा".
 */
export function languagePill(page: Page, current: Lang): Locator {
  return page.getByRole('button', { name: whole(`${LANGUAGE_NAMES[current]} ${lt(current, 'language.title')}`) })
}

/** Tap the language pill on Home and pick `to` from its list (a plain list of buttons, named "Language"). */
export async function switchLanguage(page: Page, from: Lang, to: Lang): Promise<void> {
  await languagePill(page, from).click()
  const list = page.getByRole('list', { name: whole(lt(from, 'language.title')) })
  await expect(list).toBeVisible()
  await list.getByRole('button', { name: whole(LANGUAGE_NAMES[to]) }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', to)
  await waitForHomeIn(page, to)
}

function flatten(tree: Tree, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string') out.set(prefix + key, value)
    else flatten(value, `${prefix}${key}.`, out)
  }
  return out
}

const fragmentCache = new Map<Lang, string[]>()

/**
 * The English UI text that must not show in `code`: every run of three or
 * more words from en.json (split at {{vars}} and tags) whose key `code`
 * translates differently, leaving out any run the language's own file uses
 * (a product or command name kept in English).
 */
export function untranslatedFragments(code: Lang): string[] {
  const cached = fragmentCache.get(code)
  if (cached) return cached
  const en = flatten(locale('en'))
  const other = flatten(locale(code))
  const ownText = [...other.values()].join('\n').toLowerCase()
  const out = new Set<string>()
  for (const [key, english] of en) {
    const translated = other.get(key)
    if (translated === undefined || translated === english) continue
    for (const raw of english.split(/\{\{\s*\w+\s*\}\}|<\/?[a-zA-Z][a-zA-Z0-9]*\s*\/?>/)) {
      const fragment = raw.replace(/\s+/g, ' ').trim()
      if ((fragment.match(/[A-Za-z]{2,}/g) ?? []).length < 3) continue
      if (ownText.includes(fragment.toLowerCase())) continue
      out.add(fragment)
    }
  }
  const list = [...out].sort((a, b) => b.length - a.length)
  fragmentCache.set(code, list)
  return list
}

/** Every string inside a JSON value (an AI answer, an address lookup), for leaving dynamic text out of a check. */
export function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) stringsIn(v, out)
  return out
}

/** The address lookups the suite has saved (e2e/recordings/nominatim), as strings, for leaving the address out of a check. */
export function addressStrings(): string[] {
  const dir = path.join(RECORDINGS_DIR, 'nominatim')
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    try {
      const saved = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { body: string }
      const body = JSON.parse(saved.body) as unknown
      for (const s of stringsIn(body)) {
        out.push(s)
        for (const piece of s.split(/,\s*/)) out.push(piece)
      }
    } catch {
      // Not a lookup this check needs.
    }
  }
  return out
}

/**
 * The screen's visible text, with `dynamic` text (AI answers, the address,
 * names) taken out. Only dynamic text of two or more words, or with an
 * em-dash, is taken out: a single word ("high", "readable") could be part
 * of English UI text the check is looking for.
 */
export async function screenText(page: Page, dynamic: readonly string[]): Promise<string> {
  let text = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  const strip = [
    ...new Set(
      dynamic
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter((s) => s.includes('\u2014') || (s.match(/\S+/g) ?? []).length >= 2),
    ),
  ].sort((a, b) => b.length - a.length)
  for (const s of strip) text = text.split(s).join(' ¦ ')
  return text
}

/** English UI text and em-dashes on the screen in `code` (dynamic text left out). */
export async function leftovers(page: Page, code: Lang, dynamic: readonly string[]): Promise<{ english: string[]; emDashes: string[] }> {
  const text = await screenText(page, dynamic)
  const lower = text.toLowerCase()
  const english = code === 'en' ? [] : untranslatedFragments(code).filter((f) => lower.includes(f.toLowerCase()))
  return { english, emDashes: emDashesIn(text) }
}

/** Each em-dash in `text`, with the words around it. */
export function emDashesIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\u2014/g)) {
    out.push(text.slice(Math.max(0, m.index - 40), m.index + 41).replace(/\s+/g, ' '))
  }
  return out
}

// ─── PDF text, in Node ─────────────────────────────────────────────────────

export interface PdfRun {
  /** 1-based page number. */
  page: number
  /** The font's BaseFont name (Helvetica, Courier, NotoSansSC-Regular...). */
  font: string
  /**
   * One text-showing operator's text. A wrapped paragraph is one run per
   * line. A word whose glyphs don't read back as its letters (Hindi and
   * Punjabi) says what it is (ActualText), and is one run with that text.
   */
  text: string
  /** Drawn with a built-in (WinAnsi) font. */
  builtIn: boolean
}

export interface PdfFont {
  resource: string
  baseFont: string
  subtype: string
  /**
   * A character the font didn't have: jsPDF maps it to glyph 0 (a blank
   * box, and it cuts the rest of that text) and records it in the font's
   * ToUnicode map under 0000. Null when every character had a glyph.
   */
  missingGlyph: string | null
}

export interface PdfDoc {
  pageCount: number
  runs: PdfRun[]
  fonts: PdfFont[]
  /** Every run, in order, joined with spaces, whitespace collapsed: for sentences a PDF wraps. */
  flat: string
  /**
   * Runs drawn in a built-in font with characters it can't draw (non-Latin
   * text in Helvetica draws as boxes), and letters ParkProof drew as its own
   * empty box because no font has them (src/lib/pdf-text.ts).
   */
  garbled: PdfRun[]
}

interface PdfObject {
  dict: string
  stream: Buffer | null
}

/** WinAnsiEncoding's 0x80 to 0x9F, the codes that differ from Latin-1. */
const WIN_ANSI: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6,
  0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c,
  0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a,
  0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
}

function pdfObjects(bytes: Buffer): Map<number, PdfObject> {
  const src = bytes.toString('latin1')
  const objects = new Map<number, PdfObject>()
  const re = /(\d+)\s+(\d+)\s+obj\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const num = Number(m[1])
    const start = m.index + m[0].length
    const endobj = src.indexOf('endobj', start)
    if (endobj < 0) break
    const streamAt = src.indexOf('stream', start)
    if (streamAt >= 0 && streamAt < endobj) {
      const dict = src.slice(start, streamAt)
      let dataStart = streamAt + 'stream'.length
      if (src[dataStart] === '\r') dataStart++
      if (src[dataStart] === '\n') dataStart++
      const length = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict)
      const dataEnd = length ? dataStart + Number(length[1]) : src.indexOf('endstream', dataStart)
      let data: Buffer = bytes.subarray(dataStart, dataEnd)
      if (/\/Filter\s*\[?\s*\/FlateDecode/.test(dict)) {
        try {
          data = inflateSync(data)
        } catch {
          // A stream these checks don't read (an image).
        }
      }
      objects.set(num, { dict, stream: data })
      const after = src.indexOf('endobj', src.indexOf('endstream', dataEnd))
      re.lastIndex = after < 0 ? src.length : after + 6
    } else {
      objects.set(num, { dict: src.slice(start, endobj), stream: null })
      re.lastIndex = endobj + 6
    }
  }
  return objects
}

const refIn = (dict: string, name: string): number | null => {
  const m = new RegExp(`/${name}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict)
  return m ? Number(m[1]) : null
}

function pageList(objects: Map<number, PdfObject>, node: number, out: number[] = []): number[] {
  const obj = objects.get(node)
  if (!obj) return out
  if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(obj.dict)
    for (const k of kids ? kids[1].matchAll(/(\d+)\s+\d+\s+R/g) : []) pageList(objects, Number(k[1]), out)
  } else if (/\/Type\s*\/Page\b/.test(obj.dict)) {
    out.push(node)
  }
  return out
}

/** UTF-16 text written as hex, four digits a unit. */
function hexText(hex: string): string {
  let s = ''
  for (let i = 0; i + 4 <= hex.length; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16))
  return s
}

function toUnicodeMap(cmap: string): Map<number, string> {
  const map = new Map<number, string>()
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const e of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(e[1], 16), hexText(e[2]))
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const e of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const from = parseInt(e[1], 16)
      const to = parseInt(e[2], 16)
      const base = parseInt(e[3], 16)
      for (let c = from; c <= to; c++) map.set(c, String.fromCharCode(base + c - from))
    }
  }
  return map
}

interface FontInfo {
  baseFont: string
  subtype: string
  cid: Map<number, string> | null
}

type Token =
  | { kind: 'string'; bytes: string }
  | { kind: 'name'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'op'; value: string }
  | { kind: 'actual'; text: string }
  | { kind: 'open' }
  | { kind: 'close' }

const DELIMITER = /[\s/[\]<>()%{}]/

/** What ParkProof draws for a letter no font has: a white square, marked with the letter it stands for. */
const EMPTY_BOX = '\u25a1'

function* tokens(s: string): Generator<Token> {
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      i++
    } else if (c === '%') {
      while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++
    } else if (c === '(') {
      let depth = 1
      let j = i + 1
      let out = ''
      while (j < s.length) {
        const ch = s[j]
        if (ch === '\\') {
          const n = s[j + 1]
          const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }
          if (n in simple) {
            out += simple[n]
            j += 2
          } else if (/[0-7]/.test(n)) {
            let oct = ''
            j++
            while (oct.length < 3 && /[0-7]/.test(s[j])) oct += s[j++]
            out += String.fromCharCode(parseInt(oct, 8) & 0xff)
          } else if (n === '\r' || n === '\n') {
            j += 2
            if (n === '\r' && s[j] === '\n') j++
          } else {
            out += n
            j += 2
          }
          continue
        }
        if (ch === '(') depth++
        if (ch === ')' && --depth === 0) {
          j++
          break
        }
        out += ch
        j++
      }
      yield { kind: 'string', bytes: out }
      i = j
    } else if (c === '<' && s[i + 1] === '<') {
      // An inline dictionary (marked content). Only its ActualText is read.
      const end = s.indexOf('>>', i)
      const actual = /\/ActualText\s*<(?:FEFF)?([0-9a-fA-F]*)>/i.exec(s.slice(i, end < 0 ? s.length : end + 1))
      if (actual) yield { kind: 'actual', text: hexText(actual[1]) }
      i = end < 0 ? s.length : end + 2
    } else if (c === '<') {
      const end = s.indexOf('>', i)
      const hex = s.slice(i + 1, end < 0 ? s.length : end).replace(/\s+/g, '')
      let out = ''
      for (let k = 0; k < hex.length; k += 2) out += String.fromCharCode(parseInt(hex.slice(k, k + 2).padEnd(2, '0'), 16))
      yield { kind: 'string', bytes: out }
      i = end < 0 ? s.length : end + 1
    } else if (c === '[') {
      yield { kind: 'open' }
      i++
    } else if (c === ']') {
      yield { kind: 'close' }
      i++
    } else if (c === '/') {
      let j = i + 1
      while (j < s.length && !DELIMITER.test(s[j])) j++
      yield { kind: 'name', value: s.slice(i + 1, j) }
      i = j
    } else {
      let j = i
      while (j < s.length && !DELIMITER.test(s[j])) j++
      if (j === i) j++
      const word = s.slice(i, j)
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) yield { kind: 'number', value: Number(word) }
      else yield { kind: 'op', value: word }
      i = j
    }
  }
}

function decodeShown(bytes: string, font: FontInfo | undefined): { text: string; garbled: boolean } {
  if (font?.cid) {
    let text = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1)
      text += font.cid.get(code) ?? '\ufffd'
    }
    return { text, garbled: text.includes('\ufffd') }
  }
  let text = ''
  let garbled = false
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes.charCodeAt(i)
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) garbled = true
    text += String.fromCharCode(WIN_ANSI[b] ?? b)
  }
  return { text, garbled }
}

/**
 * The text of a PDF jsPDF made, in drawing order, one run per text-showing
 * operator, with each font's missing glyphs. Not a general PDF reader: it
 * reads what jsPDF writes (uncompressed or Flate content streams, built-in
 * WinAnsi fonts, Identity-H fonts with a ToUnicode map), and the ActualText
 * ParkProof adds to it, as PDF viewers do for search and copy.
 */
export function readPdf(bytes: Buffer): PdfDoc {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Not a PDF: it doesn\'t start with %PDF-')
  const objects = pdfObjects(bytes)
  const catalog = [...objects.values()].find((o) => /\/Type\s*\/Catalog\b/.test(o.dict))
  const root = catalog ? refIn(catalog.dict, 'Pages') : null
  if (root === null) throw new Error('The PDF has no page tree')
  const pages = pageList(objects, root)

  const fonts = new Map<number, FontInfo>()
  const fontInfo = (num: number): FontInfo => {
    let info = fonts.get(num)
    if (info) return info
    const dict = objects.get(num)?.dict ?? ''
    const subtype = /\/Subtype\s*\/(\w+)/.exec(dict)?.[1] ?? ''
    const baseFont = /\/BaseFont\s*\/([^\s/<>[\]]+)/.exec(dict)?.[1] ?? ''
    const toUnicode = refIn(dict, 'ToUnicode')
    const cmap = subtype === 'Type0' && toUnicode !== null ? objects.get(toUnicode)?.stream?.toString('latin1') ?? '' : null
    info = { baseFont, subtype, cid: cmap === null ? null : toUnicodeMap(cmap) }
    fonts.set(num, info)
    return info
  }

  const runs: PdfRun[] = []
  const garbled: PdfRun[] = []
  const usedFonts = new Map<string, PdfFont>()
  pages.forEach((pageNum, index) => {
    const page = objects.get(pageNum)?.dict ?? ''
    const resourcesRef = refIn(page, 'Resources')
    const resources = resourcesRef !== null ? objects.get(resourcesRef)?.dict ?? '' : page
    const fontDict = /\/Font\s*<<([\s\S]*?)>>/.exec(resources)?.[1] ?? ''
    const byResource = new Map<string, number>()
    for (const f of fontDict.matchAll(/\/([^\s/<>[\]]+)\s+(\d+)\s+\d+\s+R/g)) byResource.set(f[1], Number(f[2]))
    const contents: number[] = []
    const one = refIn(page, 'Contents')
    if (one !== null) contents.push(one)
    else {
      const many = /\/Contents\s*\[([^\]]*)\]/.exec(page)
      for (const c of many ? many[1].matchAll(/(\d+)\s+\d+\s+R/g) : []) contents.push(Number(c[1]))
    }
    let current: FontInfo | undefined
    let currentName = ''
    for (const c of contents) {
      const stream = objects.get(c)?.stream
      if (!stream) continue
      const operands: Token[] = []
      const arrays: Token[][] = []
      // The marked content being drawn. One with an ActualText is one run, however many operators draw it.
      const marks: Array<{ text: string; run: PdfRun | null } | null> = []
      const show = (shown: string) => {
        const { text, garbled: bad } = decodeShown(shown, current)
        const mark = marks.at(-1)
        if (mark?.run) return
        const run: PdfRun = { page: index + 1, font: current?.baseFont ?? currentName, text: mark?.text ?? text, builtIn: !current?.cid }
        runs.push(run)
        if (mark) mark.run = run
        if (mark ? text === EMPTY_BOX : bad) garbled.push(run)
      }
      for (const token of tokens(stream.toString('latin1'))) {
        if (token.kind === 'open') {
          arrays.push([])
        } else if (token.kind === 'close') {
          const items = arrays.pop() ?? []
          const joined = items.filter((x): x is { kind: 'string'; bytes: string } => x.kind === 'string').map((x) => x.bytes).join('')
          ;(arrays.at(-1) ?? operands).push({ kind: 'string', bytes: joined })
        } else if (arrays.length > 0) {
          arrays[arrays.length - 1].push(token)
        } else if (token.kind !== 'op') {
          operands.push(token)
        } else {
          const op = token.value
          if (op === 'Tf') {
            const name = operands.find((o): o is { kind: 'name'; value: string } => o.kind === 'name')
            if (name) {
              currentName = name.value
              const num = byResource.get(name.value)
              current = num === undefined ? undefined : fontInfo(num)
              if (current && !usedFonts.has(name.value)) {
                usedFonts.set(name.value, {
                  resource: name.value,
                  baseFont: current.baseFont,
                  subtype: current.subtype,
                  missingGlyph: current.cid?.get(0) ?? null,
                })
              }
            }
          } else if (op === 'Tj' || op === "'" || op === '"' || op === 'TJ') {
            const shown = [...operands].reverse().find((o): o is { kind: 'string'; bytes: string } => o.kind === 'string')
            if (shown) show(shown.bytes)
          } else if (op === 'BDC' || op === 'BMC') {
            const actual = operands.find((o): o is { kind: 'actual'; text: string } => o.kind === 'actual')
            marks.push(actual ? { text: actual.text, run: null } : null)
          } else if (op === 'EMC') {
            marks.pop()
          }
          operands.length = 0
        }
      }
    }
  })
  return {
    pageCount: pages.length,
    runs,
    fonts: [...usedFonts.values()],
    flat: runs.map((r) => r.text).join(' ').replace(/\s+/g, ' ').trim(),
    garbled,
  }
}

/** Collapse whitespace, for finding a wrapped sentence in PdfDoc.flat. */
export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * A base64 block from the signature appendix: the lines after the run that
 * says `header` (as drawn), up to the next line that isn't base64, as a
 * person would copy them. Returns the lines (for a .b64 file) and the
 * joined value.
 */
export function base64Block(doc: PdfDoc, header: string): { lines: string[]; value: string } {
  const at = doc.runs.findIndex((r) => squash(r.text) === squash(header))
  if (at < 0) throw new Error(`The PDF has no line "${header}"`)
  const lines: string[] = []
  for (const run of doc.runs.slice(at + 1)) {
    const line = run.text.trim()
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(line)) break
    lines.push(line)
  }
  if (lines.length === 0) throw new Error(`No base64 lines follow "${header}"`)
  return { lines, value: lines.join('') }
}

/** Where `text` (whitespace loose) starts in the PDF's runs, or -1. */
export function runIndexOf(doc: PdfDoc, text: string): number {
  return doc.runs.findIndex((r) => squash(r.text) === squash(text))
}

// ─── Signatures in Node, openssl and certutil ─────────────────────────────

export const sha256Hex = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')

/** ECDSA P-256 / SHA-256 over `payload`, DER signature, the way openssl dgst -sha256 -verify checks it. */
export function verifiesWith(pem: string, payload: Buffer, signature: Buffer): boolean {
  try {
    return verifySignature('sha256', payload, { key: createPublicKey(pem), dsaEncoding: 'der' }, signature)
  } catch {
    return false
  }
}

/**
 * openssl, when this machine has it: on the PATH, or where Git for Windows
 * keeps it (the plan's D5 tip). Null otherwise, and the Node check stands in.
 */
export function findOpenssl(): string | null {
  const candidates = [
    process.env.OPENSSL ?? '',
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ].filter((c) => c !== '')
  for (const candidate of candidates) {
    const r = spawnSync(candidate, ['version'], { encoding: 'utf8' })
    if (r.status === 0 && /openssl|libressl/i.test(r.stdout)) return candidate
  }
  return null
}

/** `openssl dgst -sha256 -verify <pem> -signature <sig> <payload>` in `cwd`: what it printed, and whether it said Verified OK. */
export function opensslVerify(openssl: string, cwd: string, args: { pem: string; sig: string; payload: string }): { ok: boolean; output: string } {
  const r = spawnSync(openssl, ['dgst', '-sha256', '-verify', args.pem, '-signature', args.sig, args.payload], {
    cwd,
    encoding: 'utf8',
  })
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
  return { ok: r.status === 0 && /Verified OK/.test(output), output }
}

/** certutil is Windows' own; elsewhere the Node decode stands in. */
export const hasCertutil = process.platform === 'win32'

/** `certutil -f -decode <in> <out>` in `cwd`, as the PDF prints it. */
export function certutilDecode(cwd: string, input: string, output: string): void {
  const r = spawnSync('certutil', ['-f', '-decode', input, output], { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`certutil -f -decode ${input} ${output} failed: ${r.stdout}${r.stderr}`)
}

/** `certutil -hashfile <file> SHA256` in `cwd`: the hex it printed. */
export function certutilSha256(cwd: string, file: string): string {
  const r = spawnSync('certutil', ['-hashfile', file, 'SHA256'], { cwd, encoding: 'utf8' })
  const hex = (r.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, '').toLowerCase())
    .find((line) => /^[0-9a-f]{64}$/.test(line))
  if (r.status !== 0 || !hex) throw new Error(`certutil -hashfile ${file} SHA256 failed: ${r.stdout}${r.stderr}`)
  return hex
}

// ─── Following the /verify/ page's commands ──────────────────────────────

/** A `$e.links[0].signature_base64` style path, resolved in the evidence file. */
export function resolvePath(value: unknown, expression: string): unknown {
  let node: unknown = value
  for (const part of expression.match(/[A-Za-z_]\w*|\[\d+\]/g) ?? []) {
    if (node === null || node === undefined) return undefined
    node = part.startsWith('[') ? (node as unknown[])[Number(part.slice(1, -1))] : (node as Record<string, unknown>)[part]
  }
  return node
}

/** Every `$e.<path>` a PowerShell block reads from the evidence file. */
export function powershellPaths(block: string): string[] {
  return [...new Set([...block.matchAll(/\$e\.((?:[A-Za-z_]\w*|\[\d+\])(?:\.[A-Za-z_]\w*|\[\d+\])*)/g)].map((m) => m[1]))]
}

/** Every `.path` a jq command reads from the evidence file. */
export function jqPaths(block: string): string[] {
  return [...new Set([...block.matchAll(/jq\s+(?:-r\s+)?'(\.[^']+)'/g)].map((m) => m[1].slice(1)))]
}

/**
 * Follow a PowerShell block's decoding lines in Node: `$e.<path> |
 * Set-Content <file>` writes that value of the evidence file to <file> in
 * `dir`, and `certutil -f -decode <from> <to>` decodes one file into another.
 * Returns the files decoded. A line with either command in a shape this can't
 * follow fails the test.
 */
export function runPowershellDecodes(block: string, evidence: unknown, dir: string): string[] {
  const decoded: string[] = []
  for (const line of block.split(/\r?\n/).filter((l) => /Set-Content|-decode/.test(l))) {
    const save = /^\$e\.(\S+) \| Set-Content (\S+)$/.exec(line.trim())
    const decode = /^certutil -f -decode (\S+) (\S+)$/.exec(line.trim())
    if (save) {
      const [, expression, file] = save
      const value = resolvePath(evidence, expression)
      if (typeof value !== 'string') throw new Error(`$e.${expression} in the evidence file is ${JSON.stringify(value)}, not base64`)
      writeFileSync(path.join(dir, file), `${value}\r\n`)
    } else if (decode) {
      const [, from, to] = decode
      writeFileSync(path.join(dir, to), Buffer.from(readFileSync(path.join(dir, from), 'utf8'), 'base64'))
      decoded.push(to)
    } else {
      throw new Error(`Can't follow this line from the page: ${line}`)
    }
  }
  return decoded
}

// ─── The website ───────────────────────────────────────────────────────────

/** Claims the website must never make (plan D11), matched without regard to case. */
export const BANNED_WEB_CLAIMS = ['VERIFIED RECORD', 'Council-ready', 'softens a council review', 'strong evidence'] as const

/**
 * Every "verif..." word in `text` that isn't openssl's own ("Verified OK",
 * "Verification failure", the -verify flag), with the words around it.
 */
export function verifWords(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/-?verif\w*/gi)) {
    const word = m[0]
    const after = text.slice(m.index + word.length, m.index + word.length + 8)
    const allowed =
      word.toLowerCase() === '-verify' ||
      (word === 'Verified' && /^\s*OK\b/.test(after)) ||
      (word === 'Verification' && /^\s*failure\b/.test(after))
    if (!allowed) out.push(text.slice(Math.max(0, m.index - 40), m.index + word.length + 40).replace(/\s+/g, ' '))
  }
  return out
}

/** Visible text of the page, as Ctrl+F searches it. */
export async function visibleText(page: Page): Promise<string> {
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ')
}

/** A PNG's width and height, from its IHDR chunk. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (!bytes.subarray(0, 8).equals(signature) || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') {
    throw new Error('Not a PNG')
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}
