// The field test's sections E and F (plan session "field", on the field
// tester's Android phone), on the emulated Pixel 7:
//   E. Settings, permits and the app shell
//   F. Reading signs (from the library, with the synthetic plan photos)
// Every test starts on a fresh device, so the F tests first save in
// Settings what E would have left behind (the driver's name, the resident
// permit for Area 25). Sign reads are replayed from e2e/recordings
// (ef-* names); saving a record signs it live.
//
// Left for a person, because they need a real phone, an account, real push
// or a real sign:
// - E2, and the "below the status bar" and "clears the gesture bar" parts
//   of E3 and F18: emulation draws no system bars.
// - E3's Account screen: it opens only while signed in, and the suite
//   never signs in.
// - E9's subscribed half: Enable push, "✓ Subscribed on this device",
//   Reconnect and Disable need a real push subscription.
// - Whether the AI reads a real sign well: the recordings only replay what
//   it said about the synthetic photos, and about F16's accessible bay sign,
//   which is drawn at run time (drawAccessibleBaySign).
//
// F10 and F11 are checked in full: ParkProof picks "Permit displayed" from
// how the photo came in (the camera button, a photo taken now), and that is
// how it goes in here, through the camera button's file chooser. So is F16:
// what it expects is the app's question and its answer to No.
//
// Found on the way, and noted rather than failed (the plan doesn't ask): a
// screen opened from low on a long screen keeps that screen's scroll
// position, so Settings and Privacy open scrolled down with "← Back" off
// the top. expectBackButton adds a "finding" annotation each time (the JSON
// report keeps it) and checks the button at the top of the screen.
import { test, expect, photos, t, exactly, startsWith, containing } from '../support/test'
import {
  DRIVER_NAME,
  PERMIT_AREA,
  anyOf,
  deletePermitButton,
  drawAccessibleBaySign,
  expectBackButton,
  expectTopToBottom,
  historyRows,
  nameField,
  nextSignAnswer,
  onTheSignCard,
  openPermitForm,
  permitAreaField,
  permitRow,
  printedException,
  resultSaveButton,
  rowName,
  setUpSettings,
  takeCameraPhoto,
  watchPushRequests,
} from '../support/area-ef'
import { tapOnce } from '../support/area-fixes'
import { emulateNotifications } from '../support/area-gh'
// The app shows the reader's sentences with its own punctuation (audit F24): an em-dash pause reads as a comma.
import { plainDashes } from '../../src/lib/model-text'

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR'] as const
const WEEKEND = ['SA', 'SU'] as const

// ─── E. Settings, permits and the app shell ───────────────────────────────

test('[E1][E3] a first visit shows the welcome Home, and each back button works on the first tap', async ({ app, page }) => {
  // E1: no records yet, so Home is the welcome screen.
  expect(await app.open()).toBe('welcome')
  const settingsRow = app.button('home.settings')
  await expectTopToBottom([
    ['"Parking made simple."', app.welcome],
    ['Check a parking sign', app.button('landing.cta')],
    ['the Settings row', settingsRow],
    ['Got a fine? Start here', app.button('home.fineStart')],
  ])
  // Signed out, the Settings row says "Sign in to sync" where the field phone shows its email.
  await expect(settingsRow).toHaveAccessibleName(rowName('home.settings', t('home.settingsSignIn')))
  // No History or weekly reminders row before the first record (F17), and no workday link.
  await expect(app.button('home.history')).toHaveCount(0)
  await expect(app.button('recurring.homeRow')).toHaveCount(0)
  await expect(page.getByText(containing('home.startWorkday'))).toHaveCount(0)

  // E3: each screen's own back button, tapped once: one touch where the button is, with no waiting
  // for it to be ready and no second try (tapOnce), so a button that needs two taps fails here.
  await app.openScanner()
  await expectBackButton(app, 'Scan', 'common.back')
  await tapOnce(page, app.backButton(), "Scan's back button")
  expect(await app.waitForHome(5_000)).toBe('welcome')

  await app.openSettings()
  await expectBackButton(app, 'Settings', 'common.back')
  await tapOnce(page, app.backButton(), "Settings' back button")
  expect(await app.waitForHome(5_000)).toBe('welcome')

  await app.openPrivacyPolicy()
  await expectBackButton(app, 'Privacy', 'common.back')
  await tapOnce(page, app.backButton(), "Privacy's back button")
  await expect(app.heading('prefs.header')).toBeVisible({ timeout: 5_000 })
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')

  await app.openNoticeLookup()
  await expectBackButton(app, 'Got a fine?', 'common.backToHome')
  await tapOnce(page, app.backButton(), "Got a fine?'s back button")
  expect(await app.waitForHome(5_000)).toBe('welcome')
})

