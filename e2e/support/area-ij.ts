// Helpers for the field test's sections I and J (specs/field-ij.android.spec.ts):
// the record those sections share, hand over and end; stand-ins for the
// phone's share menu and clipboard; share links read and changed the way a
// person edits one in a notes app; and the app's way of writing times.
//
// Nothing here calls the AI. Every record is the stacked sign the harness
// already recorded (sign-translate/parking-sign), replayed. Signing stays
// live, so every signature these helpers check is a real KMS signature.
import { createPublicKey, verify as verifySignature } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import type { ParkProofApp } from './app'
import { REPO_ROOT } from './env'
import { containing, escapeRegExp, exactly, startsWith, t } from './labels'
import { photos } from './photos'

/** The recording every record here is read with. It's in e2e/recordings already, so replaying it costs nothing. */
export const SIGN_RECORDING = 'parking-sign'

/** Made-up names for "your name" (Settings) and the next driver (the handover). Never a real person. */
export const DRIVER = 'Robin Tester'
export const NEXT_DRIVER = 'Jordan Tester'

/** The zone of the landmark every device stands at, so of every record and share here. */
export const ZONE = 'Australia/Melbourne'

/** The tab title from the app's own index.html (I3: the tab shows it, not the address). */
export const APP_TITLE = (() => {
  const html = readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8')
  const match = /<title>([^<]+)<\/title>/.exec(html)
  if (!match) throw new Error('index.html has no <title>')
  return match[1].trim()
})()

// ─── Settings and the record ─────────────────────────────────────────────

/** Settings, "Your name on records you share", Save name, back to Home (the plan's E step). */
export async function saveDriverName(app: ParkProofApp, name: string): Promise<void> {
  await app.openSettings()
  await app.page.getByLabel(startsWith('prefs.driverNameLabel')).fill(name)
  await app.tap('prefs.saveName')
  await expect(app.page.getByRole('status').filter({ hasText: exactly('prefs.saved') })).toBeVisible()
  await app.goHome()
}

/**
 * Record A, cut down to what sections I and J need (G1 to G8): read the
 * stacked sign (replayed), take the first side, tick "Yes, I hold a valid
 * permit for this area" when that side's permit zone is in force (it is in
 * the recorded answer; a live read on a weekday night has no gate), save
 * it with a car photo, skip reminders, and open the record once ParkProof
 * has signed its first 2 parts (Arrival, Details at parking).
 */
export async function parkAndSign(app: ParkProofApp): Promise<void> {
  expect(await app.scanSign(photos.parkingSign, { recording: SIGN_RECORDING })).toBe('result')
  expect((await app.answer()).canPark).toBe(true)
  const read = await app.ai.lastResult<{ is_permit_zone?: boolean; clarification?: { options: Array<{ is_permit_zone?: boolean }> } | null }>(
    'sign-translate',
  )
  // scanSign taps the first side; its own flag is merged up once it's picked.
  const permitZone = (read.clarification?.options[0]?.is_permit_zone ?? read.is_permit_zone) === true
  const gate = app.page.getByRole('checkbox', { name: exactly('result.permitZone.ack') })
  if (permitZone) await gate.check()
  else await expect(gate).toHaveCount(0)
  await app.saveRecord({ carPhoto: photos.car })
  await app.doneWithReminders()
  await app.openActiveRecord()
  await waitUntilSigned(app, 2)
}

// ─── Signing ─────────────────────────────────────────────────────────────

/**
 * On a record screen: wait until SIGNED PARTS OF THIS RECORD says `count`
 * parts signed. This is app.waitForSignedParts (support/app.ts): when the
 * server's signing limit (30 parts a minute per IP address, shared by every
 * spec on this machine) holds a part back, it nudges ParkProof's signing
 * sweep the way a phone coming back online does, for up to 3 minutes, and
 * gives the test that much more time.
 *
 * `within` is the plan's "signed within seconds", counted from `since`
 * (Date.now() at the tap that added the part; default now): the parts must
 * show by then unless the server refused a signing call meanwhile, which
 * the report then says.
 */
