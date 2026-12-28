// Moving around ParkProof the way a driver does: by the words on screen.
// Every label comes from src/locales/en.json through its key, never from
// CSS classes or test ids, so a test reads like the manual test plan and
// survives a redesign.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { AiRouter } from './ai-router'
import { APP_PATH, MODE } from './env'
import { containing, escapeRegExp, exactly, startsWith, t, type Vars } from './labels'
import type { Problems } from './safety'
import { SIGNING_LIMIT_PER_MINUTE, heldBack, watchSigningCalls } from './signing'
import { plainDashes } from '../../src/lib/model-text'

/** Where a sign scan ended up. */
export type ScanOutcome = 'result' | 'clarify' | 'noReadableSign' | 'error'

/**
 * The answer card's state, from its headline (src/lib/answer-state.ts):
 * go, stop, unsure, or go with a condition the headline names.
 */
export type AnswerKind = 'go' | 'stop' | 'unsure' | 'condition'

/**
 * Every headline the answer card can show, and the state each one means.
 * A permit area is any text ("Permit Area 25 holders only").
 */
const HEADLINES: ReadonlyArray<readonly [string, AnswerKind]> = [
  ['result.canPark', 'go'],
  ['result.cantPark', 'stop'],
  ['result.answer.probably', 'unsure'],
  ['result.answer.payToPark', 'condition'],
  ['result.answer.accessibleOnly', 'condition'],
  ['result.answer.permitHoldersOnly', 'condition'],
  ['result.answer.permitAreaOnly', 'condition'],
]

/** A headline's text as a pattern: the words exactly, a {{var}} (the area) as any text. */
const headlinePattern = (key: string) =>
  escapeRegExp(t(key)).replace(/\\\{\\\{\s*\w+\s*\\\}\\\}/g, '.+?')

/** The answer card's headline, any of them, as one pattern. */
export const VERDICT = new RegExp(`^\\s*(?:${HEADLINES.map(([key]) => headlinePattern(key)).join('|')})\\s*$`)

/** The state a headline means, or null for text that is no headline. */
export function answerKindOf(headline: string): AnswerKind | null {
  for (const [key, kind] of HEADLINES) {
    if (new RegExp(`^\\s*${headlinePattern(key)}\\s*$`).test(headline)) return kind
  }
  return null
}

export interface ScanOptions {
  /**
   * The AI recording to answer this read with (e2e/recordings/sign-translate/<name>.json).
   * Use one name per photo and set-up: other saved permits, another name.
   */
  recording: string
  /** Which photo button to use. Library photos are marked "library" in the record; camera ones "camera_input". Default library. */
  via?: 'library' | 'camera'
  /**
   * On the clarify screen ("Which side are you parked on?"): the option to
   * tap, by index or label. Default 0, the first. null stops on the clarify
   * screen.
   */
  pick?: number | string | null
  /** How long to wait for the answer. Default 30 s in replay, 120 s when the AI is really called. */
  timeout?: number
}

/** The scan's slow path takes up to about 75 s on the live AI. */
const ANSWER_TIMEOUT = MODE === 'replay' ? 30_000 : 120_000

/** How long a wait for signed parts goes before it nudges ParkProof's signing sweep, and between nudges. */
const SIGNING_NUDGE_MS = 15_000
/** How long a wait for signed parts lasts at most: long enough for two of the sweep's once-a-minute retries. */
const SIGNING_PATIENCE_MS = 180_000
/** A refusal this long before a wait began can still be the one holding the part back. */
const SIGNING_LOOKBACK_MS = 30_000

/** What a photo button's file input asked the phone for. */
export interface ChooserInfo {
  /** The input's `capture` attribute: "environment" opens the rear camera straight away, with no library. Null for the library. */
  capture: string | null
  /** The input's `accept` attribute ("image/*"). */
  accept: string | null
  /** Whether the chooser takes several files. */
  multiple: boolean
}

