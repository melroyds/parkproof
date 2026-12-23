// The iPhone tab (plan session "iphone"), on an emulated iPhone 15 Pro: its
// screen, user agent and touch, in Chromium. ParkProof decides its iPhone
// behaviour from the user agent and from navigator.standalone, so the two
// ways an iPhone runs ParkProof are emulated:
//   - the Home Screen app (IP1, IP2, IP5, IP8, IP9, IP10): standalone, full
//     screen (393 x 852), with the iPhone 15 Pro's safe areas (59 px status
//     bar, 34 px home indicator) set in the browser, so the app shell's
//     padding is the real one;
//   - a Safari tab (IP11, IP12): not standalone, with no Notification or
//     PushManager, as in Safari on iOS.
// Each test makes its own records: "Record M" is rebuilt where a step
// needs it (a no-sign record, Front and Rear condition photos from the
// camera, the damage note, and for IP8 and IP9 a payment confirmation
// from the photo library). No AI is called: every record here is a
// no-sign record. Saving signs live, and the live API signs at most 30
// parts a minute from one address, so the waits for signed parts nudge
// ParkProof's own retry when a part is refused for a while
// (waitForSignedPartsPatiently). IP10 adds its reminder through
// ParkProof's own link to the weekly reminders screen (a fresh device has
// no Home row for it yet), then goes on from Home's row.
//
// Left for a person, on the real iPhone:
// - IP1 on the old version: whether the iPhone really updates.
// - IP2: that iOS opens the camera with no library option (here: the
//   inputs ask for the camera with capture="environment", and no library
//   button is offered).
// - IP3, IP7 and IP13: push reminders (Remind me in the Home Screen app,
//   Reconnect, a reminder arriving with ParkProof closed). They need a real
//   push subscription, which the suite must never make.
// - IP4 (the status bar colour) and IP5's "even in bright light", and the
//   Account screen in IP5 (it opens only when signed in).
// - IP6: records from the field test, on the real phone.
// - IP9 and IP10 in iOS itself: the PDF preview or Files, and Calendar's
//   Add All. Here the downloaded files themselves are read.
// - IP11 and IP12 in Safari itself (WebKit): here Chromium plays Safari.
import { test, expect, photos, download, t, exactly, containing } from '../support/test'
import { escapeRegExp } from '../support/labels'
import type { Locator, Page } from '@playwright/test'
import {
  DAMAGE_NOTE,
  HOME_SCREEN_VIEWPORT,
  IOS_HINT_DISMISSED_KEY,
  SAFE_AREA,
  allowFakeUpdate,
  angleButton,
  armFakeUpdate,
  asHomeScreenApp,
  asSafariTab,
  boxOf,
  chooseDays,
  colours,
  contrastRatio,
  controlsInBottomInset,
  coveredControls,
  dayAfter,
  expectBelow,
  expectDeletionSentenceAfterDelete,
  expectReload,
  expectStaysAway,
  fixedLayers,
  hhmm,
  icsText,
  icsValues,
  iosInstallCard,
  makeRecordM,
  melbourneNow,
  movesWithPage,
  noSignHistoryRow,
  openConditionSection,
  openProofSheet,
  parseIcs,
  pdfText,
  pickWith,
  positionedAncestors,
  quickNoSignRecord,
  recordStatusTexts,
  saveLoggedRecord,
  scrollToBottom,
  scrollToTop,
  shellPadding,
  squash,
  startNoSignRecord,
  statusTexts,
  stored,
  takeWithCamera,
  tapOnce,
  tileStatus,
  updateCard,
  waitForServiceWorker,
  waitForSignedPartsPatiently,
} from '../support/area-fixes'
import { waitForRecordsSigned } from '../support/area-gh'

/** The em-dash, which ParkProof's own text never uses (copy rules). Written as an escape: no em-dashes in code either. */
const EM_DASH = '\u2014'

/** The back buttons' sage on the vault (BackButton.tsx: #A9CFBE). */
const SAGE = 'rgb(169, 207, 190)'

/** Note something worth a look in the report without failing the test. */
function note(description: string): void {
  test.info().annotations.push({ type: 'note', description })
}

// ─── In the Home Screen app ────────────────────────────────────────────────