export async function waitUntilSigned(
  app: ParkProofApp,
  count: number,
  options: { within?: number; since?: number } = {},
): Promise<void> {
  await app.waitForSignedParts(count, options.within, options.since)
}

/**
 * The plan's Record N on the second browser: a park with no sign (Scan,
 * "No sign here? Just log my park", "Skip: just save GPS + time", Save
 * record, Done). No AI call; signed live like any record.
 */
export async function logNoSignPark(app: ParkProofApp): Promise<void> {
  await app.openScanner()
  await app.tap('scanner.noSignHere')
  await app.tap('scanner.noSignSkip')
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
  await app.doneWithReminders()
}

/** A signed part as the record stores it (link 0 in `signature`, the others in `addenda[].bundle`). */
export interface StoredBundle {
  canonical_payload: string
  signature_base64: string
  signed_at: string
  key_alias: string
}

/** A photo the record lists (src/types.ts PhotoRef). */
export interface StoredPhotoRef {
  role: string
  sha256: string
  captured_at: string
  source: 'camera_input' | 'library'
}

/** A part after link 0 (arrival_context, condition, compliance, handover, departure). */
export interface StoredAddendum {
  id: string
  seq: number
  kind: string
  captured_at: string
  data: Record<string, unknown> | null
  bundle?: StoredBundle | null
  rejected?: unknown
}

/** The records this device has saved (localStorage parkproof.sessions.v1), shared copies included. */
export interface StoredRecord {
  id: string
  arrived_at: string
  expires_at?: string | null
  ended_at?: string | null
  driver_name?: string | null
  rules?: string
  location?: { lat: number; lng: number; address?: string | null } | null
  signature?: StoredBundle | null
  /** The chain's secret (hex), kept on the phone and in the owner's own cloud row only. */
  chain_key?: string
  permit_context?: unknown
  addenda?: StoredAddendum[]
  photos?: StoredPhotoRef[]
  shared_from?: {
    original_session_id: string
    received_at: string
    shared_at: string | null
    arrival_bundle?: StoredBundle
    snapshot?: { driver?: string | null } | null
  }
}

export async function storedRecords(page: Page): Promise<StoredRecord[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('parkproof.sessions.v1') ?? '[]') as StoredRecord[])
}

/** The driver's own records on this device (no shared copies). */
export async function ownRecords(page: Page): Promise<StoredRecord[]> {
  return (await storedRecords(page)).filter((r) => !r.shared_from)
}

/** The read-only copies that share links left on this device. */
export async function sharedCopies(page: Page): Promise<StoredRecord[]> {
  return (await storedRecords(page)).filter((r) => !!r.shared_from)
}

/** The only record of the driver's own on this device. */
export async function onlyOwnRecord(page: Page): Promise<StoredRecord> {
  const own = await ownRecords(page)
  expect(own, 'records of the driver\'s own on this device').toHaveLength(1)
  return own[0]
}

/** ParkProof's signing time of a part, from its signed payload (as the app reads it, chain-view.ts signedTimeOf). */
export function signedTimeOf(bundle: StoredBundle): string {
  const payload = JSON.parse(bundle.canonical_payload) as { signed_at?: unknown }
  return typeof payload.signed_at === 'string' ? payload.signed_at : bundle.signed_at
}

/** The record's parts of one kind, in seq order. */
export function partsOf(record: StoredRecord, kind: string): StoredAddendum[] {
  return (record.addenda ?? []).filter((a) => a.kind === kind).sort((a, b) => a.seq - b.seq)
}

/** A short fingerprint as the record screen writes it (src/lib/session-photos.ts shortFingerprint). */
export function shortFingerprint(sha256: string): string {
  return sha256.length <= 8 ? sha256 : `${sha256.slice(0, 4)}…${sha256.slice(-4)}`
}

