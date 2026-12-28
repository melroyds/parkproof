// The field test's sections G and H (plan session "field": the field
// tester's Android phone, and a second browser on it), on the emulated
// Pixel 7:
//   G. Saving with photos, re-check, and Remind me
//   H. Weekly reminders and calendar files
// Every test starts on a fresh device and builds what its steps need:
// Record A from the stacked sign (its read replayed from
// e2e/recordings/sign-translate/parking-sign, the smoke test's recording,
// so the photo is never sent to the AI again), a park with no sign, weekly
// reminders. Saving signs live (/sign-session, about 14 signatures a run).
// The H tests start with what section F leaves behind, Record W's weekly
// reminder (the clearway), put in the app's store before it loads, so they
// sign nothing. The one AI call of this file's own is G9a's re-check
// (sign-refresh/gh-parking-sign-right, recorded once).
//
// Notifications: headless Chromium has no notification permission to give,
// and the suite never grants one. Where a step depends on it, the page is
// shown a stand-in (emulateNotifications in support/area-gh.ts): 'default'
// for a browser that hasn't asked yet, 'granted' for one where they were
// allowed. The browser's own permission stays denied, so no push
// subscription can be made, and no test here reaches /push/subscribe or
// books a push reminder.
//
// Left for a person, because they need real push, a real phone, a real
// calendar or a person's eyes:
// - G7, G14 and G22: "It's sent to this device even when ParkProof is
//   closed" (a real push subscription). Here the chips, the summary line,
//   the reliability line and the Android tips are checked, and Remind me is
//   only tapped where push can't work anyway (G19 to G21).
// - G8's SCHEDULED REMINDERS listing a booked reminder (none can be booked
//   without push: the card's empty state is checked instead).
// - G12, G16 and G16a: Disable push, Reconnect and "✓ Subscribed on this
//   device" (G15 checks the Reconnect link is offered, never taps it).
// - G4's camera opening on a real phone: here the tile asks the browser for
//   the camera (capture="environment") and the grid has no library button.
// - G6's "no slower than before": a time limit is checked instead.
// - G9a at a real sign with real GPS, and "faster than a fresh scan".
// - G11's status bar and gesture bar: emulation draws neither.
// - G18's browser name, G19's real prompt (a stand-in counts it), and
//   G22a's "never in your ParkProof app" (installed and signed in).
// - G21's Airplane mode on a phone that really allows notifications: there
//   the push subscription itself needs the network and can hang, which is
//   what the 15 s bound is for. Here the browser refuses push at once (its
//   own permission stays denied) and the context goes offline, so the two
//   messages within 15 s are checked, not that hang.
// - H1 and H2's "Set to alert this phone even when ParkProof is closed"
//   (push), H4, H6 and H7's import into a calendar app (here the calendar
//   file's contents are checked), H5's single notification and every push
//   arriving (the ledger).
import { test, expect, photos, download, t, exactly, containing } from '../support/test'
import { escapeRegExp } from '../support/labels'
// The app shows the reader's sentences with its own punctuation (audit F24): an em-dash pause reads as a comma.
import { plainDashes } from '../../src/lib/model-text'
import {
  ANGLES,
  CONDITION_PHOTOS,
  DAMAGE_NOTE,
  DRIVER_NAME,
  RECORD_A,
  RECORD_W_RULE_NAME,
  type RecordARead,
  type SignOption,
  WEEKDAYS,
  addWeeklyReminder,
  androidTips,
  angleLabel,
  chainPanel,
  chainPart,
  checkInChip,
  checkedPhotoRows,
  chipFireTime,
  clock12Pattern,
  clockPattern,
  conditionBody,
  conditionTile,
  conditionToggle,
  damageNoteField,
  dayCheckbox,
  driverToggle,
  emulateNotifications,
  evidenceGroup,
  expectTopToBottom,
  expiryChip,
  fillRule,
  formatClock,
  icsProp,
  icsText,
  melbourne,
  melbourneTomorrow,
  notificationStandIn,
  onTheSignCard,
  openChainPanel,
  parseIcsEvents,
  passRecordAGates,
  proofAddButton,
  proofHeading,
  proofToggle,
  proofTypePicker,
  recordWRule,
  remindMeButton,
  reminderSummary,
  roundUpTo5Minutes,
  ruleButton,
  ruleCard,
  saveAndRemindButton,
  saveDriverName,
  saveNoSignRecord,
  saveRecordA,
  scanRecordASign,
  seedWeeklyRules,
  setNotificationPermission,
  takePhotoNow,
  takenTile,
  waitForRecordsSigned,
  waitForServiceWorkerControl,
  watchPushRequests,
  watchSigningRefusals,
  watchStatusTexts,
  weeklySummary,
  weeklyTiming,
} from '../support/area-gh'

/** A clarify button that names more than a position: an arrow, a time limit or a time. */
const NOT_A_POSITION = /[←→↔⇐⇒⇔⬅➡↑↓]|\b\d+\s*P\b|\b\d+\/\d+\s*P\b|\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\b|\bmin(?:ute)?s?\b|\bhours?\b/i

/** Buttons that would offer the photo library. */
const LIBRARY_BUTTONS = new RegExp(
  [t('scanner.fromLibrary'), t('scanner.noSignFromLibrary'), t('proof.fromLibrary')].map(escapeRegExp).join('|'),
)

/** "Signed by ParkProof at ..." on a part or a photo. */
const SIGNED_BY_PARKPROOF = containing('chain.signedAt')

// No test here may reach the push API: push can't be set up in headless
// Chromium, and nothing may book a real reminder. And a signature the
// server refused (its 30-a-minute limit, or a part it won't sign) is noted
// on the test, so a failed wait for signed parts says why. Workers run
// their tests one at a time, so one list of each per worker is enough.
let pushRequests: string[] = []
let signingRefusals: string[] = []
test.beforeEach(({ context }) => {
  pushRequests = watchPushRequests(context)
  signingRefusals = watchSigningRefusals(context)
})
// Playwright needs the destructuring pattern even when a hook uses no fixture.
// eslint-disable-next-line no-empty-pattern
test.afterEach(({}, testInfo) => {
  if (signingRefusals.length > 0) {
    testInfo.annotations.push({ type: 'sign-session refused', description: signingRefusals.join('; ') })
  }
  expect(pushRequests, 'requests to the push API').toEqual([])
})