test('[E5][E6][E7][E8] Settings saves the name and a resident permit, warns before an accessible permit, and deletes it', async ({ app, page }) => {
  await app.open()
  await app.openSettings()

  // E5
  await expect(app.heading('prefs.header')).toBeVisible()
  await expect(page.getByText(exactly('prefs.intro'))).toBeVisible()

  // E6: Save name is greyed out until the text changes.
  const name = nameField(page)
  const saveName = app.button('prefs.saveName')
  await expect(name).toHaveValue('')
  await expect(saveName).toBeDisabled()
  await name.fill(DRIVER_NAME)
  await expect(saveName).toBeEnabled()
  await saveName.click()
  await expect(page.getByText(exactly('prefs.saved'))).toBeVisible()
  await expect(saveName).toBeDisabled()

  // E7: a resident permit, Victoria, the area as printed on photo 4, no expiry.
  await expect(page.getByText(exactly('prefs.permitsEmpty'))).toBeVisible()
  await openPermitForm(app, 'resident')
  await page.getByLabel(exactly('prefs.issuingStateLabel')).selectOption({ label: t('prefs.state.VIC') })
  await permitAreaField(page).fill(PERMIT_AREA)
  await app.tap('prefs.savePermit')
  const resident = permitRow(page, 'resident')
  const residentDetails = `${t('prefs.state.VIC')} · ${t('prefs.permitArea', { area: PERMIT_AREA })}`
  await expect(resident).toContainText(residentDetails)
  await expect(page.getByText(exactly('prefs.accessibleWarning'))).toHaveCount(0)
  await expect(app.button('prefs.addPermit')).toBeVisible()

  // E8: an accessible permit has no area, and its warning comes before anything is saved.
  await openPermitForm(app, 'accessible')
  await expect(permitAreaField(page)).toHaveCount(0)
  await app.tap('prefs.savePermit')
  const warning = page.getByRole('alert').filter({ has: page.getByText(exactly('prefs.accessibleWarning')) })
  await expect(warning).toBeVisible()
  await expect(warning.getByRole('button', { name: exactly('prefs.accessibleConfirm') })).toBeVisible()
  await expect(app.button('prefs.savePermit')).toHaveCount(0)
  await expect(permitRow(page, 'accessible')).toHaveCount(0)
  await warning.getByRole('button', { name: exactly('prefs.accessibleConfirm') }).click()
  const accessible = permitRow(page, 'accessible')
  await expect(accessible).toBeVisible()
  await expect(accessible).not.toContainText(t('prefs.permitArea', { area: '' }).trim())

  // Not kept (the plan's default): deleted, and the resident permit untouched.
  await deletePermitButton(page, 'accessible').click()
  await expect(accessible).toHaveCount(0)
  await expect(resident).toContainText(residentDetails)

  // Saved in this browser: still there after a reload.
  await page.reload()
  await app.waitForHome()
  await app.openSettings()
  await expect(nameField(page)).toHaveValue(DRIVER_NAME)
  await expect(permitRow(page, 'resident')).toContainText(residentDetails)
  await expect(permitRow(page, 'accessible')).toHaveCount(0)
})

test('[E9] with notifications blocked, the push block says so and offers nothing to tap', async ({ app, page, context }) => {
  const pushRequests = watchPushRequests(context)
  // Notifications blocked, the state E9's second tip describes ("it now says notifications are
  // blocked"). Set for the page, so the test doesn't lean on headless Chromium's own default.
  await emulateNotifications(context, { permission: 'denied' })
  await app.open()
  expect(await page.evaluate(() => Notification.permission)).toBe('denied')
  await app.openSettings()

  const tips = page.getByText(exactly('reminders.androidTips.summary'))
  await expectTopToBottom([
    ['"Push notifications on this device"', app.heading('settings.pushHeader')],
    ['"...Turning it on sets no reminder by itself..."', page.getByText(exactly('settings.pushCopy'))],
    ['the blocked line', page.getByText(exactly('settings.pushDenied'))],
    ['the reliability line', page.getByText(exactly('reminders.reliability'))],
    ['Tips for Android phones', tips],
  ])
  await expect(app.button('settings.pushEnable')).toHaveCount(0)
  await expect(page.getByText(exactly('settings.pushSubscribed'))).toHaveCount(0)
  await expect(app.button('reminders.reconnect.cta')).toHaveCount(0)
  // Closed: the tips themselves aren't showing.
  await expect(page.locator('details').filter({ has: tips })).toHaveJSProperty('open', false)
  await expect(page.getByText(exactly('reminders.androidTips.spam'))).toBeHidden()
  expect(pushRequests, 'requests to the push API').toEqual([])
})