// ─── Photos ───────────────────────────────────────────────────────────────

/**
 * A photo taken now through a camera button (a condition tile, a return
 * photo): the file chooser gets the fixture's bytes as a fresh file, the
 * way a phone's camera hands one over. A file straight from disk carries
 * its old date, which ParkProof records as a library photo.
 */
export async function takePhoto(page: Page, button: Locator, file: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  await chooser.setFiles({ name: path.basename(file), mimeType: 'image/jpeg', buffer: readFileSync(file) })
}

/** A photo picked from the library (a file from disk, with its own date). */
export async function pickPhoto(page: Page, button: Locator, file: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  await chooser.setFiles(file)
}

/** A tile of the condition grid ("Take a photo: Front"). */
export function angleTile(scope: Page | Locator, angleKey: string): Locator {
  return scope.getByRole('button', { name: exactly('photoGrid.take', { angle: t(angleKey) }) })
}

// ─── The record screen's sheets ───────────────────────────────────────────

export function shareSheet(page: Page): Locator {
  return page.getByRole('dialog', { name: exactly('share.action') })
}

export function handoverSheet(page: Page): Locator {
  return page.getByRole('dialog', { name: exactly('handover.action') })
}

export function departureSheet(page: Page): Locator {
  return page.getByRole('dialog', { name: exactly('active.iveLeft') })
}

/** The record screen's SIGNED PARTS OF THIS RECORD panel. */
export function chainPanel(page: Page): Locator {
  return page
    .locator('section')
    .filter({ has: page.getByRole('button', { name: containing('chain.heading') }) })
    .last()
}

/** One group of the record's condition and proof photos ("Condition on return"...), by its heading. */
export function evidenceGroup(page: Page, groupKey: string): Locator {
  return page.getByRole('heading', { name: exactly(groupKey) }).locator('xpath=..')
}

/** A row of the record screen's details list, by its label (DEPARTURE, HANDOVER...). */
export function detailRow(page: Page, labelKey: string): Locator {
  return page.locator('dt').filter({ hasText: exactly(labelKey) }).locator('xpath=..')
}

/**
 * G10 on the record screen: Add condition photos, one photo (Front), Add to
 * record. Adds a "Condition photos" part.
 */