// ─── G. Saving with photos, re-check, and Remind me ───────────────────────

test.describe('G. Saving with photos, re-check, and Remind me', () => {
  test('[G1][G2][G3][G4][G5][G6][G7] Record A: the side question, the logger in order, car and condition photos with a note, Save, and the reminder chips', async ({
    app,
    page,
    ai,
  }) => {
    await app.open()
    // What E6 leaves behind for G2: the driver's name in Settings.
    await saveDriverName(app)

    // The reading the app got (replayed, or the live AI's own words) and the side G1 taps.
    let recordA!: RecordARead

    await test.step('[G1] a large question over the photo, and buttons naming positions only', async () => {
      recordA = await scanRecordASign(app, { stopOnClarify: true })
      const clarification = recordA.read.clarification
      expect(clarification, 'the reading asks where the car is').toBeTruthy()
      const question = page.getByRole('heading', { name: plainDashes(clarification!.question), exact: true })
      const photo = page.getByRole('img', { name: exactly('clarify.imageAlt') })
      await expectTopToBottom([
        ['the question', question],
        ['the sign photo', photo],
      ])
      const fontSize = await question.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
      expect(fontSize, 'the question is large (px)').toBeGreaterThanOrEqual(28)
      expect(clarification!.options.length, 'at least two positions to choose from').toBeGreaterThanOrEqual(2)
      for (const { label } of clarification!.options) {
        const option = page.getByRole('button', { name: plainDashes(label), exact: true })
        await expect(option).toBeVisible()
        expect(label, `"${label}" names a position only`).not.toMatch(NOT_A_POSITION)
        const box = await option.boundingBox()
        expect(box?.height ?? 0, `"${label}" is a big button (px)`).toBeGreaterThanOrEqual(56)
      }
    })

    await test.step('[G1] the side tapped: its answer, with the side as a chip next to ON THE SIGN', async () => {
      await app.pickClarifyOption(recordA.side)
      expect(await app.waitForScanOutcome(10_000)).toBe('result')
      expect((await app.answer()).canPark).toBe(true)
      // When this side's permit zone is in force, the zone is the answer (audit F1). With no saved permit, the
      // card says not to park without one and gives no leave-by time: the recorded "until" is when the zone ends.
      if (recordA.permitGate) {
        await expect(app.verdict()).toHaveText(
          recordA.option.permit_area
            ? exactly('result.answer.permitAreaOnly', { area: recordA.option.permit_area })
            : exactly('result.answer.permitHoldersOnly'),
        )
        await expect(app.answerCard().getByText(exactly('result.answer.noPermitDontPark'))).toBeVisible()
        await expect(app.answerCard().getByText(containing('result.until'))).toHaveCount(0)
      }
      const card = onTheSignCard(app)
      const chip = card.getByText(plainDashes(recordA.side), { exact: true })
      await expect(chip).toBeVisible()
      const heading = await app.heading('result.onTheSign').boundingBox()
      const chipBox = await chip.boundingBox()
      expect(heading && chipBox, 'the heading and the chip have positions').toBeTruthy()
      const middle = (b: { y: number; height: number }) => b.y + b.height / 2
      expect(Math.abs(middle(chipBox!) - middle(heading!)), 'the chip sits on the heading line').toBeLessThan(24)
      expect(chipBox!.x, 'the chip is to the right of the heading').toBeGreaterThan(heading!.x)
      // That side's rules only (2P on weekdays, never the left side's 1/4P): what the reading saw for
      // this side, and nothing only another side has.
      const items = (option: SignOption) => (option.observations ?? []).flatMap((group) => group.items)
      const mine = items(recordA.option)
      expect(mine.length, 'the reading says what this side of the sign shows').toBeGreaterThan(0)
      for (const item of mine) await expect(card).toContainText(item)
      for (const other of recordA.read.clarification!.options.filter((o) => o.label !== recordA.side)) {
        for (const item of items(other).filter((i) => !mine.includes(i))) await expect(card).not.toContainText(item)
      }
    })

    await test.step('[G1] the gate that applies (the permit zone, when it is in force) is ticked before saving', async () => {
      if (recordA.permitGate) {
        await expect(page.getByRole('button', { name: exactly('result.logCtaBlockedPermitZone') })).toBeDisabled()
      }
      await passRecordAGates(app, recordA)
    })

    await test.step("[G2] Save & remind me: Location, Car at the spot, Who's driving? with the name, the closed condition section, proof, Save record", async () => {
      await saveAndRemindButton(page).click()
      await expect(app.heading('logger.header')).toBeVisible()
      const driver = driverToggle(page)
      await expect(driver).toHaveAccessibleName(
        new RegExp(`^\\s*${escapeRegExp(t('logger.driver.label'))}\\s+${escapeRegExp(DRIVER_NAME)}\\s*$`),
      )
      await expect(conditionToggle(page)).toHaveAttribute('aria-expanded', 'false')
      await expectTopToBottom([
        ['Location', page.getByRole('heading', { name: exactly('logger.location') })],
        ['Car at the spot', page.getByRole('heading', { name: exactly('logger.carAtSpot') })],
        ["Who's driving?", driver],
        ["Record the car's condition (optional)", conditionToggle(page)],
        // Open with its heading after a gate (G5), else the closed "(optional)" toggle.
        ['Proof of payment or permit', recordA.permitGate ? proofHeading(page) : proofToggle(page)],
        ['Save record', app.button('logger.saveSession')],
      ])
    })

    await test.step('[G3] the location is captured, then the car photo', async () => {
      await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
      const camera = await takePhotoNow(app.button('scanner.takePhoto').first(), photos.car)
      expect(camera.capture, 'Take a photo opens the camera').toBe('environment')
      await expect(page.getByRole('img', { name: exactly('logger.carAtSpot') })).toBeVisible()
    })

    await test.step('[G4] the condition grid: camera only, every tile saved, the damage note, and the signed-photo line under it', async () => {
      const seen = await watchStatusTexts(page)
      await conditionToggle(page).click()
      await expect(conditionToggle(page)).toHaveAttribute('aria-expanded', 'true')
      const body = conditionBody(page)
      await expect(body.getByRole('button', { name: LIBRARY_BUTTONS })).toHaveCount(0)
      for (const angle of ANGLES) {
        const chooser = await takePhotoNow(conditionTile(page, angle), CONDITION_PHOTOS[angle])
        expect(chooser.capture, `${angleLabel(angle)} opens the camera straight away`).toBe('environment')
        expect(chooser.multiple).toBe(false)
        await expect(takenTile(page, angle).getByText(exactly('photoGrid.saved'))).toBeVisible()
      }
      expect(await seen(), 'a tile said "Saving photo…" before "Saved on your phone"').toContain(t('photoGrid.saving'))
      await damageNoteField(page).fill(DAMAGE_NOTE)
      await expectTopToBottom([
        ['the Close-up tile', takenTile(page, 'detail')],
        ['the signed-photo line', body.getByText(exactly('photoGrid.signedNote'))],
      ])
    })

    await test.step('[G5] the proof section is open because the result screen showed a gate, with its add button; left alone', async () => {
      if (recordA.permitGate) {
        await expect(proofHeading(page)).toBeVisible()
        await expect(proofAddButton(page)).toBeVisible()
        await expect(proofToggle(page)).toHaveCount(0)
      } else {
        // "With no gate it stays closed."
        await expect(proofToggle(page)).toHaveAttribute('aria-expanded', 'false')
        await expect(proofHeading(page)).toHaveCount(0)
      }
    })

    await test.step('[G6] Save record: nothing blocks it, and the reminder screen comes straight up', async () => {
      const save = app.button('logger.saveSession')
      await expect(save).toBeEnabled()
      const started = Date.now()
      await save.click()
      await expect(app.heading('reminders.header')).toBeVisible({ timeout: 15_000 })
      expect(Date.now() - started, 'Save record to the reminder screen (ms)').toBeLessThan(10_000)
    })

    await test.step('[G7] 30 min and 5 min start picked, 30 min first; one left after untick; the reliability line and closed Android tips', async () => {
      for (const minutes of [30, 15, 10, 5, 2, 0]) {
        const chip = expiryChip(page, minutes)
        await expect(chip).toBeEnabled()
        await expect(chip).toHaveAttribute('aria-pressed', minutes === 30 || minutes === 5 ? 'true' : 'false')
      }
      const thirty = expiryChip(page, 30)
      const five = expiryChip(page, 5)
      const at30 = await chipFireTime(thirty)
      const at5 = await chipFireTime(five)
      const summary = reminderSummary(page)
      // They count back from the expiry, so 30 min rings first.
      await expect(summary).toHaveText(new RegExp(`${clockPattern(at30)}.*${clockPattern(at5)}`))
      await five.click()
      await expect(five).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByRole('button', { pressed: true })).toHaveCount(1)
      await expect(thirty).toHaveAttribute('aria-pressed', 'true')
      await expect(summary).toHaveText(new RegExp(clockPattern(at30)))
      await expect(summary).not.toHaveText(new RegExp(clockPattern(at5)))
      await expect(remindMeButton(page)).toBeEnabled()
      await expectTopToBottom([
        ['Remind me', remindMeButton(page)],
        ['the reliability line', page.getByText(exactly('reminders.reliability'))],
        ['Tips for Android phones', androidTips(page)],
      ])
      await expect(androidTips(page)).not.toHaveAttribute('open')
      await expect(page.getByText(exactly('reminders.androidTips.spam'))).toBeHidden()
    })

    expect(ai.calls.map((call) => `${call.kind}:${call.name}`)).toEqual([`sign-translate:${RECORD_A.recording}`])
  })

  test('[G5] with a permit gate the proof section is open, and a photo taken there is preselected as Permit displayed', async ({ app, page }) => {
    await app.open()
    const recordA = await scanRecordASign(app)
    // The stacked sign's permit zone is in force at weekends only: a live read at another time has no
    // permit gate to test (F10 checks the same preselection on photo 4, a permit zone at all times).
    test.skip(!recordA.permitGate, `No permit zone in force for "${recordA.side}" in the reading the app got, so there is no permit gate to check.`)
    await passRecordAGates(app, recordA)
    await saveAndRemindButton(page).click()
    await expect(app.heading('logger.header')).toBeVisible()
    await expect(proofHeading(page)).toBeVisible()
    const camera = await takePhotoNow(proofAddButton(page), photos.conditionDetail)
    expect(camera.capture, 'the proof button opens the camera').toBe('environment')
    const picker = proofTypePicker(page)
    await expect(picker).toBeVisible()
    await expect(picker.getByRole('radio')).toHaveCount(4)
    await expect(picker.getByRole('radio', { name: exactly('complianceType.permitDisplayed') })).toBeChecked()
    // Leave without saving: nothing is kept or signed.
    await page.getByRole('button', { name: exactly('common.cancel') }).click()
    await expect(app.verdict()).toBeVisible()
  })

  test("[G8][G9] Record A's screen: when it was logged, two signed parts, the condition photos and note, then Check signatures with every photo matching", async ({
    app,
    page,
  }) => {
    await app.open()
    await saveDriverName(app)
    await saveRecordA(app, { condition: true })
    await app.doneWithReminders()
    await app.openActiveRecord()

    await test.step('[G8] "Logged ... (phone clock)", "Active until ...", and the SCHEDULED REMINDERS card', async () => {
      const logged = page.getByText(exactly('session.arrived'))
      await expect(logged).toBeVisible()
      // "Logged Thu 12 Nov 2026, 3:12 pm AEDT (phone clock)": the day, the year, the time and the zone.
      await expect(logged).toHaveText(/\b\w{3} \d{1,2} \w{3,4} \d{4}, \d{1,2}:\d{2}\s*[ap]m [A-Z]{3,5} \(/)
      await expect(page.getByText(exactly('session.active'))).toBeVisible()
      // No push here, so no reminder is booked: the card offers one (booking needs a person's phone).
      await expect(page.getByRole('heading', { name: exactly('scheduledReminders.header') })).toBeVisible()
      await expect(page.getByText(exactly('scheduledReminders.noneYet'))).toBeVisible()
      await expect(page.getByRole('button', { name: exactly('scheduledReminders.addAnother') })).toBeVisible()
    })

    await test.step('[G8] SIGNED PARTS OF THIS RECORD: 2 parts signed, Arrival and Details at parking each signed by ParkProof', async () => {
      await app.waitForSignedParts(2)
      await openChainPanel(page)
      await expect(chainPanel(page).getByRole('listitem')).toHaveCount(2)
      for (const kind of ['chain.kind.arrival', 'chain.kind.arrivalContext']) {
        await expect(chainPart(page, kind)).toHaveCount(1)
        await expect(chainPart(page, kind)).toContainText(SIGNED_BY_PARKPROOF)
      }
    })

    await test.step('[G8] CONDITION WHEN PARKED: 5 photos, each added at a phone-clock time with a fingerprint, and the note in your own words', async () => {
      const group = evidenceGroup(page, 'evidence.group.parking')
      await expect(group).toBeVisible()
      const items = group.getByRole('listitem')
      await expect(items).toHaveCount(5)
      for (const role of ['conditionFront', 'conditionRear', 'conditionLeft', 'conditionRight', 'conditionDetail']) {
        const item = items.filter({ has: page.getByRole('img', { name: exactly(`chain.photoRole.${role}`) }) })
        await expect(item, role).toHaveCount(1)
        await expect(item).toContainText(containing('evidence.addedAt'))
        await expect(item).toContainText(/Fingerprint [0-9a-f]{4}…[0-9a-f]{4}/)
        await expect(item).toContainText(SIGNED_BY_PARKPROOF)
        // Taken with the camera just now: no library label.
        await expect(item).not.toContainText(t('evidence.library'))
      }
      await expect(group.getByText(exactly('evidence.noteLabel'))).toBeVisible()
      await expect(group.getByText(DAMAGE_NOTE, { exact: true })).toBeVisible()
    })

    await test.step('[G9] Check signatures: all 2 valid, and every photo matches its signed fingerprint', async () => {
      await app.checkSignatures()
      await expect(chainPanel(page).getByText(exactly('chain.checkValid', { count: 2 }))).toBeVisible({ timeout: 30_000 })
      const rows = checkedPhotoRows(page)
      // The sign, the car and the five condition photos.
      await expect(rows).toHaveCount(7)
      await expect(rows.filter({ hasText: t('verifier.photo.matches') })).toHaveCount(7)
    })
  })

  test('[G9a][G9b] at the same spot, Scan another sign offers the earlier read, and Use this read again answers with the side kept and no side question', async ({
    app,
    page,
    ai,
  }) => {
    await app.open()
    const recordA = await saveRecordA(app, { car: false })
    await app.doneWithReminders()

    const card = page.locator('section').filter({ has: page.getByRole('heading', { name: exactly('reuse.scannedHere') }) })

    await test.step('[G9a] Scan another sign within 40 m: "You scanned here", the distance in capitals, the sign photo, the bullets, Dismiss and Use this read again', async () => {
      await app.tap('home.scanAnother')
      await expect(app.heading('scanner.header')).toBeVisible()
      await expect(card).toBeVisible({ timeout: 15_000 })
      const distance = card.getByText(/^\s*\d+\s*m away\s*$/i)
      await expect(distance).toBeVisible()
      await expect(distance).toHaveCSS('text-transform', 'uppercase')
      const meters = Number(/\d+/.exec((await distance.textContent()) ?? '')?.[0])
      expect(meters, 'metres from the record').toBeLessThanOrEqual(40)
      await expect(card.getByRole('img', { name: exactly('reuse.signPhotoAlt') })).toBeVisible()
      await expect(card.getByText(exactly('reuse.bulletsHeader'))).toBeVisible()
      await expect(card.getByRole('listitem').first()).toBeVisible()
      await expect(card).toContainText(t('reuse.youParked', { side: recordA.side }))
      await expect(card.getByRole('button', { name: exactly('reuse.dismiss') })).toBeVisible()
      await expect(card.getByRole('button', { name: exactly('reuse.useThisRead') })).toBeVisible()
    })

    await test.step('[G9a] Use this read again: an answer with no side question, the side kept as the chip, High confidence', async () => {
      ai.use(RECORD_A.recheck, 'sign-refresh')
      const recheck = ai.nextCall('sign-refresh')
      await card.getByRole('button', { name: exactly('reuse.useThisRead') }).click()
      await app.guarded(recheck)
      expect(await app.waitForScanOutcome()).toBe('result')
      await expect(page.getByRole('img', { name: exactly('clarify.imageAlt') })).toHaveCount(0)
      const onTheSign = onTheSignCard(app)
      await expect(onTheSign.getByText(recordA.side, { exact: true })).toBeVisible()
      await expect(onTheSign.getByText(exactly('common.highConfidence'))).toBeVisible()
    })

    await test.step("[G9b] don't save it: Scan another sign, then Back to Home, still one record", async () => {
      await page.getByRole('button', { name: exactly('result.scanAnother') }).click()
      await expect(app.heading('scanner.header')).toBeVisible()
      await app.back()
      await app.waitForHome()
      await expect(app.button('home.history')).toHaveAccessibleName(
        new RegExp(`${escapeRegExp(t('home.historyCount', { count: 1 }))}\\s*$`),
      )
    })

    expect(ai.calls.map((call) => call.kind)).toEqual(['sign-translate', 'sign-refresh'])
  })

  test('[G10][G11] after saving, a condition part and a proof part from the photo library are added and signed, with the library label', async ({
    app,
    page,
  }) => {
    await app.open()
    await saveRecordA(app)
    await app.doneWithReminders()
    await app.openActiveRecord()
    await app.waitForSignedParts(2)

    await test.step('[G10] Add condition photos: the intro, one photo, Add to record, and a Condition photos part signed within seconds', async () => {
      await app.button('evidence.addCondition').click()
      const sheet = page.getByRole('dialog', { name: exactly('evidence.addCondition') })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('heading', { name: exactly('evidence.addCondition') })).toBeInViewport({ ratio: 1 })
      await expect(sheet.getByText(exactly('evidence.addIntro'))).toBeVisible()
      const camera = await takePhotoNow(conditionTile(page, 'rear'), photos.conditionRear)
      expect(camera.capture, 'the tile opens the camera').toBe('environment')
      await expect(takenTile(page, 'rear').getByText(exactly('photoGrid.saved'))).toBeVisible()
      const add = sheet.getByRole('button', { name: exactly('evidence.addToRecord') })
      await add.scrollIntoViewIfNeeded()
      await expect(add).toBeInViewport({ ratio: 1 })
      await add.click()
      await expect(sheet).toBeHidden()
      await app.waitForSignedParts(3, 30_000)
      await openChainPanel(page)
      await expect(chainPart(page, 'chain.kind.condition')).toContainText(SIGNED_BY_PARKPROOF)
    })

    await test.step('[G11] the ticket or permit photo from the library: only Payment confirmation, already picked; the part signed; the library label', async () => {
      await app.button('evidence.addMeterTicketOrPermit').click()
      const sheet = page.getByRole('dialog', { name: exactly('evidence.addMeterTicketOrPermit') })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole('heading', { name: exactly('evidence.addMeterTicketOrPermit') })).toBeInViewport({ ratio: 1 })
      // "Pick any screenshot": a plain photo stands in for the payment app's screen.
      await app.choosePhotoWith(sheet.getByRole('button', { name: exactly('proof.fromLibrary') }), photos.notANotice)
      const picker = proofTypePicker(page)
      await expect(picker.getByRole('radio')).toHaveCount(1)
      await expect(picker.getByRole('radio', { name: exactly('complianceType.paymentConfirmation') })).toBeChecked()
      const add = sheet.getByRole('button', { name: exactly('evidence.addToRecord') })
      await expect(add).toBeEnabled()
      await add.scrollIntoViewIfNeeded()
      await expect(add).toBeInViewport({ ratio: 1 })
      await add.click()
      await expect(sheet).toBeHidden()
      await app.waitForSignedParts(4, 30_000)
      await openChainPanel(page)
      await expect(chainPart(page, 'chain.kind.compliance')).toContainText(SIGNED_BY_PARKPROOF)
      const proof = evidenceGroup(page, 'evidence.group.compliance')
      await expect(proof).toContainText(t('evidence.complianceDescribed', { type: t('complianceType.paymentConfirmation') }))
      await expect(proof.getByText(exactly('evidence.library'))).toBeVisible()
      // The condition photo added at G10 came from the camera: no library label there.
      await expect(evidenceGroup(page, 'evidence.group.parking')).not.toContainText(t('evidence.library'))
    })
  })

  test('[G13][G14][G15] Record S: a park with no sign, its check-in chips with 1 hour picked, and the Android tips with Reconnect', async ({
    app,
    page,
    context,
  }) => {
    // E9 left notifications allowed on the field phone: the page sees that
    // (the browser itself still refuses push).
    await emulateNotifications(context, { permission: 'granted' })
    await app.open()

    await test.step('[G13] Scan, No sign here, Skip: just save GPS + time, Save record', async () => {
      await app.openScanner()
      await app.tap('scanner.noSignHere')
      await app.tap('scanner.noSignSkip')
      await expect(app.heading('logger.noSignHeader')).toBeVisible()
      await expect(page.getByText(exactly('logger.noSignBanner'))).toBeVisible()
      await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
      // No gate on a park with no sign: the proof section stays closed.
      await expect(proofToggle(page)).toHaveAttribute('aria-expanded', 'false')
      await app.tap('logger.saveSession')
      await expect(app.heading('reminders.header')).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText(exactly('reminders.noSign.intro'))).toBeVisible()
    })

    await test.step('[G14] 30 min · 1 hour · 2 hours · 4 hours · 8 hours with 1 hour picked; then 1 hour off and 30 min on', async () => {
      const minutes = [30, 60, 120, 240, 480]
      const chips = minutes.map((m) => checkInChip(page, m))
      for (const [i, chip] of chips.entries()) {
        await expect(chip).toHaveAttribute('aria-pressed', minutes[i] === 60 ? 'true' : 'false')
      }
      const boxes = await Promise.all(chips.map((chip) => chip.boundingBox()))
      for (let i = 1; i < boxes.length; i++) {
        const [a, b] = [boxes[i - 1]!, boxes[i]!]
        expect(b.y > a.y + a.height / 2 || (Math.abs(b.y - a.y) < a.height / 2 && b.x > a.x), `chip ${i + 1} reads after chip ${i}`).toBe(true)
      }
      await checkInChip(page, 60).click()
      await checkInChip(page, 30).click()
      await expect(page.getByRole('button', { pressed: true })).toHaveCount(1)
      await expect(checkInChip(page, 30)).toHaveAttribute('aria-pressed', 'true')
      // "You'll be reminded at" 30 minutes from now (the screen ticks every 30 s).
      const soon = [29, 30, 31].map((m) => clock12Pattern(melbourne(Date.now() + m * 60_000).hhmm)).join('|')
      await expect(reminderSummary(page)).toHaveText(new RegExp(`(?:${soon})`))
    })

    await test.step('[G15] Tips for Android phones: the spam tip, the battery tip, and Reminders not arriving? Reconnect', async () => {
      const tips = androidTips(page)
      await expect(tips).not.toHaveAttribute('open')
      await tips.getByText(exactly('reminders.androidTips.summary')).click()
      await expect(tips).toHaveAttribute('open', '')
      await expect(tips.getByText(exactly('reminders.androidTips.spam'))).toBeVisible()
      await expect(tips.getByText(exactly('reminders.androidTips.battery'))).toBeVisible()
      // Offered only. Tapping it (G16) makes a new push registration: a person's step.
      await expect(tips.getByRole('button', { name: exactly('reminders.reconnect.cta') })).toBeVisible()
    })
  })

  test('[G18][G19][G20][G21][G22a] second browser: Remind me asks once and sets nothing when refused, offline it works only while open, and the backup box shows once', async ({
    app,
    page,
    context,
  }) => {
    // G18: a browser where ParkProof hasn't asked about notifications, and the driver will refuse.
    await emulateNotifications(context, { permission: 'default', answer: 'denied' })
    // G22a checks the backup box itself.
    await app.autoDismissBackupPrompt(false)
    await app.open()
    // Record N stands in: a park logged with no sign and a photo of the surroundings (photo 3).
    await saveNoSignRecord(app, { surroundings: photos.noSign })
    // F6: no backup box on the reminder screen.
    await expect(app.backupPrompt()).toBeHidden()
    // Signed before the network goes at G21, as Record N was long before.
    await waitForRecordsSigned(page)
    expect((await notificationStandIn(page)).permission).toBe('default')

    await test.step('[G19] 1 hour off, 30 min on, Remind me: the browser asks, the driver refuses, and no reminder was set', async () => {
      await checkInChip(page, 60).click()
      await checkInChip(page, 30).click()
      await remindMeButton(page).click()
      await expect(page.getByText(exactly('reminders.remindMe.notSet'))).toBeVisible()
      await expect(page.getByText(exactly('reminders.remindMe.stepAllow'))).toBeVisible()
      expect((await notificationStandIn(page)).prompts, 'the browser asked once').toBe(1)
    })

    await test.step('[G20] Remind me again: no second prompt, the same message', async () => {
      const first = await page.getByText(exactly('reminders.remindMe.notSet')).elementHandle()
      await remindMeButton(page).click()
      // The answer is new: the first one went when the tap cleared it.
      await expect.poll(() => first!.evaluate((el) => el.isConnected)).toBe(false)
      await expect(page.getByText(exactly('reminders.remindMe.notSet'))).toBeVisible()
      await expect(page.getByText(exactly('reminders.remindMe.stepAllow'))).toBeVisible()
      expect((await notificationStandIn(page)).prompts, 'still asked only once').toBe(1)
    })

    await test.step('[G21] notifications allowed, then offline: within 15 s, "only works while ParkProof is open" and "Check your connection"', async () => {
      // The driver allows notifications in the browser's site settings.
      await setNotificationPermission(page, 'granted')
      // On Android an open tab alerts through the service worker.
      await waitForServiceWorkerControl(page)
      await context.setOffline(true)
      try {
        const tapped = Date.now()
        await remindMeButton(page).click()
        await expect(page.getByText(exactly('reminders.remindMe.setOpenOnly', { count: 1 }))).toBeVisible({ timeout: 15_000 })
        await expect(page.getByText(exactly('reminders.remindMe.stepRetry'))).toBeVisible()
        expect(Date.now() - tapped, 'the answer came within 15 s (ms)').toBeLessThan(15_000)
        // Never stuck on "Setting up…".
        await expect(remindMeButton(page)).toHaveText(exactly('reminders.remindMe.cta'))
      } finally {
        await context.setOffline(false)
      }
    })

    await test.step('[G22a] Done: the backup box with Sign in to back up and Not now; Not now; it never comes back', async () => {
      await app.tap('common.done')
      const box = app.backupPrompt()
      await expect(box).toBeVisible({ timeout: 10_000 })
      // Not Safari's reason on Android (design audit F37): the records are
      // in this browser only, and clearing its data deletes them.
      await expect(box.getByText(exactly('backupPrompt.bodyOther'))).toBeVisible()
      await expect(box.getByText(/Safari/)).toHaveCount(0)
      // On Android the Home Screen line is the install hint's own text since
      // 7 Dec (none on Samsung Internet, which can't install safely), or,
      // where Chrome has offered the install, a button that opens its dialog.
      await expect(
        box
          .getByText(exactly('installPrompt.androidBody'))
          .or(box.getByRole('button', { name: exactly('backupPrompt.addToHomeScreen') })),
      ).toBeVisible()
      await expect(box.getByText(exactly('backupPrompt.homeScreenOther'))).toHaveCount(0)
      // Never tapped: the suite never signs in.
      await expect(box.getByRole('button', { name: exactly('backupPrompt.signIn') })).toBeVisible()
      await box.getByRole('button', { name: exactly('backupPrompt.dismiss') }).click()
      await expect(box).toBeHidden()
      await app.waitForHome()
      // Once: not after a reload, nor on History.
      await app.open()
      await page.waitForTimeout(2_000)
      await expect(box).toBeHidden()
      await app.openHistory()
      await page.waitForTimeout(1_000)
      await expect(box).toBeHidden()
    })
  })
})