test.describe('on a new install, where the browser hasn\'t asked about notifications yet', () => {
  test.beforeEach(async ({ context }) => {
    // Notifications read as "not asked yet" (default), as on E9's new
    // install. Never "granted": a prompt still answers "denied", and push
    // can't subscribe. Enable push is never tapped either way.
    await context.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' })
      Notification.requestPermission = () => Promise.resolve('denied')
    })
  })

  test('[E9] the push block offers Enable push, which the suite leaves alone', async ({ app, page, context }) => {
    const pushRequests = watchPushRequests(context)
    await app.open()
    expect(await page.evaluate(() => Notification.permission)).toBe('default')
    await app.openSettings()

    const enable = app.button('settings.pushEnable')
    const tips = page.getByText(exactly('reminders.androidTips.summary'))
    await expectTopToBottom([
      ['"Push notifications on this device"', app.heading('settings.pushHeader')],
      ['"...Turning it on sets no reminder by itself..."', page.getByText(exactly('settings.pushCopy'))],
      ['Enable push', enable],
      ['the reliability line', page.getByText(exactly('reminders.reliability'))],
      ['Tips for Android phones', tips],
    ])
    await expect(enable).toBeEnabled()
    await expect(page.getByText(exactly('settings.pushDenied'))).toHaveCount(0)
    await expect(page.locator('details').filter({ has: tips })).toHaveJSProperty('open', false)
    expect(pushRequests, 'requests to the push API').toEqual([])
  })
})

test('[E10] the privacy policy says what leaves the phone without an account', async ({ app, page }) => {
  await app.open()
  await app.openPrivacyPolicy()
  const noAccount = page.locator('section').filter({ has: app.heading('privacy.anonymousHeader') })
  // Works without an account; the server signs the details and doesn't keep a copy.
  await expect(noAccount.getByText(exactly('privacy.anonymousIntro'))).toBeVisible()
  // What goes to the AI with each scan: the photo, its location, the saved permit types.
  await expect(noAccount.getByText(exactly('privacy.anonymousAnthropic'))).toBeVisible()
  // And the app's language, in the same item (audit F4).
  await expect(noAccount.getByText(exactly('privacy.anonymousScanLanguage'))).toBeVisible()
  await expect(
    noAccount.getByRole('listitem').filter({ has: page.getByText(exactly('privacy.anonymousScanLanguage')) }),
  ).toContainText(t('privacy.anonymousAnthropic').replace(/<\/?strong>/g, ''))
  // Notice photos.
  await expect(noAccount.getByText(exactly('privacy.anonymousFineNotice'))).toBeVisible()
  // Weekly push reminders, kept only while they're on.
  await expect(noAccount.getByText(exactly('privacy.anonymousWeeklyPush'))).toBeVisible()
})

// ─── F. Reading signs ─────────────────────────────────────────────────────

test('[F1][F2] a partly covered sign keeps the strictest answer under an unclear-sign banner, and Scan another sign saves nothing', async ({ app, page }) => {
  await app.open()
  const answer = nextSignAnswer(page)
  expect(await app.scanSign(photos.sign2pThumb, { recording: 'ef-sign-2p-thumb' })).toBe('result')
  const read = await answer
  // F1 needs the AI to find the sign hard to read (its tip: cover more and try again).
  expect(['partially_obscured', 'contradictory'], `the AI called the sign "${read.sign_status}"`).toContain(read.sign_status)
  const issues = read.sign_issues ?? []
  expect(issues.length, 'the AI said what it couldn\'t read').toBeGreaterThan(0)

  // The answer card still answers.
  await expect(app.verdict()).toBeVisible()
  const titleKey = read.sign_status === 'contradictory' ? 'unclearSign.contradictoryTitle' : 'unclearSign.obscuredTitle'
  // Where the strictest reading still lets the car park, with nothing else to say (no permit, no paying), the
  // card says the reading is unsure (audit F6): "You can probably park here", the time as "Probably until ...",
  // why, and a line to check the sign. The recorded read is that; a live read may say "Don't park here".
  if (read.can_park_now && !read.requires_ticket && !read.requires_disabled_permit && !read.is_permit_zone) {
    expect((await app.answer()).state).toBe('unsure')
    await expect(app.verdict()).toHaveText(exactly('result.answer.probably'))
    const card = app.answerCard()
    await expect(card.getByText(exactly(titleKey))).toBeVisible()
    if (read.until) {
      await expect(card.getByText(exactly('result.answer.probablyUntil'))).toBeVisible()
      await expect(card.getByText(exactly('result.answer.checkEndTime'))).toBeVisible()
    } else {
      await expect(card.getByText(exactly('result.answer.checkSign'))).toBeVisible()
    }
  }

  // The banner: the strictest-reading line, the AI's notes as bullets, then the record line. The notes read as the AI
  // wrote them, with an em-dash pause as a comma (the recorded note has one). Where the reading lets the car park,
  // the card has just said why it is unsure, so the banner doesn't say it again: its one heading is "What the AI
  // noticed", hidden on screen, for a screen reader to reach the notes by. Over "Don't park here" (the card gives no
  // reason) the banner keeps its title.
  const reasonInCard = read.can_park_now === true
  const banner = page.getByRole('region', { name: exactly(reasonInCard ? 'unclearSign.notesLabel' : titleKey) })
  const notes = banner.getByRole('listitem')
  await expect(notes).toHaveText(issues.map(plainDashes))
  const heading = banner.getByRole('heading')
  await expect(heading).toHaveCount(1)
  if (reasonInCard) {
    await expect(page.getByText(exactly(titleKey)), 'the reason is said once, in the answer card').toHaveCount(1)
    await expect(app.answerCard().getByText(exactly(titleKey))).toBeVisible()
    await expect(heading).toHaveClass(/(?:^|\s)sr-only(?:\s|$)/)
  }
  const title: Array<readonly [string, typeof heading]> = reasonInCard ? [] : [['the banner title', heading]]
  const lastNote: Array<readonly [string, typeof notes]> = issues.length > 1 ? [['the last note', notes.last()]] : []
  await expectTopToBottom([
    ['the answer card', app.verdict()],
    ...title,
    ['"The answer above uses the most restrictive reading..."', banner.getByText(exactly('unclearSign.strictest'))],
    ['the first note', notes.first()],
    ...lastNote,
    ['"A sign that can\'t be read clearly is worth keeping a record of."', banner.getByText(exactly('unclearSign.worthRecording'))],
  ])

  // ON THE SIGN describes the sign only, never the AI's notes.
  const onTheSign = onTheSignCard(app)
  await expect(onTheSign).toBeVisible()
  for (const item of (read.observations ?? []).flatMap((group) => group.items)) await expect(onTheSign).toContainText(item)
  for (const issue of issues) await expect(onTheSign).not.toContainText(issue)

  // F2: Scan another sign, and nothing was saved.
  await app.tap('result.scanAnother')
  await expect(app.heading('scanner.header')).toBeVisible()
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  await expect(app.button('home.history')).toHaveCount(0)
})