export async function addConditionPart(app: ParkProofApp, file: string): Promise<void> {
  await app.button('evidence.addCondition').click()
  const sheet = app.page.getByRole('dialog', { name: exactly('evidence.addCondition') })
  await takePhoto(app.page, angleTile(sheet, 'photoGrid.front'), file)
  await expect(sheet.getByText(exactly('photoGrid.saved'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('evidence.addToRecord') }).click()
  await expect(sheet).toBeHidden()
}

/**
 * G11 on the record screen: Add a photo of your ticket or permit, "Paid in
 * an app? Add the payment confirmation from your photos", Add to record.
 * Adds a "Proof of payment or permit" part.
 */
export async function addPaymentProofPart(app: ParkProofApp, file: string): Promise<void> {
  await app.button('evidence.addMeterTicketOrPermit').click()
  const sheet = app.page.getByRole('dialog', { name: exactly('evidence.addMeterTicketOrPermit') })
  await pickPhoto(app.page, sheet.getByRole('button', { name: startsWith('proof.fromLibrary') }), file)
  await expect(sheet.getByText(exactly('photoGrid.saved'))).toBeVisible()
  await expect(sheet.getByRole('radio', { name: exactly('complianceType.paymentConfirmation') })).toBeChecked()
  await sheet.getByRole('button', { name: exactly('evidence.addToRecord') }).click()
  await expect(sheet).toBeHidden()
}

/** I11 without its checks: Hand the car over, the name, Record the handover, Done. Adds a "Handover" part. */
export async function handOver(app: ParkProofApp, toDriver: string): Promise<void> {
  await app.button('handover.action').click()
  const sheet = handoverSheet(app.page)
  await sheet.getByRole('textbox', { name: exactly('handover.nameLabel') }).fill(toDriver)
  await sheet.getByRole('button', { name: exactly('handover.submit') }).click()
  await expect(sheet.getByText(containing('handover.offerShare'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('common.done') }).click()
  await expect(sheet).toBeHidden()
}

// ─── The share menu and the clipboard ────────────────────────────────────

/** How the phone answers Share link. */
export type ShareMode =
  /** The share menu takes the link (the driver taps Copy there). */
  | 'share'
  /** The share menu opens and the driver closes it without picking anything. */
  | 'cancel'
  /** No share menu: the link goes to the clipboard. */
  | 'clipboard'
  /** No share menu and no clipboard: the sheet shows the link to copy by hand. */
  | 'manual'

export interface SharedItem {
  text: string | null
  url: string | null
}

export interface ShareStubState {
  mode: ShareMode
  /** What the share menu was given, in order. */
  shared: SharedItem[]
  /** What was written to the clipboard, in order. */
  copied: string[]
}

/**
 * Put stand-ins for the phone's share menu and clipboard (navigator.share,
 * canShare and clipboard) in the page before the app loads. They keep what
 * they're given, so nothing reaches this computer's real clipboard or share
 * window. Call it before app.open(); setShareMode changes the answer.
 */
export async function installShareStub(page: Page, mode: ShareMode = 'share'): Promise<void> {
  await page.addInitScript((initial: ShareMode) => {
    const state: ShareStubState = { mode: initial, shared: [], copied: [] }
    ;(window as unknown as { __e2eShare: ShareStubState }).__e2eShare = state
    const share = async (data?: ShareData): Promise<void> => {
      if (state.mode === 'cancel') throw new DOMException('Share canceled', 'AbortError')
      state.shared.push({ text: data?.text ?? null, url: data?.url ?? null })
    }
    const canShare = () => true
    const clipboard = {
      writeText: async (text: string): Promise<void> => {
        state.copied.push(String(text))
      },
    }
    const menu = () => state.mode === 'share' || state.mode === 'cancel'
    Object.defineProperty(navigator, 'share', { configurable: true, get: () => (menu() ? share : undefined) })
    Object.defineProperty(navigator, 'canShare', { configurable: true, get: () => (menu() ? canShare : undefined) })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      get: () => (state.mode === 'clipboard' ? clipboard : undefined),
    })
  }, mode)
}

export async function setShareMode(page: Page, mode: ShareMode): Promise<void> {
  await page.evaluate((next: ShareMode) => {
    const state = (window as unknown as { __e2eShare?: ShareStubState }).__e2eShare
    if (!state) throw new Error('installShareStub() was not called before the app opened')
    state.mode = next
  }, mode)
}

export async function shareState(page: Page): Promise<ShareStubState> {
  return page.evaluate(() => {
    const state = (window as unknown as { __e2eShare?: ShareStubState }).__e2eShare
    if (!state) throw new Error('installShareStub() was not called before the app opened')
    return { mode: state.mode, shared: [...state.shared], copied: [...state.copied] }
  })
}

/**
 * Share from what's in front of the driver: `opener` is the record's "Share
 * where the car is", the Home card's Share icon or the handover sheet's
 * offer. Checks the confirm comes first (the plan: before every share),
 * taps Share link and returns what the share menu got. The stand-in must be
 * in 'share' mode.
 */
export async function shareLink(page: Page, opener: Locator): Promise<SharedItem & { url: string }> {
  const before = (await shareState(page)).shared.length
  await opener.click()
  const sheet = shareSheet(page)
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('share.shareButton') }).click()
  await expect(sheet).toBeHidden()
  const { shared } = await shareState(page)
  expect(shared).toHaveLength(before + 1)
  const item = shared[shared.length - 1]
  if (!item.url) throw new Error('The share menu was given no link')
  return { text: item.text, url: item.url }
}

// ─── Share links ─────────────────────────────────────────────────────────