test.describe('the Home Screen app', () => {
  test.use({ viewport: HOME_SCREEN_VIEWPORT })

  test.beforeEach(async ({ context, page }) => {
    await asHomeScreenApp(context, page)
  })

  test('[IP1] a new version shows as a card on Home, Refresh loads it, and the privacy policy has the deletion sentence after Delete', async ({
    app,
    page,
    context,
  }) => {
    await allowFakeUpdate(context)
    expect(await app.open()).toBe('welcome')
    expect(await shellPadding(page), "the Home Screen app's safe areas are in effect").toEqual({
      top: SAFE_AREA.top,
      bottom: SAFE_AREA.bottom,
    })
    // The Home Screen app never offers Safari's add-to-Home-Screen card.
    await expectStaysAway(page, iosInstallCard(page).title, 'no add-to-Home-Screen card in the Home Screen app')
    await waitForServiceWorker(page)

    // A new version installed while ParkProof was open: a card on Home, under Got a fine? Start here.
    await armFakeUpdate(page)
    await page.reload()
    expect(await app.waitForHome()).toBe('welcome')
    const card = updateCard(page)
    await expect(card.title).toBeVisible()
    await expectBelow(app.button('home.fineStart'), 'Got a fine? Start here', card.card, 'the "New version available" card')
    expect(await positionedAncestors(card.card), 'a card in the page, not the old floating pill').toEqual([])
    await expectReload(page, () => card.refresh.click())
    expect(await app.waitForHome()).toBe('welcome')
    await expectStaysAway(page, card.title, 'no card after the Refresh')

    // Settings, Open privacy policy: the sentence only the new version has, just after Delete.
    await app.openPrivacyPolicy()
    await expectDeletionSentenceAfterDelete(page)
  })

  test("[IP2] Record M: the condition grid asks for the camera only, each tile saves on the phone, and the record saves", async ({
    app,
    page,
  }) => {
    expect(await app.open()).toBe('welcome')
    // Scan, No sign here, Skip: just save GPS + time. No car photo.
    await startNoSignRecord(app)
    await recordStatusTexts(page)
    const section = await openConditionSection(app)

    // Camera only: five tiles, each input asks for the rear camera, and no library button anywhere in the grid.
    for (const angle of ['front', 'rear', 'left', 'right', 'detail']) {
      await expect(angleButton(section, `photoGrid.${angle}`)).toBeVisible()
    }
    const inputs = section.locator('input[type="file"]')
    await expect(inputs).toHaveCount(5)
    for (const input of await inputs.all()) await expect(input).toHaveAttribute('capture', 'environment')
    await expect(section.getByRole('button', { name: /library|photos/i })).toHaveCount(0)
    // Under the grid, the line about what a signed photo shows.
    const signedNote = section.getByText(exactly('photoGrid.signedNote'))
    await expect(signedNote).toBeVisible()
    await expectBelow(angleButton(section, 'photoGrid.detail'), 'the Close-up tile', signedNote, 'the signed-photo line')

    // Front, then Rear: the camera opens (capture="environment"), then each tile says Saving photo… and Saved on your phone.
    for (const [angle, photo] of [
      ['photoGrid.front', photos.conditionFront],
      ['photoGrid.rear', photos.conditionRear],
    ] as const) {
      const ask = await takeWithCamera(page, angleButton(section, angle), photo)
      expect(ask, `${t(angle)} opens the camera straight away`).toEqual({ capture: 'environment', accept: 'image/*', multiple: false })
      await expect(tileStatus(section, angle)).toHaveText(exactly('photoGrid.saved'))
    }
    const seen = await statusTexts(page)
    const saving = seen.indexOf(t('photoGrid.saving'))
    expect(saving, `"Saving photo…" showed (status lines seen: ${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(0)
    expect(seen.lastIndexOf(t('photoGrid.saved')), '"Saved on your phone" came after it').toBeGreaterThan(saving)

    // The damage note, then Save record.
    await page.getByLabel(t('logger.condition.noteLabel'), { exact: true }).fill(DAMAGE_NOTE)
    await saveLoggedRecord(app)
    await app.doneWithReminders()

    // Record M: both photos from the camera (no library label), the note, and every part signed.
    await app.openActiveRecord()
    await waitForSignedPartsPatiently(app, 2)
    await expect(page.getByRole('heading', { name: exactly('evidence.group.parking') })).toBeVisible()
    for (const role of ['conditionFront', 'conditionRear']) {
      await expect(page.getByRole('img', { name: exactly(`chain.photoRole.${role}`) }).first()).toBeVisible()
    }
    await expect(page.getByText(DAMAGE_NOTE)).toBeVisible()
    await expect(app.text('evidence.library')).toHaveCount(0)
  })

  test('[IP5] every back button says where it goes, is at least 44 px, sits below the clock and works on the first tap', async ({
    app,
    page,
  }) => {
    expect(await app.open()).toBe('welcome')
    expect(await shellPadding(page), "the Home Screen app's safe areas are in effect").toEqual({
      top: SAFE_AREA.top,
      bottom: SAFE_AREA.bottom,
    })
    // History and an old record need a record; the weekly reminders row comes with it.
    await quickNoSignRecord(app)
    // An old record is signed. One still being signed grows by about 480 px
    // when the signature arrives, which on a slow line is after the check has
    // scrolled to its bottom (seen on 23 Dec 2026).
    await waitForRecordsSigned(page)
    expect(await app.waitForHome()).toBe('home')
    await expectClearOfHomeBar(page, 'Home')

    const home = app.button('home.settings')
    const visits: Array<{ screen: string; open: () => Promise<void>; heading: Locator; label: string; landsOn: Locator }> = [
      { screen: 'History', open: () => app.tap('home.history'), heading: app.heading('history.header'), label: 'common.backToHome', landsOn: home },
      {
        screen: 'an old record',
        open: async () => {
          await app.tap('home.history')
          await noSignHistoryRow(page).first().click()
        },
        heading: app.heading('session.header'),
        label: 'common.backToHistory',
        landsOn: app.heading('history.header'),
      },
      { screen: 'Scan', open: () => app.openScanner(), heading: app.heading('scanner.header'), label: 'common.back', landsOn: home },
      { screen: 'Settings', open: () => app.tap('home.settings'), heading: app.heading('prefs.header'), label: 'common.back', landsOn: home },
      {
        screen: 'Weekly reminders',
        open: () => app.tap('recurring.homeRow'),
        heading: app.heading('recurring.title'),
        label: 'common.backToHome',
        landsOn: home,
      },
      { screen: 'Got a fine?', open: () => app.tap('home.fineStart'), heading: app.heading('notice.title'), label: 'common.backToHome', landsOn: home },
      {
        screen: 'Privacy',
        open: async () => {
          await app.tap('home.settings')
          await app.tap('prefs.privacyCta')
        },
        heading: app.heading('privacy.header'),
        label: 'common.back',
        landsOn: app.heading('prefs.header'),
      },
    ]

    for (const visit of visits) {
      await test.step(`${visit.screen}: "${t(visit.label)}"`, async () => {
        await app.goHome()
        await visit.open()
        await expect(visit.heading).toBeVisible()
        const openedAt = await page.evaluate(() => window.scrollY)
        if (openedAt > 0) note(`${visit.screen} opened scrolled down by ${Math.round(openedAt)} px, so its back button started off screen.`)

        // Buttons at the bottom of the screen clear the home indicator.
        await expectClearOfHomeBar(page, visit.screen)

        // The back button, at the top of the screen.
        await scrollToTop(page)
        const back = app.backButton()
        await expect(back).toHaveAccessibleName(exactly(visit.label))
        const box = await boxOf(back, `${visit.screen}'s back button`)
        expect(box.height, `${visit.screen}'s back button is at least 44 px tall`).toBeGreaterThanOrEqual(44)
        expect(box.width, `${visit.screen}'s back button is at least 44 px wide`).toBeGreaterThanOrEqual(44)
        expect(box.y, `${visit.screen}'s back button sits fully below the status bar`).toBeGreaterThanOrEqual(SAFE_AREA.top)
        const { color, background } = await colours(back)
        expect(color, 'pale sage green').toBe(SAGE)
        expect(contrastRatio(color, background), `sage on ${background} reads clearly`).toBeGreaterThanOrEqual(4.5)

        // One tap, and it goes.
        await tapOnce(page, back, `${visit.screen}'s back button`)
        await expect(visit.landsOn, `one tap on ${visit.screen}'s back button`).toBeVisible({ timeout: 3_000 })
        await expect(visit.heading).toHaveCount(0)
      })
    }
  })

  test("[IP8] Record M's proof from the photo library: only Payment confirmation, already picked, and the library label on its signed part", async ({
    app,
    page,
  }) => {
    expect(await app.open()).toBe('welcome')
    await makeRecordM(app)

    // Add a photo of your ticket or permit, then "Paid in an app? ..." and a picture from the library.
    const sheet = await openProofSheet(app)
    const ask = await pickWith(page, sheet.getByRole('button', { name: exactly('proof.fromLibrary') }), photos.car)
    expect(ask.capture, 'the photo library, not the camera').toBeNull()
    await expect(sheet.getByRole('status')).toHaveText(exactly('photoGrid.saved'))

    // WHAT THE PHOTO SHOWS lists only Payment confirmation, already picked.
    await expect(sheet.getByRole('group', { name: exactly('proof.typeLegend') })).toBeVisible()
    await expect(sheet.getByRole('radio')).toHaveCount(1)
    await expect(sheet.getByRole('radio', { name: exactly('complianceType.paymentConfirmation') })).toBeChecked()

    // The sheet keeps its top and bottom clear of the notch and the home bar.
    const add = sheet.getByRole('button', { name: exactly('evidence.addToRecord') })
    const panel = sheet.locator('div').filter({ has: page.getByRole('heading', { name: exactly('evidence.addMeterTicketOrPermit') }) }).last()
    const panelBox = await boxOf(panel, 'the sheet')
    expect(panelBox.y, 'the sheet starts below the status bar').toBeGreaterThanOrEqual(SAFE_AREA.top)
    expect(panelBox.y + panelBox.height, 'the sheet ends above the home indicator').toBeLessThanOrEqual(
      HOME_SCREEN_VIEWPORT.height - SAFE_AREA.bottom,
    )
    for (const [what, control] of [
      ['its title', sheet.getByRole('heading', { name: exactly('evidence.addMeterTicketOrPermit') })],
      ['Add to record', add],
      ['Cancel', sheet.getByRole('button', { name: exactly('common.cancel') })],
    ] as const) {
      await control.scrollIntoViewIfNeeded()
      const box = await boxOf(control, what)
      expect(box.y, `${what} is below the status bar`).toBeGreaterThanOrEqual(SAFE_AREA.top)
      expect(box.y + box.height, `${what} is above the home indicator`).toBeLessThanOrEqual(HOME_SCREEN_VIEWPORT.height - SAFE_AREA.bottom)
    }

    // Add to record: a signed Proof of payment or permit part, with the library label.
    await add.click()
    await expect(sheet).toHaveCount(0)
    await waitForSignedPartsPatiently(app, 3)
    await expect(page.getByRole('heading', { name: exactly('evidence.group.compliance') })).toBeVisible()
    await expect(page.getByRole('img', { name: exactly('chain.photoRole.compliance') })).toBeVisible()
    // "Proof of payment or permit photo · Payment confirmation (as you described it)"
    await expect(
      page.getByText(containing('evidence.complianceDescribed', { type: t('complianceType.paymentConfirmation') })).first(),
    ).toBeVisible()
    await expect(app.text('evidence.library')).toBeVisible()
    await expect(app.text('evidence.library')).toHaveCount(1)
  })

  test("[IP9] Record M's PDF downloads, with the condition photos, the note, the proof and its library line, the Windows steps and the closing statement", async ({
    app,
    page,
  }) => {
    expect(await app.open()).toBe('welcome')
    await makeRecordM(app, { proof: true })

    const pdf = await download(page, () => app.button('session.exportAsPdf').click())
    expect(pdf.name).toMatch(/^parkproof-[0-9a-f]{8}\.pdf$/)
    const bytes = pdf.bytes()
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const text = pdfText(bytes)
    await test.info().attach('pdf-text.txt', { body: text, contentType: 'text/plain' })
    const has = (s: string, what: string) => expect(text, what).toContain(squash(s))

    // Sign rules for a no-sign record.
    has(t('pdf.evidence.field.signRules'), 'the Sign rules row')
    has(t('pdf.evidence.noSignRules'), 'no sign was read')
    // Car condition photos, and the damage the driver noted.
    has(t('pdf.evidence.field.conditionPhotos'), 'the Car condition photos row')
    has(t('pdf.evidence.value.conditionCounts', { parking: 2, returned: 0 }), 'two photos when parked, none on return')
    has(t('pdf.evidence.field.damageNote'), 'the Damage the driver noted row')
    has(t('pdf.evidence.value.noteWhenParked', { note: DAMAGE_NOTE }), 'the note')
    // The proof of payment, as the driver described it, and its photo's library line.
    has(t('pdf.evidence.field.proof'), 'the Proof of payment or permit row')
    has(t('pdf.evidence.value.complianceDescribed', { type: t('pdf.complianceType.paymentConfirmation') }), 'the proof type')
    has(t('pdf.photos.library'), 'the library line on the proof photo')
    // The Windows paragraph in the verify steps.
    has(t('pdf.signature.verifyWindows'), 'the Windows paragraph')
    expect(text).toContain('certutil -f -decode')
    expect(text).toContain('curl.exe')

    // The closing statement ends the record details, just before the signature pages.
    const statement = text.indexOf(squash(t('pdf.evidence.statement')))
    const signature = text.indexOf(squash(t('pdf.signature.title')))
    expect(statement, 'the closing statement').toBeGreaterThan(-1)
    expect(text).toContain('It is not a legal finding about what happened. The council or court decides that.')
    expect(signature, 'the Cryptographic signature pages').toBeGreaterThan(statement)
    expect(statement, 'after the record details').toBeGreaterThan(text.indexOf(squash(t('pdf.photos.library'))))

    // No em-dashes, and "Verified" only in the openssl step ('Expect "Verified OK"').
    expect(text, 'no em-dash anywhere in the PDF').not.toContain(EM_DASH)
    const outsideStep6 = text.split(squash(t('pdf.signature.verifyStep6'))).join(' ')
    expect(text).toContain(squash(t('pdf.signature.verifyStep6')))
    expect(outsideStep6, '"Verified" only inside the openssl step').not.toMatch(/verified/i)
  })

  test("[IP10] a weekly reminder for today, 15 minutes before, gives a calendar file that repeats every week on that day only", async ({
    app,
    page,
  }) => {
    // Home shows "Street sweeping and weekly reminders" once there's a record or a weekly reminder. This
    // device has neither, so the first reminder is added through ParkProof's own link to that screen (the
    // one a weekly reminder's notification opens), which saves making a record just for the row.
    await page.goto('/app/?recurring=open')
    await expect(app.heading('recurring.title')).toBeVisible()
    await app.tap('recurring.add')
    await expect(app.heading('recurring.editTitleNew')).toBeVisible()

    // Starts an hour from now and ends 30 minutes later, on that day (today, unless that's past midnight).
    const now = melbourneNow()
    const startsAt = melbourneNow(new Date(Date.now() + 60 * 60_000))
    const start = hhmm(startsAt.minutes)
    const end = hhmm(startsAt.minutes + 30)
    if (startsAt.date !== now.date) note(`Run late in the evening: the reminder starts tomorrow (${startsAt.weekday}) at ${start}.`)

    await page.getByLabel(t('recurring.field.label'), { exact: true }).fill('Test iPhone')
    await chooseDays(page, [startsAt.weekday])
    await page.getByLabel(t('recurring.field.start'), { exact: true }).fill(start)
    await page.getByLabel(t('recurring.field.end'), { exact: true }).fill(end)
    await page.getByRole('checkbox', { name: exactly('recurring.remind.evening') }).uncheck()
    const before = page.getByRole('checkbox', { name: exactly('recurring.remind.before') })
    if (!(await before.isChecked())) await before.check()
    await page.getByRole('combobox', { name: exactly('recurring.remind.before') }).selectOption('15')
    await page.getByRole('checkbox', { name: exactly('recurring.field.push') }).uncheck()
    await page.getByRole('button', { name: exactly('common.save') }).click()
    await expect(page.getByRole('status').filter({ hasText: exactly('recurring.saved') })).toBeVisible()
    await expect(page.getByText('Test iPhone', { exact: true })).toBeVisible()

    // From Home, as the plan goes: the row now says "1 set" and opens the list.
    await app.back()
    await app.waitForHome()
    await expect(app.button('recurring.homeRow')).toContainText(t('recurring.homeCount', { count: 1 }))
    await app.openWeeklyReminders()
    await expect(page.getByText('Test iPhone', { exact: true })).toBeVisible()

    // Add to calendar on its card (not Edit).
    const calendar = page.getByRole('button', { name: `${t('recurring.calendar')}: Test iPhone` })
    const file = await download(page, () => calendar.click())
    expect(file.name).toMatch(/^parkproof-weekly-[0-9a-f]{8}\.ics$/)
    await expect(page.getByText(exactly('recurring.calendarDone'))).toBeVisible()
    await test.info().attach('weekly.ics', { body: file.text(), contentType: 'text/calendar' })

    const events = parseIcs(file.text()).children.filter((c) => c.name === 'VEVENT')
    expect(events, 'one event').toHaveLength(1)
    const event = events[0]
    expect(icsValues(event, 'SUMMARY').map(icsText)).toEqual(['Test iPhone'])
    const day = startsAt.date.replace(/-/g, '')
    expect(icsValues(event, 'DTSTART'), 'today (or tomorrow, after 11 pm) at the start time, local time').toEqual([
      `${day}T${start.replace(':', '')}00`,
    ])
    const endDay = (end <= start ? dayAfter(startsAt.date) : startsAt.date).replace(/-/g, '')
    expect(icsValues(event, 'DTEND')).toEqual([`${endDay}T${end.replace(':', '')}00`])
    expect(icsValues(event, 'RRULE'), 'repeats every week on that day only').toEqual([`FREQ=WEEKLY;BYDAY=${startsAt.weekday}`])
    const alarms = event.children.filter((c) => c.name === 'VALARM')
    expect(alarms, 'one alert (the evening-before one is off)').toHaveLength(1)
    expect(icsValues(alarms[0], 'TRIGGER'), '15 minutes before').toEqual(['-PT15M'])
    const notes = icsText(icsValues(event, 'DESCRIPTION').join(''))
    expect(notes, 'the council line').toContain(t('recurring.councilNote'))
    expect(notes, 'the reliability line').toContain(t('reminders.reliability'))

    // Then delete the test reminder: Edit, Delete reminder, Delete.
    await page.getByRole('button', { name: `${t('common.edit')}: Test iPhone` }).click()
    await expect(app.heading('recurring.editTitle')).toBeVisible()
    await page.getByRole('button', { name: exactly('recurring.delete') }).click()
    await page.getByRole('button', { name: exactly('common.delete') }).click()
    await expect(app.heading('recurring.title')).toBeVisible()
    await expect(page.getByText('Test iPhone', { exact: true })).toHaveCount(0)
  })
})