test('[F3][F4][F5][F6] no readable sign: its screen, Retake photo, and Log without a sign saves Record N', async ({ app, page }) => {
  // The plan's second browser: signed out, nothing in Settings. Every test's device starts that way.
  await app.open()
  const firstRead = nextSignAnswer(page)
  expect(await app.scanSign(photos.noSign, { recording: 'ef-no-sign-fence' })).toBe('noReadableSign')
  const read = await firstRead
  expect(['missing', 'not_a_parking_sign']).toContain(read.sign_status)

  // F3: no answer, the general road rules line, the photo, maybe the AI's notes above it, and two buttons.
  await expect(app.heading('unclearSign.noSignTitle')).toBeVisible()
  await expect(app.verdict()).toHaveCount(0)
  await expect(page.getByText(exactly('unclearSign.noSignBody'))).toBeVisible()
  const photo = page.getByRole('img', { name: exactly('unclearSign.photoAlt') })
  const aiNotes = read.sign_issues ?? []
  const notesCard = page.locator('section').filter({ has: page.getByText(exactly('unclearSign.notesLabel')) })
  if (aiNotes.length > 0) {
    await expect(notesCard.getByRole('listitem')).toHaveText(aiNotes.map(plainDashes))
    await expectTopToBottom([
      ['"What the AI noticed"', notesCard],
      ['the photo', photo],
    ])
  } else {
    await expect(notesCard).toHaveCount(0)
  }
  await expectTopToBottom([
    ['the photo', photo],
    ['Retake photo', app.button('unclearSign.retake')],
    ['Log without a sign', app.button('unclearSign.logWithoutSign')],
  ])

  // F4: Retake photo goes back to Scan; the same photo again lands on the same screen.
  await app.tap('unclearSign.retake')
  await expect(app.heading('scanner.header')).toBeVisible()
  const secondRead = nextSignAnswer(page)
  expect(await app.scanSign(photos.noSign, { recording: 'ef-no-sign-fence' })).toBe('noReadableSign')
  await secondRead

  // F5: Log without a sign.
  await app.tap('unclearSign.logWithoutSign')
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await expect(page.getByText(exactly('unclearSign.loggerIntro'))).toBeVisible()
  await expect(page.getByText(exactly('unclearSign.loggerBanner'))).toBeVisible()
  await expect(page.getByText(exactly('unclearSign.photoCaption'))).toBeVisible()

  // F6: wait for the location, Save record. This is Record N.
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  await app.autoDismissBackupPrompt(false)
  // The server's signing limit (30 a minute per IP address) can hold the first call back: up to 3 minutes,
  // nudging ParkProof's signing sweep (app.nudgingSigning).
  const signed = page.waitForResponse(
    (response) => response.url().includes('/sign-session') && response.request().method() === 'POST' && response.ok(),
    { timeout: 180_000 },
  )
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(exactly('unclearSign.remindIntro'))).toBeVisible()

  // No backup prompt on this screen, even once the record's photo is signed and the prompt is due...
  await app.nudgingSigning(signed)
  await page.waitForTimeout(1_500)
  await expect(app.backupPrompt()).toHaveCount(0)
  // ...which it is: Home shows it (G22a checks the box itself). Not now, never Sign in to back up.
  await app.tap('common.done')
  await expect(app.backupPrompt()).toBeVisible({ timeout: 20_000 })
  await app.backupPrompt().getByRole('button', { name: exactly('backupPrompt.dismiss') }).click()
  await expect(app.backupPrompt()).toHaveCount(0)
  expect(await app.waitForHome()).toBe('home')
})