/** Link 0 as a share link carries it (src/lib/share-link.ts). */
export interface ShareBundleJson {
  canonical_payload: string
  signature_base64: string
  signed_at: string
  key_alias: string
}

/** The JSON of a share link. */
export interface SharePayloadJson {
  bundle: ShareBundleJson
  shared_at: string
  driver: string | null
  time_zone: string | null
  ended_at: string | null
  rules: string | null
  standard_until: string | null
}

/** The signed arrival (link 0's payload), the parts a share shows. */
export interface SignedArrival {
  session_id: string
  arrived_at: string
  expires_at: string | null
  signed_at: string
  rules?: string
  location: { lat: number; lng: number; address?: string | null } | null
  [key: string]: unknown
}

export interface DecodedLink {
  url: string
  /** Everything up to and including "#share=". */
  base: string
  version: string
  /** The base64url text after "<version>.". */
  body: string
  /** The JSON as sent, keys in order. */
  json: Record<string, unknown>
  payload: SharePayloadJson
  signed: SignedArrival
}

const LINK_RE = /^(.*#share=)(\d+)\.([A-Za-z0-9_-]+)$/

/** Read a share link the way the receiving app does, minus the signature check. */
export function decodeShareLink(url: string): DecodedLink {
  const match = LINK_RE.exec(url)
  if (!match) throw new Error(`Not a share link: ${url.slice(0, 80)}...`)
  const [, base, version, body] = match
  const json = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>
  const payload = json as unknown as SharePayloadJson
  const signed = JSON.parse(payload.bundle.canonical_payload) as SignedArrival
  return { url, base, version, body, json, payload, signed }
}

/** A link made from JSON, as the app writes one: "<version>." and base64url without padding. */
export function encodeShareLink(base: string, json: unknown, version = '1'): string {
  return `${base}${version}.${Buffer.from(JSON.stringify(json), 'utf8').toString('base64url')}`
}

/** Is the link's bundle what ParkProof signed? ECDSA P-256, SHA-256 over the exact payload bytes, DER signature. */
export function shareBundleIsValid(bundle: ShareBundleJson, publicKeyPem: string): boolean {
  try {
    return verifySignature(
      'sha256',
      Buffer.from(bundle.canonical_payload, 'utf8'),
      { key: createPublicKey(publicKeyPem), dsaEncoding: 'der' },
      Buffer.from(bundle.signature_base64, 'base64'),
    )
  } catch {
    return false
  }
}

/** I8: the link's format version changed ("share=1." made "share=2."). */
export function withVersion(url: string, version: string): string {
  const { base, body } = decodeShareLink(url)
  return `${base}${version}.${body}`
}

/** I8: one letter near the middle of the link changed, as a person editing it in a note might. */
export function withMiddleLetterChanged(url: string): string {
  const { base, version, body } = decodeShareLink(url)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const i = Math.floor(body.length / 2)
  const next = alphabet[(alphabet.indexOf(body[i]) + 1) % alphabet.length]
  return `${base}${version}.${body.slice(0, i)}${next}${body.slice(i + 1)}`
}

/**
 * The signed limit moved later and the link made again, so it still reads
 * as a link: what someone would do to stretch the time. Only the signature
 * can tell.
 */
export function withSignedLimitMoved(url: string, minutes: number): string {
  const decoded = decodeShareLink(url)
  const old = decoded.signed.expires_at
  if (typeof old !== 'string') throw new Error('The signed arrival has no limit to move')
  const moved = new Date(Date.parse(old) + minutes * 60_000).toISOString()
  const from = `"expires_at":${JSON.stringify(old)}`
  const canonical = decoded.payload.bundle.canonical_payload
  if (!canonical.includes(from)) throw new Error('The signed text has no expires_at in the expected form')
  const json = {
    ...decoded.json,
    bundle: { ...decoded.payload.bundle, canonical_payload: canonical.replace(from, `"expires_at":${JSON.stringify(moved)}`) },
  }
  return encodeShareLink(decoded.base, json, decoded.version)
}

/** The sender's unsigned extras changed (they sit at the end of the link): here the driver's name. */
export function withDriver(url: string, driver: string): string {
  const decoded = decodeShareLink(url)
  return encodeShareLink(decoded.base, { ...decoded.json, driver }, decoded.version)
}

/**
 * Paste a link into the tab's address bar and go. On a tab already showing
 * ParkProof only the fragment changes, as with a pasted link, so the open
 * app picks it up without a reload.
 */
export async function pasteLink(page: Page, url: string): Promise<void> {
  await page.goto(url)
}

/** Nothing a share shows: no banner, no signed details, no sender's section, no Directions. */
export async function expectNoDetails(page: Page): Promise<void> {
  await expect(page.getByRole('note')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: exactly('share.signedHeading') })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: exactly('share.unsignedHeading') })).toHaveCount(0)
  await expect(page.getByRole('link', { name: exactly('share.directions') })).toHaveCount(0)
}