// ─── In Safari ─────────────────────────────────────────────────────────────

test.describe('Safari', () => {
  test.beforeEach(async ({ context }) => {
    await asSafariTab(context)
  })

  test("[IP11] Safari's add-to-Home-Screen card sits in the page under Got a fine?, Got it removes it, and it stays gone after a reload", async ({
    app,
    page,
  }) => {
    // No records in Safari: Home is the welcome screen, and the card is further down.
    expect(await app.open()).toBe('welcome')
    const card = iosInstallCard(page)
    await expect(card.title).toBeVisible()
    await expect(card.body).toBeVisible()
    await expect(card.gotIt).toBeVisible()
    await expectBelow(app.button('home.fineStart'), 'Got a fine? Start here', card.card, 'the add-to-Home-Screen card')

    // It sits in the page and moves with it, and nothing floats over any button.
    expect(await positionedAncestors(card.card), 'the card is in the page, nothing fixed or sticky').toEqual([])
    const { scrolled, moved } = await movesWithPage(page, card.card)
    expect(Math.abs(scrolled), 'the page scrolled').toBeGreaterThan(40)
    expect(Math.abs(moved - scrolled), 'the card moved with the page').toBeLessThanOrEqual(1)
    expect(await fixedLayers(page), 'nothing floats over Home').toEqual([])
    for (const where of ['top', 'middle', 'bottom'] as const) {
      if (where === 'top') await scrollToTop(page)
      if (where === 'middle') await card.card.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      if (where === 'bottom') await scrollToBottom(page)
      expect(await coveredControls(page), `nothing covers a button (Home, ${where})`).toEqual([])
    }

    // Got it removes it at once.
    await card.gotIt.click()
    await expect(card.title).toHaveCount(0, { timeout: 1_000 })
    expect(await stored(page, IOS_HINT_DISMISSED_KEY), 'Got it is remembered in Safari').toBe('1')

    // After a reload it stays gone.
    await page.reload()
    expect(await app.waitForHome()).toBe('welcome')
    await expectStaysAway(page, card.title, 'the card stays gone after a reload')
  })

  test('[IP12] Safari: Remind me on a no-sign record says no reminder was set, and that reminders need the Home Screen', async ({
    app,
    page,
  }) => {
    const pushCalls: string[] = []
    page.on('request', (request) => {
      if (/\/push\//.test(new URL(request.url()).pathname)) pushCalls.push(`${request.method()} ${request.url()}`)
    })

    expect(await app.open()).toBe('welcome')
    // Check a parking sign, No sign here, Skip: just save GPS + time, no car photo, Save record.
    await startNoSignRecord(app)
    await saveLoggedRecord(app)

    // The reminder screen: 30 min · 1 hour · 2 hours · 4 hours · 8 hours, with 1 hour already picked.
    const chipLabels = [
      t('reminders.noSign.chipMin', { count: 30 }),
      t('reminders.noSign.chipHour', { count: 1 }),
      t('reminders.noSign.chipHour', { count: 2 }),
      t('reminders.noSign.chipHour', { count: 4 }),
      t('reminders.noSign.chipHour', { count: 8 }),
    ]
    const chips = page.getByRole('button', { name: new RegExp(`^(?:${chipLabels.map(escapeRegExp).join('|')})$`) })
    await expect(chips).toHaveText(chipLabels)
    for (const [i, label] of chipLabels.entries()) {
      await expect(chips.nth(i), `${label} ${i === 1 ? 'is' : "isn't"} picked`).toHaveAttribute('aria-pressed', String(i === 1))
    }

    // Remind me.
    await app.tap('reminders.remindMe.cta')
    const outcome = page.getByRole('status').filter({ hasText: containing('reminders.remindMe.notSet') })
    await expect(outcome).toBeVisible()
    await expect(outcome.locator('p')).toHaveText([t('reminders.remindMe.notSet'), t('reminders.remindMe.stepInstall')])
    // The reliability line, and no Android tips on an iPhone.
    await expect(page.getByText(exactly('reminders.reliability'))).toBeVisible()
    await expect(page.getByText(exactly('reminders.androidTips.summary'))).toHaveCount(0)
    expect(pushCalls, 'Safari never talks to the push service').toEqual([])

    // Then delete that Safari record: Done, open it (logged a minute ago, no photos), Delete record, OK.
    await app.doneWithReminders()
    await app.openActiveRecord()
    await expect(app.text('session.noSignLabel')).toBeVisible()
    // The confirm box: keep its words, then OK. Checked after the tap: a failed expect inside
    // the listener wouldn't fail the test.
    const confirms: string[] = []
    page.once('dialog', (dialog) => {
      confirms.push(dialog.message())
      void dialog.accept()
    })
    await app.tap('session.deleteSession')
    // Deleting leaves the record for History, now empty; Home is the welcome screen again.
    await expect(app.heading('history.header')).toBeVisible()
    expect(confirms, 'one confirm box, asking to delete the record').toEqual([t('session.deleteConfirm')])
    await expect(page.getByText(exactly('history.emptyTitle'))).toBeVisible()
    await app.back()
    expect(await app.waitForHome()).toBe('welcome')
    await expect(app.button('home.history')).toHaveCount(0)
  })
})

/** Scrolled to the bottom, nothing to tap reaches into the iPhone's home indicator. */
async function expectClearOfHomeBar(page: Page, screen: string): Promise<void> {
  await scrollToBottom(page)
  expect(await controlsInBottomInset(page, SAFE_AREA.bottom), `${screen}: buttons at the bottom clear the home indicator`).toEqual([])
}