test('[F7][F8][F9][F10][F11] a permit zone with a saved Area 25 permit: the standard answer, the permit block, the area match question, and Record P', async ({ app, page }) => {
  await app.open()
  // What E6 and E7 leave behind.
  await setUpSettings(app, { name: DRIVER_NAME, residentArea: PERMIT_AREA })

  const answer = nextSignAnswer(page)
  expect(await app.scanSign(photos.permitArea25, { recording: 'ef-permit-area-25-resident' })).toBe('result')
  const read = await answer
  // Photo 4 is a permit zone at all times, so its hours are always in force (P4).
  expect(read.is_permit_zone === true && read.can_park_now === true, 'the AI read a permit zone in force').toBe(true)

  // F7: the permit zone is the answer (audit F1): "Permit Area 25 holders only", and the answer card labels
  // its two answers with whom each is for (audit F2), where it used to say STANDARD ANSWER: "Without a permit:
  // Don't park here", "With your permit, Resident parking permit, Area 25: You can park here".
  const { canPark, state, verdict } = await app.answer()
  expect(canPark).toBe(true)
  expect(state).toBe('condition')
  expect(verdict).toMatch(
    read.permit_area ? exactly('result.answer.permitAreaOnly', { area: read.permit_area }) : exactly('result.answer.permitHoldersOnly'),
  )
  const card = app.answerCard()
  await expectTopToBottom([
    ['the headline', app.verdict()],
    ['"Without a permit"', card.getByText(exactly('result.answer.withoutPermit'))],
    ['"Don\'t park here"', card.getByText(exactly('result.cantPark'))],
    ['"With your permit"', card.getByText(exactly('result.permit.kicker'))],
    ['the saved permit and its area', card.getByText(`${t('prefs.permitType.resident')} · ${PERMIT_AREA}`, { exact: true })],
    ['"You can park here"', card.getByText(exactly('result.canPark'))],
  ])
  await expect(page.getByText(exactly('result.permit.standardKicker'))).toHaveCount(0)
  // A permit zone at all times gives no leave-by time, so none shows.
  if (!read.until) await expect(card.getByText(containing('result.until'))).toHaveCount(0)

  // The With your permit block: the sign's own words for the permit, under the answer card.
  const exception = printedException(read, 'resident')
  const withPermit = page.getByRole('region', { name: exactly('prefs.permitType.resident') })
  if (exception) {
    await expectTopToBottom([
      ['the answer card', card],
      ['the With your permit block', withPermit],
    ])
    await expect(withPermit.getByText(exactly('result.permit.kicker'))).toBeVisible()
    await expect(withPermit.getByText(exactly('result.permit.signPrints'))).toBeVisible()
    if (exception.text) await expect(withPermit).toContainText(exception.text)
    await expect(withPermit.getByText(exactly('result.permit.checkConditions'))).toBeVisible()
    // The permit zone's question is in the answer card, not in this block.
    await expect(withPermit.getByRole('radio')).toHaveCount(0)
  } else {
    await expect(withPermit).toHaveCount(0)
  }

  // In the answer card, under the two answers: the zone's copy (its PERMIT ZONE kicker is the headline now),
  // the area match line, and a question nobody has answered.
  await expect(card.getByText(exactly('result.permitZone.kicker'))).toHaveCount(0)
  await expect(card.getByText(exactly('result.permit.areaMatch', { area: PERMIT_AREA }))).toBeVisible()
  const question = card.getByRole('group', { name: exactly('result.permit.forThisCarQuestion') })
  const yes = question.getByRole('radio', { name: exactly('common.yes') })
  const no = question.getByRole('radio', { name: exactly('common.no') })
  await expect(yes).not.toBeChecked()
  await expect(no).not.toBeChecked()
  // With the areas matching, the zone's own tick box isn't asked for.
  const zoneTick = card.getByRole('checkbox', { name: exactly('result.permitZone.ackWithArea', { area: '25' }) })
  await expect(zoneTick).toHaveCount(0)
  await expect(resultSaveButton(page, 'result.logCtaBlockedPermitZone')).toBeDisabled()

  // F8: No. A fresh unticked box for another valid permit, left alone; Save stays blocked. The answer card
  // stops saying "With your permit: You can park here" and says not to park without a permit.
  await question.getByText(exactly('common.no')).click()
  await expect(no).toBeChecked()
  await expect(question.getByRole('alert')).toHaveText(exactly('result.permit.forThisCarNo'))
  await expect(card.getByText(exactly('result.answer.noPermitDontPark'))).toBeVisible()
  await expect(card.getByText(exactly('result.canPark'))).toHaveCount(0)
  await expect(zoneTick).toBeVisible()
  await expect(zoneTick).not.toBeChecked()
  await expect(resultSaveButton(page, 'result.logCtaBlockedPermitZone')).toBeDisabled()

  // F9: Yes alone unlocks Save & remind me (the area match line is showing, so no tick box), and the card
  // says "You can park here" with the permit again.
  await question.getByText(exactly('common.yes')).click()
  await expect(yes).toBeChecked()
  await expect(card.getByText(exactly('result.canPark'))).toBeVisible()
  await expect(zoneTick).toHaveCount(0)
  await expect(resultSaveButton(page, 'result.logCta')).toBeEnabled()
  await resultSaveButton(page, 'result.logCta').click()
  await expect(app.heading('logger.header')).toBeVisible()

  // In the logger: Who's driving? closed, with the name from Settings beside it, and filled in when opened.
  const driver = page.getByRole('button', { name: startsWith('logger.driver.label') })
  await expect(driver).toHaveAttribute('aria-expanded', 'false')
  await expect(driver).toHaveAccessibleName(rowName('logger.driver.label', DRIVER_NAME))
  await driver.click()
  await expect(driver).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByLabel(exactly('logger.driver.label'))).toHaveValue(DRIVER_NAME)

  // The proof section is open, with its one button, and no type choice before a photo.
  await expect(page.getByRole('heading', { name: exactly('logger.proof.heading') })).toBeVisible()
  const proofButton = app.button('logger.proof.addMeterTicketOrPermit')
  await expect(proofButton).toBeVisible()
  const proofType = page.getByRole('group', { name: exactly('proof.typeLegend') })
  await expect(proofType).toHaveCount(0)

  // F10: the proof photo with the camera button; only now the type choice, Permit displayed picked.
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
  await takeCameraPhoto(proofButton, photos.car)
  await expect(proofType).toBeVisible()
  await expect(proofType.getByRole('radio', { name: exactly('complianceType.permitDisplayed') })).toBeChecked()
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
  await app.doneWithReminders()

  // F11: Record P (no expiry, so it's in History rather than on Home's card).
  await app.openHistory()
  await expect(historyRows(page)).toHaveCount(1)
  await historyRows(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  const proofPhotos = page.getByRole('img', { name: exactly('chain.photoRole.compliance') })
  await expect(proofPhotos).toHaveCount(1)
  await expect(page.getByText(containing('evidence.complianceDescribed', { type: t('complianceType.permitDisplayed') }))).toBeVisible()

  await app.tap('evidence.addMeterTicketOrPermit')
  const sheet = page.getByRole('dialog', { name: exactly('evidence.addMeterTicketOrPermit') })
  await expect(sheet).toBeVisible()
  await takeCameraPhoto(sheet.getByRole('button', { name: exactly('scanner.takePhoto') }), photos.car)
  const sheetType = sheet.getByRole('group', { name: exactly('proof.typeLegend') })
  await expect(sheetType).toBeVisible()
  await expect(sheetType.getByRole('radio', { name: exactly('complianceType.permitDisplayed') })).toBeChecked()
  // Cancel adds nothing.
  await sheet.getByRole('button', { name: exactly('common.cancel') }).click()
  await expect(sheet).toHaveCount(0)
  await expect(proofPhotos).toHaveCount(1)
})