/**
 * Tap a photo button and answer the file chooser it opens, the way the
 * phone would hand the photo over:
 * - a camera button (its input has `capture`, or `asCamera` is set) gets
 *   the fixture's bytes as a new file, which the browser dates now. A
 *   fixture's path would carry the file's own date, and ParkProof records
 *   a file more than 2 minutes old as a library photo even from a camera
 *   button (LIBRARY_AGE_MS in src/lib/session-photos.ts);
 * - a library button gets the file from disk, with its own (old) date.
 * Headless Chromium has no camera: a camera button opens the same chooser.
 * Returns what the input asked for.
 */
export async function answerPhotoButton(
  button: Locator,
  files: string | string[],
  options: { asCamera?: boolean } = {},
): Promise<ChooserInfo> {
  const page = button.page()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  const input = chooser.element()
  const info: ChooserInfo = {
    capture: await input.getAttribute('capture'),
    accept: await input.getAttribute('accept'),
    multiple: chooser.isMultiple(),
  }
  const list = Array.isArray(files) ? files : [files]
  if (options.asCamera ?? info.capture !== null) {
    await chooser.setFiles(
      list.map((file) => ({ name: `camera-${path.basename(file)}`, mimeType: 'image/jpeg', buffer: readFileSync(file) })),
    )
  } else {
    await chooser.setFiles(list)
  }
  return info
}

/** Tap a camera button and hand it a photo taken now (see answerPhotoButton). */
export function takePhotoNow(button: Locator, file: string): Promise<ChooserInfo> {
  return answerPhotoButton(button, file, { asCamera: true })
}

export class ParkProofApp {
  readonly page: Page
  readonly ai: AiRouter
  readonly problems: Problems

  constructor(page: Page, ai: AiRouter, problems: Problems) {
    this.page = page
    this.ai = ai
    this.problems = problems
  }

  /** The English text of a key (see labels.ts). */
  t(key: string, vars?: Vars): string {
    return t(key, vars)
  }

  // ── Finding things by their words ──

  /** A button whose name starts with the key's text (so a Home row's right-hand label doesn't matter). */
  button(key: string, vars?: Vars): Locator {
    return this.page.getByRole('button', { name: startsWith(key, vars) })
  }

  /** A link whose name starts with the key's text. */
  link(key: string, vars?: Vars): Locator {
    return this.page.getByRole('link', { name: startsWith(key, vars) })
  }

  /** A heading with exactly the key's text. */
  heading(key: string, vars?: Vars): Locator {
    return this.page.getByRole('heading', { name: exactly(key, vars) })
  }

  /** Any element whose text contains the key's text. */
  text(key: string, vars?: Vars): Locator {
    return this.page.getByText(containing(key, vars))
  }

  /** Tap the button with the key's text. */
  async tap(key: string, vars?: Vars): Promise<void> {
    await this.button(key, vars).first().click()
  }

  // ── The backup box ──

  /** The one-time "Back up your photos" box, shown after a record's first photo is signed. */
  backupPrompt(): Locator {
    return this.page.getByRole('dialog', { name: exactly('backupPrompt.title') })
  }

  /**
   * Tap "Not now" on the backup box whenever it is in the way of a step.
   * On for every test (the fixture turns it on); a test that checks the box
   * itself (G22a) turns it off first with autoDismissBackupPrompt(false).
   */
  async autoDismissBackupPrompt(on = true): Promise<void> {
    const dialog = this.backupPrompt()
    if (!on) {
      await this.page.removeLocatorHandler(dialog)
      return
    }
    await this.page.addLocatorHandler(dialog, async () => {
      await dialog.getByRole('button', { name: exactly('backupPrompt.dismiss') }).click()
    })
  }

  // ── Screens ──

  /** Open the app (or another path on the site) and wait for Home. */
  async open(pathOnSite: string = APP_PATH): Promise<'welcome' | 'home'> {
    await this.page.goto(pathOnSite)
    return this.waitForHome()
  }