/** Where Directions goes for a point on an Android phone (src/lib/walk-back.ts navigationUrlForPoint). */
export function directionsUrl(point: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}&travelmode=walking`
}

/** Answer maps pages with a blank page in this device, so following Directions never leaves the machine. */
export async function stubMaps(context: BrowserContext): Promise<void> {
  await context.route(
    (url) => (url.hostname === 'www.google.com' && url.pathname.startsWith('/maps')) || url.hostname === 'maps.apple.com',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Maps (e2e stand-in)</title><p>Maps (e2e stand-in)</p>',
      }),
  )
}

// ─── Times ────────────────────────────────────────────────────────────────

/**
 * A time as the app writes it in a record's zone ("Sun 6 Dec, 10:12 pm
 * AEDT", or "10:12 pm AEDT" without the date), worked out in the page so
 * it uses the same Intl data the app does.
 */
export async function inZone(page: Page, iso: string, options: { withDate?: boolean } = {}): Promise<string> {
  return page.evaluate(
    ({ iso, withDate, zone }) => {
      const parts = new Intl.DateTimeFormat('en-AU', {
        timeZone: zone,
        weekday: withDate ? 'short' : undefined,
        day: withDate ? 'numeric' : undefined,
        month: withDate ? 'short' : undefined,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short',
      }).formatToParts(new Date(iso))
      const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
      const time = `${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()} ${part('timeZoneName')}`
      return withDate ? `${part('weekday')} ${part('day')} ${part('month')}, ${time}` : time
    },
    { iso, withDate: options.withDate !== false, zone: ZONE },
  )
}

/** Same calendar day in the record's zone. */
export function sameDayInZone(a: string, b: string): boolean {
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { timeZone: ZONE })
  return day(a) === day(b)
}

/** The countdown a share or a card shows ("1h 20m left", "45 min left", "2 hours left"), whole text. */
export function countdownPattern(): RegExp {
  const forms = [
    t('time.hoursMinsLeft', { hours: '§', mins: '§' }),
    t('time.minLeft_other', { count: '§' }),
    t('time.minLeft_one'),
    t('time.hoursLeft_other', { count: '§' }),
    t('time.hoursLeft_one'),
  ]
  return new RegExp(`^\\s*(?:${forms.map((f) => escapeRegExp(f).replace(/§/g, '\\d+')).join('|')})\\s*$`)
}

// ─── What a share shows ─────────────────────────────────────────────────

/** The snapshot banner ("Shared by ... at .... This is a snapshot..."). */
export function shareBanner(page: Page): Locator {
  return page.getByRole('note')
}

/** The receive view's or the copy's Directions link. */
export function directionsLink(page: Page): Locator {
  return page.getByRole('link', { name: exactly('share.directions') })
}

/** The banner's text for a link, as the receiving phone writes it. */
export async function bannerText(page: Page, link: DecodedLink, driver: string | null = link.payload.driver): Promise<string> {
  const time = await inZone(page, link.payload.shared_at)
  return driver ? t('share.banner', { driver, time }) : t('share.bannerNoDriver', { time })
}

/**
 * Everything a share shows for `link` (src/components/SharedFactsPanel.tsx),
 * on the receive view (I3) or on the stored copy's screen (I6): the banner
 * naming who parked and when the link was made; the countdown; Signed
 * details with ParkProof's signing time, the place, "Logged at ... (phone
 * clock)" and the limit, all from the signed payload; Directions to the
 * signed point; and the sender's own driver and sign reading under "From
 * the sender, not signed".
 */
export async function expectSharedFacts(page: Page, link: DecodedLink, options: { driver?: string | null } = {}): Promise<void> {
  const { payload, signed } = link
  const driver = options.driver === undefined ? payload.driver : options.driver
  await expect(shareBanner(page)).toHaveText(await bannerText(page, link, driver))
  await expect(page.getByText(countdownPattern())).toBeVisible()

  await expect(page.getByRole('heading', { name: exactly('share.signedHeading') })).toBeVisible()
  await expect(page.getByText(exactly('share.signedNote', { time: await inZone(page, signed.signed_at) }))).toBeVisible()
  const place = detailRow(page, 'share.field.place')
  if (!signed.location) throw new Error('The signed arrival has no location')
  if (signed.location.address) await expect(place).toContainText(signed.location.address)
  await expect(place).toContainText(`${signed.location.lat.toFixed(5)}, ${signed.location.lng.toFixed(5)}`)
  await expect(detailRow(page, 'share.field.arrived').locator('dd')).toHaveText(
    exactly('share.phoneClock', { time: await inZone(page, signed.arrived_at) }),
  )
  if (!signed.expires_at) throw new Error('The signed arrival has no limit')
  await expect(detailRow(page, 'share.field.limit').locator('dd')).toHaveText(await inZone(page, signed.expires_at))

  await expect(directionsLink(page)).toHaveAttribute('href', directionsUrl(signed.location))

  await expect(page.getByRole('heading', { name: exactly('share.unsignedHeading') })).toBeVisible()
  if (driver) await expect(detailRow(page, 'share.field.driver').locator('dd')).toHaveText(driver)
  if (payload.rules) await expect(detailRow(page, 'share.field.rules').locator('dd')).toHaveText(payload.rules)
  // The car hasn't left, so the sender's section has no departure line.
  await expect(detailRow(page, 'share.field.ended')).toHaveCount(0)
}

/** The whole text of any one of these keys (I8 takes "changed" or "can't be read"). */
export function oneOf(...keys: string[]): RegExp {
  return new RegExp(`^\\s*(?:${keys.map((key) => escapeRegExp(t(key).trim()).replace(/\s+/g, '\\s+')).join('|')})\\s*$`)
}

/** The receive view's line about the copy it kept ("Saved in your parking records...", "...wasn't added again"). */
export function saveStatus(page: Page, key: string): Locator {
  return page.getByRole('status').filter({ hasText: exactly(key) })
}

/** History's rows for read-only shared copies (each carries the "Shared with you" badge). */
export function sharedHistoryRows(page: Page): Locator {
  return page.getByRole('button').filter({ has: page.getByText(exactly('share.badge')) })
}

// ─── Layout ───────────────────────────────────────────────────────────────

/** The items, each visible, in this order from the top of the page down. */
export async function expectTopToBottom(items: Array<[string, Locator]>): Promise<void> {
  let previous: { name: string; top: number } | null = null
  for (const [name, locator] of items) {
    await expect(locator, name).toBeVisible()
    const box = await locator.boundingBox()
    if (!box) throw new Error(`${name} has no box on the page`)
    if (previous) expect(box.y, `${name} should sit below ${previous.name}`).toBeGreaterThan(previous.top)
    previous = { name, top: box.y }
  }
}