test('[F12][F13][F14][F15][F17][F18] a weekly restriction: the hint, Record W, its weekly reminder from the sign, and Home with records', async ({ app, page, context }) => {
  const pushRequests = watchPushRequests(context)
  await app.open()
  // E7's permit: F12 checks the "may allow more time" line against it.
  await setUpSettings(app, { residentArea: PERMIT_AREA })

  const answer = nextSignAnswer(page)
  expect(await app.scanSign(photos.clearway, { recording: 'ef-clearway-resident' })).toBe('result')
  const read = await answer
  const weekly = read.recurring_restrictions ?? []
  expect(weekly.length, 'the AI read a weekly restriction').toBeGreaterThan(0)

  // F12: the hint. With "You can park here" and an "Until ..." time, the permit's "may allow more time" line,
  // but not on a sign with a restriction no permit lets a car stay into, as this one is: the time is the
  // clearway's start, and no permit gives more time there (the UI review and the delta review, Dec 2026). The
  // same kinds and words as showsMayAllowMore in src/lib/permit-answer.ts.
  await expect(page.getByText(exactly('result.weeklyRestrictionHint'))).toBeVisible()
  const { canPark } = await app.answer()
  const untilShown = await page.getByText(exactly('result.until')).isVisible()
  const noPermitWords =
    /\b(?:clearway|no (?:stopping|standing|parking)|tow[ -]?away|(?:loading|bus|taxi|truck|mail|works?) zone|(?:bus|transit) lane|street (?:sweeping|cleaning))\b/i
  const noPermitTime =
    weekly.some(
      (r) => r.kind === 'clearway' || r.kind === 'no_stopping' || r.kind === 'street_cleaning' || noPermitWords.test(r.label ?? ''),
    ) || noPermitWords.test(read.rules ?? '')
  const mayAllowMore = page.getByText(
    anyOf(exactly('result.permit.mayAllowMore', { state: t('prefs.state.VIC') }), exactly('result.permit.mayAllowMoreNoState')),
  )
  if (canPark && untilShown && !noPermitTime) await expect(mayAllowMore).toBeVisible()
  else await expect(mayAllowMore).toHaveCount(0)

  // F13: Save & remind me (or Log it anyway), no photos, Save record. This is Record W.
  await app.saveRecord()
  const offer = page.locator('section').filter({ has: app.heading('recurring.offer.heading') })
  await expect(offer.getByText(exactly('recurring.offer.body'))).toBeVisible()
  // What and when, from the sign: a clearway, every week, Monday to Friday, 7 to 9 am.
  const clearwayHours = t('recurring.summary', {
    schedule: t('recurring.schedule.weekly', {
      days: t('recurring.dayRange', { from: t('recurring.days.MO'), to: t('recurring.days.FR') }),
    }),
    range: t('recurring.timeRange', { start: '7', end: '9 am' }),
  })
  await expect(offer.getByText(exactly('recurring.offer.line', { summary: clearwayHours }))).toBeVisible()
  const remindWeekly = offer.getByRole('button', { name: exactly('recurring.offer.cta') })
  await expect(remindWeekly).toBeVisible()

  // F14: the sheet, with the sign photo and the editor filled in from the sign.
  await remindWeekly.click()
  const sheet = page.getByRole('dialog', { name: exactly('recurring.sheet.title') })
  await expect(sheet.getByRole('img', { name: exactly('session.signPhotoAlt') })).toBeVisible()
  await expect(sheet.getByText(exactly('recurring.sheet.check'))).toBeVisible()
  // F15's comparison with photo 5: Clearway, 7 to 9 am, Monday to Friday.
  await expect(sheet.getByRole('radio', { name: exactly('recurring.kind.clearway') })).toBeChecked()
  for (const day of WEEKDAYS) await expect(sheet.getByRole('checkbox', { name: exactly(`recurring.days.${day}`) })).toBeChecked()
  for (const day of WEEKEND) await expect(sheet.getByRole('checkbox', { name: exactly(`recurring.days.${day}`) })).not.toBeChecked()
  await expect(sheet.getByLabel(exactly('recurring.field.start'))).toHaveValue('07:00')
  await expect(sheet.getByLabel(exactly('recurring.field.end'))).toHaveValue('09:00')
  const signSays = weekly[0].exceptions_text ?? ''
  if (signSays) await expect(sheet.getByText(exactly('recurring.sheet.signSays', { text: signSays }))).toBeVisible()
  else await expect(sheet.getByText(containing('recurring.sheet.signSays'))).toHaveCount(0)

  // F15: Save. The sheet closes and the offer says it's saved, with Add to calendar in place of the button.
  await sheet.getByRole('button', { name: exactly('common.save') }).click()
  await expect(sheet).toHaveCount(0)
  await expect(offer.getByText(exactly('recurring.saved'))).toBeVisible()
  await expect(offer.getByRole('button', { name: containing('recurring.calendar') })).toBeVisible()
  await expect(remindWeekly).toHaveCount(0)

  // F17: Done, and Home with records, top to bottom.
  await app.doneWithReminders()
  expect(await app.waitForHome()).toBe('home')
  const historyRow = app.button('home.history')
  const weeklyRow = app.button('recurring.homeRow')
  const settingsRow = app.button('home.settings')
  await expectTopToBottom([
    ['the active card', app.activeCard()],
    ['Scan another sign', app.button('home.scanAnother')],
    ['History', historyRow],
    ['Street sweeping and weekly reminders', weeklyRow],
    ['Settings', settingsRow],
    ['Got a fine? Start here', app.button('home.fineStart')],
  ])
  await expect(app.activeCard()).toHaveCount(1)
  await expect(page.getByText(exactly('active.morePill'))).toHaveCount(0)
  await expect(app.button('home.scanCta')).toHaveCount(0)
  await expect(historyRow).toHaveAccessibleName(rowName('home.history', t('home.historyCount', { count: 1 })))
  await expect(weeklyRow).toHaveAccessibleName(rowName('recurring.homeRow', t('recurring.homeCount', { count: 1 })))
  await expect(settingsRow).toHaveAccessibleName(rowName('home.settings', t('home.settingsSignIn')))
  await expect(page.getByText(containing('home.startWorkday'))).toHaveCount(0)
  for (const step of ['translate', 'log', 'remind']) await expect(page.getByText(containing(`home.steps.${step}`))).toHaveCount(0)

  // F18: History, a record from it, and Weekly reminders, each back button tapped once (tapOnce, as in E3).
  await historyRow.click()
  await expect(app.heading('history.header')).toBeVisible()
  await expectBackButton(app, 'History', 'common.backToHome')
  await historyRows(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await expectBackButton(app, 'A record from History', 'common.backToHistory')
  await tapOnce(page, app.backButton(), "the record's back button")
  await expect(app.heading('history.header')).toBeVisible({ timeout: 5_000 })
  await tapOnce(page, app.backButton(), "History's back button")
  expect(await app.waitForHome(5_000)).toBe('home')

  await weeklyRow.click()
  await expect(app.heading('recurring.title')).toBeVisible()
  await expectBackButton(app, 'Weekly reminders', 'common.backToHome')
  await tapOnce(page, app.backButton(), "Weekly reminders' back button")
  expect(await app.waitForHome(5_000)).toBe('home')

  // The weekly reminder never went to the push API: notifications aren't allowed here.
  expect(pushRequests, 'requests to the push API').toEqual([])
})

test('[F16][E8] an accessible bay with a saved accessible permit: the holder question, No, then the permit deleted', async ({ app, page, newDevice }, testInfo) => {
  // No fixture shows an accessible bay, so its sign is drawn on a second (guarded) window the size of a phone photo.
  const easel = await newDevice({ viewport: { width: 900, height: 1200 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false })
  const sign = await drawAccessibleBaySign(easel.page, testInfo.outputPath('accessible-bay-sign.jpg'))

  await app.open()
  // E8's optional branch: the accessible permit kept for F16, beside E7's resident permit.
  await setUpSettings(app, { residentArea: PERMIT_AREA, accessible: true })

  const answer = nextSignAnswer(page)
  expect(await app.scanSign(sign, { recording: 'ef-accessible-bay-permits' })).toBe('result')
  const read = await answer
  expect(read.requires_disabled_permit === true && read.can_park_now === true, 'the AI read an accessible bay').toBe(true)

  // The accessible bay is the answer (audit F1), labelled answers in place of the standard answer (audit F2),
  // and no leave-by time for a bay that is accessible only at all times.
  const { canPark, state, verdict } = await app.answer()
  expect(canPark).toBe(true)
  expect(state).toBe('condition')
  expect(verdict).toMatch(exactly('result.answer.accessibleOnly'))
  const card = app.answerCard()
  await expectTopToBottom([
    ['the headline', app.verdict()],
    ['"Without a permit"', card.getByText(exactly('result.answer.withoutPermit'))],
    ['"Don\'t park here"', card.getByText(exactly('result.cantPark'))],
    ['"With your permit"', card.getByText(exactly('result.permit.kicker'))],
    ['the saved permit', card.getByText(exactly('prefs.permitType.accessible'))],
    ['"You can park here"', card.getByText(exactly('result.canPark'))],
  ])
  if (!read.until) await expect(card.getByText(containing('result.until'))).toHaveCount(0)
  // The holder question in the answer card, unanswered.
  const question = card.getByRole('group', { name: exactly('result.permit.accessibleHolderQuestion') })
  await expect(question).toBeVisible()
  await expect(question.getByRole('radio', { name: exactly('common.yes') })).not.toBeChecked()
  await expect(question.getByRole('radio', { name: exactly('common.no') })).not.toBeChecked()
  await expect(resultSaveButton(page, 'result.logCtaBlockedPermit')).toBeDisabled()

  // No: the permit can't be used here, the card says not to park without a permit, and Save stays blocked.
  await question.getByText(exactly('common.no')).click()
  await expect(question.getByRole('alert')).toHaveText(exactly('result.permit.accessibleNo'))
  await expect(card.getByText(exactly('result.answer.noPermitDontPark'))).toBeVisible()
  await expect(card.getByText(exactly('result.canPark'))).toHaveCount(0)
  await expect(resultSaveButton(page, 'result.logCtaBlockedPermit')).toBeDisabled()

  // Then E8's delete, in Settings: the accessible permit goes, the resident one stays.
  await app.tap('result.scanAnother')
  await expect(app.heading('scanner.header')).toBeVisible()
  await app.openSettings()
  await deletePermitButton(page, 'accessible').click()
  await expect(permitRow(page, 'accessible')).toHaveCount(0)
  await expect(permitRow(page, 'resident')).toContainText(t('prefs.permitArea', { area: PERMIT_AREA }))
})