  /** The first-visit welcome hero ("Parking made simple."). */
  get welcome(): Locator {
    return this.heading('landing.heroTitle')
  }

  /** Home: the welcome screen on a first visit, the usual Home once there are records. */
  async waitForHome(timeout = 30_000): Promise<'welcome' | 'home'> {
    await expect(this.button('home.settings')).toBeVisible({ timeout })
    return (await this.welcome.isVisible()) ? 'welcome' : 'home'
  }

  async isHome(): Promise<boolean> {
    return this.button('home.settings').isVisible()
  }

  /** The screen's own back button ("← Back", "← Home", "← Back to history"...), never the browser's. */
  backButton(): Locator {
    return this.page.getByRole('button', { name: /^\s*←/ }).first()
  }

  /** Tap the screen's own back button once. */
  async back(): Promise<void> {
    await this.backButton().click()
  }

  /** Back to Home through the screens' own back buttons. */
  async goHome(): Promise<void> {
    for (let i = 0; i < 8; i++) {
      if (await this.isHome()) return
      await this.back()
      await this.page.waitForTimeout(200)
    }
    await this.waitForHome(5_000)
  }

  async openSettings(): Promise<void> {
    await this.goHome()
    await this.tap('home.settings')
    await expect(this.heading('prefs.header')).toBeVisible()
  }

  /** Settings, then Open privacy policy. */
  async openPrivacyPolicy(): Promise<void> {
    if (!(await this.heading('prefs.header').isVisible())) await this.openSettings()
    await this.tap('prefs.privacyCta')
    await expect(this.heading('privacy.header')).toBeVisible()
  }

  async openHistory(): Promise<void> {
    await this.goHome()
    await this.tap('home.history')
    await expect(this.heading('history.header')).toBeVisible()
  }

  /** "Street sweeping and weekly reminders". */
  async openWeeklyReminders(): Promise<void> {
    await this.goHome()
    await this.tap('recurring.homeRow')
    await expect(this.heading('recurring.title')).toBeVisible()
  }

  /** "Got a fine? Start here". */
  async openNoticeLookup(): Promise<void> {
    await this.goHome()
    await this.tap('home.fineStart')
    await expect(this.heading('notice.title')).toBeVisible()
  }

  /** The scanner, from Home: "Check a parking sign" on the welcome screen, else "Scan a parking sign" or "Scan another sign". */
  async openScanner(): Promise<void> {
    await this.goHome()
    const cta = this.page.getByRole('button', {
      name: new RegExp(
        `^\\s*(?:${[t('landing.cta'), t('home.scanCta'), t('home.scanAnother')].map(escapeRegExp).join('|')})\\s*$`,
      ),
    })
    await cta.first().click()
    await expect(this.heading('scanner.header')).toBeVisible()
  }

  // ── Photos ──

  /**
   * Tap a photo button ("From library", "Take a photo", "Choose from
   * library", an angle in the condition grid...) and answer the file
   * chooser it opens with `files` (paths, e.g. from photos.ts). A camera
   * button (its input asks for `capture`) gets them as photos taken now,
   * a library button as files from the library (see answerPhotoButton).
   * Headless Chromium has no camera: a camera button opens the same chooser.
   */
  async choosePhoto(buttonKey: string, files: string | string[], vars?: Vars): Promise<ChooserInfo> {
    return this.choosePhotoWith(this.button(buttonKey, vars).first(), files)
  }

  /** The same, for a button found some other way. */
  async choosePhotoWith(button: Locator, files: string | string[]): Promise<ChooserInfo> {
    return answerPhotoButton(button, files)
  }

  /** Tap a camera button and hand it a photo taken now, whatever its input asks for. */
  async takePhotoNow(button: Locator, file: string): Promise<ChooserInfo> {
    return takePhotoNow(button, file)
  }

  // ── Reading a sign ──