// ─── H. Weekly reminders and calendar files ───────────────────────────────

test.describe('H. Weekly reminders and calendar files', () => {
  // Each phone already has what section F leaves behind: Record W's weekly
  // reminder, the clearway (put in the app's store before it loads, so no
  // record or signing is needed to reach the list). The browser has blocked
  // notifications (headless Chromium's own state, pinned so the tests don't
  // depend on it): push can't be set up here, so "Set to alert this phone
  // even when ParkProof is closed" is a person's to check, and the list says
  // notifications are blocked instead.
  test.beforeEach(async ({ context }) => {
    await emulateNotifications(context, { permission: 'denied' })
  })

  test("[H1][H2][H3] the rule from Record W, the list's notes, a new reminder's defaults and zone note, Test sweep saved, and Home showing what comes next", async ({
    app,
    page,
    context,
  }) => {
    const recordW = recordWRule()
    await seedWeeklyRules(context, [recordW])
    await app.open()
    const next = escapeRegExp(t('recurring.next', { time: '' }).trim())

    await test.step('[H1] Street sweeping and weekly reminders: Record W\'s rule with its summary and next time, then the council note and the reliability line', async () => {
      await expect(app.button('recurring.homeRow')).toHaveAccessibleName(
        new RegExp(`${escapeRegExp(t('recurring.homeCount', { count: 1 }))}\\s*$`),
      )
      await app.openWeeklyReminders()
      const card = ruleCard(page, RECORD_W_RULE_NAME)
      await expect(card.getByText(weeklySummary(recordW.days, recordW.start, recordW.end), { exact: true })).toBeVisible()
      const status = weeklyTiming(recordW).onNow
        ? exactly('recurring.onNow', { time: formatClock(recordW.end) })
        : new RegExp(`^\\s*${next}\\s.*${clock12Pattern(recordW.start)}\\s*$`)
      await expect(card.getByText(status)).toBeVisible()
      // Notifications are blocked in this browser: the list says so (the push line is a person's check).
      await expect(page.getByText(exactly('recurring.notifyDenied'))).toBeVisible()
      await expectTopToBottom([
        ["Record W's rule", card],
        ['Add a weekly reminder', app.button('recurring.add')],
        ['the council note', page.getByText(exactly('recurring.councilNote'))],
        ['the reliability line', page.getByText(exactly('reminders.reliability'))],
      ])
    })

    await test.step('[H2] a new reminder starts as Street sweeping, Monday only, 7:00 to 9:00, 8 pm the evening before, 1 hour before, notify on; the zone note above Save', async () => {
      await app.tap('recurring.add')
      await expect(app.heading('recurring.editTitleNew')).toBeVisible()
      await expect(page.getByRole('radio', { name: t('recurring.kind.street_cleaning'), exact: true })).toBeChecked()
      for (const day of WEEKDAYS) {
        if (day === 'MO') await expect(dayCheckbox(page, day)).toBeChecked()
        else await expect(dayCheckbox(page, day)).not.toBeChecked()
      }
      await expect(page.getByLabel(t('recurring.field.start'), { exact: true })).toHaveValue('07:00')
      await expect(page.getByLabel(t('recurring.field.end'), { exact: true })).toHaveValue('09:00')
      await expect(page.getByRole('radio', { name: t('recurring.frequency.weekly'), exact: true })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: t('recurring.remind.evening'), exact: true })).toBeChecked()
      await expect(
        page.getByLabel(t('recurring.remind.evening'), { exact: true }).and(page.locator('input[type="time"]')),
      ).toHaveValue('20:00')
      await expect(page.getByRole('checkbox', { name: t('recurring.remind.before'), exact: true })).toBeChecked()
      await expect(page.getByRole('combobox', { name: t('recurring.remind.before'), exact: true })).toHaveValue('60')
      await expect(page.getByRole('checkbox', { name: t('recurring.field.push'), exact: true })).toBeChecked()
      await expectTopToBottom([
        ['the zone note', page.getByText(exactly('recurring.zoneNote', { place: t('recurring.zone.melbourne') }))],
        ['Save', page.getByRole('button', { name: t('common.save'), exact: true })],
      ])
    })

    // 50 minutes from now, rounded up to the next 5 minutes, for 30 minutes,
    // on the day it starts (the plan's "today", unless that is past midnight).
    const start = roundUpTo5Minutes(Date.now() + 50 * 60_000)
    const from = melbourne(start)
    const to = melbourne(start + 30 * 60_000)

    await test.step('[H2] Test sweep, that day only, 50 minutes from now for 30 minutes, 15 minutes before, notify on: "Weekly reminder saved."', async () => {
      await fillRule(page, { name: 'Test sweep', day: from.weekday, start: from.hhmm, end: to.hhmm, evening: false, before: 15 })
      await page.getByRole('button', { name: t('common.save'), exact: true }).click()
      await expect(app.heading('recurring.title')).toBeVisible()
      await expect(page.getByText(exactly('recurring.saved'))).toBeVisible()
      const card = ruleCard(page, 'Test sweep')
      await expect(card.getByText(weeklySummary(from.weekday, from.hhmm, to.hhmm), { exact: true })).toBeVisible()
      await expect(card.getByText(new RegExp(`^\\s*${next}\\s.*${clock12Pattern(from.hhmm)}\\s*$`))).toBeVisible()
    })

    await test.step('[H3] Home: the weekly row shows Test sweep next, or the rule from F when it is on now or starts sooner', async () => {
      await app.back()
      await app.waitForHome()
      const row = app.button('recurring.homeRow')
      const clearway = weeklyTiming(recordW)
      const clearwayAt = `${clearway.next.date} ${clearway.next.hhmm}`
      const sweepAt = `${from.date} ${from.hhmm}`
      const nextOf = (what: string, hhmm: string) =>
        `${escapeRegExp(t('recurring.homeNext', { what, time: '' }).trim())}\\s*${clock12Pattern(hhmm)}`
      const expected = clearway.onNow
        ? escapeRegExp(t('recurring.homeOnNow', { what: RECORD_W_RULE_NAME, time: formatClock(recordW.end) }))
        : clearwayAt < sweepAt
          ? nextOf(RECORD_W_RULE_NAME, recordW.start)
          : clearwayAt > sweepAt
            ? nextOf('Test sweep', from.hhmm)
            : `(?:${nextOf(RECORD_W_RULE_NAME, recordW.start)}|${nextOf('Test sweep', from.hhmm)})`
      await expect(row).toContainText(new RegExp(expected))
      await expect(row).toContainText(t('recurring.homeCount', { count: 2 }))
    })
  })

  test('[H4][H7] calendar files: Test sweep repeats every week on one day with one alert 15 minutes before; Test sweep 3 has 8 pm the evening before and 1 hour before', async ({
    app,
    page,
    context,
  }) => {
    await seedWeeklyRules(context, [recordWRule()])
    await app.open()
    await app.openWeeklyReminders()

    const start = roundUpTo5Minutes(Date.now() + 50 * 60_000)
    const from = melbourne(start)
    const to = melbourne(start + 30 * 60_000)
    const floating = (wall: { date: string; hhmm: string }) => `${wall.date.replace(/-/g, '')}T${wall.hhmm.replace(':', '')}00`

    await test.step('[H4] Add to calendar on Test sweep: "Downloaded", one weekly event on that day only, one alert 15 minutes before, the council and reliability lines', async () => {
      await addWeeklyReminder(app, { name: 'Test sweep', day: from.weekday, start: from.hhmm, end: to.hhmm, evening: false, before: 15 })
      const file = await download(page, () => ruleButton(page, 'recurring.calendar', 'Test sweep').click())
      expect(file.name).toMatch(/^parkproof-weekly-[0-9a-f]{8}\.ics$/)
      await expect(ruleCard(page, 'Test sweep').getByText(exactly('recurring.calendarDone'))).toBeVisible()
      const events = parseIcsEvents(file.text())
      expect(events).toHaveLength(1)
      const [event] = events
      expect(icsText(icsProp(event, 'SUMMARY') ?? '')).toBe('Test sweep')
      expect(icsProp(event, 'DTSTART')).toBe(floating(from))
      expect(icsProp(event, 'DTEND')).toBe(floating(to))
      expect(icsProp(event, 'RRULE')).toBe(`FREQ=WEEKLY;BYDAY=${from.weekday}`)
      expect(event.alarms).toHaveLength(1)
      expect(icsProp(event.alarms[0], 'TRIGGER')).toBe('-PT15M')
      const notes = icsText(icsProp(event, 'DESCRIPTION') ?? '')
      expect(notes).toContain(t('recurring.councilNote'))
      expect(notes).toContain(t('reminders.reliability'))
    })

    await test.step('[H7] Test sweep 3, tomorrow, times and alerts as they start: weekly at 7 am with two alerts, the evening before at 8 pm (11 hours) and 1 hour before', async () => {
      const tomorrow = melbourneTomorrow()
      await addWeeklyReminder(app, { name: 'Test sweep 3', day: tomorrow.weekday })
      const file = await download(page, () => ruleButton(page, 'recurring.calendar', 'Test sweep 3').click())
      await expect(ruleCard(page, 'Test sweep 3').getByText(exactly('recurring.calendarDone'))).toBeVisible()
      const [event, ...others] = parseIcsEvents(file.text())
      expect(others).toHaveLength(0)
      expect(icsText(icsProp(event, 'SUMMARY') ?? '')).toBe('Test sweep 3')
      expect(icsProp(event, 'RRULE')).toBe(`FREQ=WEEKLY;BYDAY=${tomorrow.weekday}`)
      expect(icsProp(event, 'DTSTART')).toBe(floating({ date: tomorrow.date, hhmm: '07:00' }))
      expect(icsProp(event, 'DTEND')).toBe(floating({ date: tomorrow.date, hhmm: '09:00' }))
      expect(event.alarms.map((alarm) => icsProp(alarm, 'TRIGGER')).sort()).toEqual(['-PT11H', '-PT1H'])
    })
  })

  test('[H8][H9] pause and resume a weekly reminder, then delete it after the question', async ({ app, page, context }) => {
    await seedWeeklyRules(context, [recordWRule()])
    await app.open()
    await app.openWeeklyReminders()
    const tomorrow = melbourneTomorrow()
    await addWeeklyReminder(app, { name: 'Test sweep 3', day: tomorrow.weekday })
    const card = ruleCard(page, 'Test sweep 3')
    const next = new RegExp(`^\\s*${escapeRegExp(t('recurring.next', { time: '' }).trim())}\\s.*${clock12Pattern('07:00')}\\s*$`)

    await test.step('[H8] Pause: "Paused", and a calendar keeps its own alarms; then Resume', async () => {
      await expect(card.getByText(next)).toBeVisible()
      await ruleButton(page, 'recurring.pause', 'Test sweep 3').click()
      await expect(card.getByText(exactly('recurring.paused'))).toBeVisible()
      await expect(card.getByText(exactly('recurring.pausedHint'))).toBeVisible()
      await ruleButton(page, 'recurring.resume', 'Test sweep 3').click()
      await expect(card.getByText(exactly('recurring.paused'))).toHaveCount(0)
      await expect(card.getByText(exactly('recurring.pausedHint'))).toHaveCount(0)
      await expect(card.getByText(next)).toBeVisible()
    })

    await test.step('[H9] Edit, Delete reminder: the question says a calendar keeps its copy; Delete; gone from the list', async () => {
      await ruleButton(page, 'common.edit', 'Test sweep 3').click()
      await expect(app.heading('recurring.editTitle')).toBeVisible()
      await page.getByRole('button', { name: exactly('recurring.delete') }).click()
      const question = page.getByRole('group', { name: exactly('recurring.deleteConfirm') })
      await expect(question).toBeVisible()
      await question.getByRole('button', { name: exactly('common.delete') }).click()
      await expect(app.heading('recurring.title')).toBeVisible()
      await expect(ruleCard(page, 'Test sweep 3')).toHaveCount(0)
      // Only that one: Record W's rule stays.
      await expect(ruleCard(page, RECORD_W_RULE_NAME)).toBeVisible()
    })
  })
})