  /**
   * The answer card's headline: "You can park here", "Don't park here",
   * "You can probably park here", or the condition parking depends on now
   * ("Permit Area 25 holders only", "Accessible permit holders only",
   * "Permit holders only", "You can park if you pay").
   */
  verdict(): Locator {
    return this.page.getByRole('heading', { name: VERDICT })
  }

  /** The answer card: a region named by its headline. */
  answerCard(): Locator {
    return this.page.getByRole('region', { name: VERDICT })
  }

  /**
   * Scan a sign photo end to end: open the scanner if it isn't open, pick
   * the photo, tap Translate (or Translate anyway), and wait for the
   * outcome. A clarify screen is answered with `pick` unless it is null.
   *
   *   const outcome = await app.scanSign(photos.sign2p, { recording: 'sign-2p' })
   *   expect(outcome).toBe('result')
   */
  async scanSign(photo: string, options: ScanOptions): Promise<ScanOutcome> {
    this.ai.use(options.recording, 'sign-translate')
    if (!(await this.heading('scanner.header').isVisible())) await this.openScanner()
    await this.choosePhoto(options.via === 'camera' ? 'scanner.takePhoto' : 'scanner.fromLibrary', photo)
    const translate = this.page.getByRole('button', {
      name: new RegExp(`^\\s*(?:${escapeRegExp(t('scanner.translate'))}|${escapeRegExp(t('scanner.translateAnyway'))})\\s*$`),
    })
    await translate.click()
    let outcome = await this.waitForScanOutcome(options.timeout)
    const pick = options.pick === undefined ? 0 : options.pick
    if (outcome === 'clarify' && pick !== null) {
      await this.pickClarifyOption(pick)
      outcome = await this.waitForScanOutcome(10_000)
    }
    return outcome
  }

  /** Wait until a scan lands on the answer, clarify, no-readable-sign or error screen. */
  async waitForScanOutcome(timeout: number = ANSWER_TIMEOUT): Promise<ScanOutcome> {
    const candidates: Array<[ScanOutcome, Locator]> = [
      ['result', this.verdict()],
      ['noReadableSign', this.heading('unclearSign.noSignTitle')],
      [
        'error',
        this.page.getByRole('heading', {
          name: new RegExp(`^\\s*(?:${escapeRegExp(t('errors.somethingWrong'))}|${escapeRegExp(t('errors.offlineTitle'))})\\s*$`),
        }),
      ],
      // Only the clarify screen shows the scanned photo outright (the
      // answer screen keeps it in a closed "View the photo").
      ['clarify', this.page.getByRole('img', { name: exactly('clarify.imageAlt') })],
    ]
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (this.problems.list.length > 0) throw new Error(this.problems.list[0])
      for (const [outcome, locator] of candidates) {
        if (await locator.first().isVisible()) return outcome
      }
      await this.page.waitForTimeout(250)
    }
    throw new Error(`No answer, clarify, no-sign or error screen within ${Math.round(timeout / 1000)} s of tapping Translate`)
  }

  /** On the clarify screen, tap an option by index or label. */
  async pickClarifyOption(option: number | string): Promise<void> {
    const image = this.page.getByRole('img', { name: exactly('clarify.imageAlt') })
    await expect(image).toBeVisible()
    if (typeof option === 'string') {
      // A label as the reading wrote it; the button shows it with the app's punctuation (audit F24).
      await this.page.getByRole('button', { name: plainDashes(option), exact: true }).click()
      return
    }
    // The clarify screen's buttons are its back button and the options.
    const options = this.page.getByRole('button', { name: /^(?!\s*←)/ })
    await options.nth(option).click()
  }

  /**
   * The answer screen's headline, once it shows, and what it means.
   * `canPark` is "not Don't park here": true for go, unsure and every
   * condition (a permit zone, an accessible bay, paying), whose gates a test
   * still has to answer before Save opens.
   */
  async answer(): Promise<{ canPark: boolean; verdict: string; state: AnswerKind }> {
    const verdict = this.verdict()
    await expect(verdict).toBeVisible({ timeout: ANSWER_TIMEOUT })
    const text = ((await verdict.textContent()) ?? '').trim()
    const state = answerKindOf(text)
    if (state === null) throw new Error(`"${text}" is no answer card headline`)
    return { canPark: state !== 'stop', verdict: text, state }
  }

  // ── Records ──

  /**
   * From the answer screen to a saved record: Save & remind me (or Log it
   * anyway when the answer is Don't park here), wait for the location,
   * add the car photo if given, Save record. Ends on the reminder screen.
   * Saving signs the record on the live server (/sign-session).
   */
  async saveRecord(options: { carPhoto?: string } = {}): Promise<void> {
    const save = this.page.getByRole('button', {
      name: new RegExp(`^\\s*(?:${escapeRegExp(t('result.logCta'))}|${escapeRegExp(t('result.cantParkOverrideCta'))})\\s*$`),
    })
    await save.first().click()
    await expect(this.heading('logger.header')).toBeVisible()
    await expect(this.text('logger.captured')).toBeVisible({ timeout: 30_000 })
    if (options.carPhoto) await this.choosePhoto('scanner.fromLibrary', options.carPhoto)
    await this.tap('logger.saveSession')
    await expect(this.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
  }

  /** On the reminder screen: Done, back to Home. */
  async doneWithReminders(): Promise<void> {
    await this.tap('common.done')
    await this.waitForHome()
  }

  /**
   * The whole of Home's card for an active record, for checking the words it
   * shows. Since Tier 2 (RESP) the card's open button is an empty overlay that
   * carries the card's name, with the words beside it, so text checks go
   * through the card, not the button.
   */
  activeCardBox(): Locator {
    return this.activeCard().locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " gf-card-lg ")][1]')
  }

  /** Home's card for an active record ("Active parking record at ..., ... Tap for details."). */
  activeCard(): Locator {
    return this.page.getByRole('button', { name: startsWith('active.cardAria') })
  }

  /** Open the record on Home's active card. */
  async openActiveRecord(): Promise<void> {
    await this.goHome()
    await this.activeCard().first().click()
    await expect(this.heading('session.header')).toBeVisible()
  }

  /**
   * On a record: wait until "SIGNED PARTS OF THIS RECORD" says `count`
   * parts signed, the way a phone gets there.
   *
   * ParkProof's server signs at most 30 parts a minute from one IP address,
   * and every test on this machine shares one (support/signing.ts). A part
   * it refuses with 429 stays "Not signed yet" until ParkProof's next
   * signing sweep, which runs when the phone comes back online or the app
   * comes back on screen, at most once a minute per record. A phone does
   * that all the time; a test page doesn't. So after 15 s with the parts
   * not signed this gives the app the trigger a phone coming back online
   * gives it (an `online` event: nothing else is touched, the app signs on
   * its own), every 15 s, for up to 3 minutes, gives the test that much
   * more time, and notes the wait on the report. The plan says the same to
   * a person: reopen the record after 60 seconds before marking it.
   *
   * `within` (ms) is the plan's "signed within seconds", counted from
   * `since` (Date.now() at the tap that added the part; by default, when
   * this wait begins): the parts must show within it, unless the server
   * refused a signing call meanwhile (a 429 or a 5xx, which the field phone
   * never meets). Then the wait goes on, and the report says why it took
   * longer.
   */
  async waitForSignedParts(count: number, within?: number, since?: number): Promise<void> {
    const summary = this.page.getByText(exactly('chain.summary', { count }))
    const answers = watchSigningCalls(this.page.context())
    const started = Date.now()
    const from = Math.min(since ?? started, started)
    const deadline = started + SIGNING_PATIENCE_MS
    const heldBackNow = () => heldBack(answers, from - SIGNING_LOOKBACK_MS)
    let nudges = 0
    for (;;) {
      if (this.problems.list.length > 0) throw new Error(this.problems.list[0])
      const limit = within !== undefined && heldBackNow() === 0 ? from + within : deadline
      const waitFor = Math.min(SIGNING_NUDGE_MS, limit - Date.now())
      try {
        await expect(summary).toBeVisible({ timeout: Math.max(1_000, waitFor) })
        break
      } catch (err) {
        const now = Date.now()
        if (now >= deadline || (within !== undefined && heldBackNow() === 0 && now >= from + within)) {
          const limited = answers.filter((a) => a.status === 429).length
          throw new Error(
            `"${t('chain.summary', { count })}" didn't show within ${Math.round((now - from) / 1000)} s` +
              `${within !== undefined && now < deadline ? ` (the step's ${Math.round(within / 1000)} s, and the server refused no signing call meanwhile)` : ''}. ` +
              `ParkProof's server answered ${answers.length} signing call(s) in this browser, ${limited} of them 429 ` +
              `(at most ${SIGNING_LIMIT_PER_MINUTE} a minute per IP address).`,
            { cause: err },
          )
        }
      }
      if (nudges === 0) {
        // Room for the sweep's once-a-minute retries.
        const info = test.info()
        if (info.timeout > 0) info.setTimeout(info.timeout + SIGNING_PATIENCE_MS)
      }
      nudges++
      await this.nudgeSigning()
    }
    if (nudges > 0) {
      const held = heldBackNow()
      test.info().annotations.push({
        type: 'signing',
        description:
          `"${t('chain.summary', { count })}" after ${Math.round((Date.now() - from) / 1000)} s` +
          `${held ? `: the server held back ${held} signing call(s) (429 or 5xx) and ParkProof signed them on a later sweep` : ''}` +
          ` (nudged the sweep ${nudges} time(s) with an online event).`,
      })
    }
  }

  /**
   * Give ParkProof the trigger a phone coming back online gives it: its
   * signing sweep runs (src/lib/signing.ts installSigningTriggers), and
   * signs any part a refused or failed call left behind, at most once a
   * minute per record. Nothing else is touched.
   */
  async nudgeSigning(): Promise<void> {
    await this.page.evaluate(() => window.dispatchEvent(new Event('online')))
  }

  /**
   * Wait for `work` (a step that needs a part signed, such as a
   * waitForResponse on /sign-session), nudging ParkProof's signing sweep
   * every 15 s meanwhile, as waitForSignedParts does. Give `work` its own
   * timeout of up to 3 minutes.
   */
  async nudgingSigning<T>(work: Promise<T>): Promise<T> {
    let settled = false
    const done = work.finally(() => {
      settled = true
    })
    let nudges = 0
    while (!settled) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const tick = new Promise<'tick'>((resolve) => {
        timer = setTimeout(() => resolve('tick'), SIGNING_NUDGE_MS)
      })
      const first = await Promise.race([done.then(() => 'done' as const, () => 'done' as const), tick])
      clearTimeout(timer)
      if (first === 'done') break
      if (nudges === 0) {
        const info = test.info()
        if (info.timeout > 0) info.setTimeout(info.timeout + SIGNING_PATIENCE_MS)
      }
      nudges++
      await this.nudgeSigning()
    }
    if (nudges > 0) {
      test.info().annotations.push({
        type: 'signing',
        description: `A signing step took over ${Math.round(SIGNING_NUDGE_MS / 1000)} s: nudged ParkProof's signing sweep ${nudges} time(s) with an online event.`,
      })
    }
    return done
  }

  /** On a record: open SIGNED PARTS OF THIS RECORD and tap Check signatures. */
  async checkSignatures(): Promise<void> {
    const check = this.button('chain.check')
    if (!(await check.isVisible())) await this.page.getByRole('button', { name: containing('chain.heading') }).click()
    await check.click()
  }

  /** `work`, unless the safety guard or the AI router reports a problem first. */
  guarded<T>(work: Promise<T>): Promise<T> {
    return this.problems.race(work)
  }
}
