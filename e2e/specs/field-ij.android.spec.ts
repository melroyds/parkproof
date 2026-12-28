// The field test's sections I and J (plan session "field": the field
// tester's Android phone, with a second browser on the same phone playing
// someone else's phone), on the emulated Pixel 7:
//   I. Share where the car is, and hand it over
//   J. Leaving, and live sync
//
// Every test parks its own Record A from scratch. The stacked sign is read
// from the recording the harness already has (sign-translate/parking-sign),
// so no test here calls the AI; every part (arrival, details at parking,
// photos, handover, departure) is signed live by ParkProof's server. The
// plan's second browser is newDevice(): another emulated phone, empty and
// signed out, with its own safety guard. The phone's share menu and
// clipboard are stand-ins inside the page (installShareStub), so a link
// never reaches this computer's real clipboard, and Directions opens a
// stand-in map page (stubMaps), so nothing leaves for Google Maps.
//
// Left for a person, because they need an account, real push or a real phone:
// - J1 to J6 and J10 to J12: the second browser signs in to the driver's own
//   account as the live sync watcher, and Record S's push opens the app.
//   The suite never signs in and never subscribes to push.
// - J14: the weekly push with the phone locked and ParkProof closed.
// - J8's "Its reminder must never arrive now" (a push that doesn't come).
//   Here the record's Scheduled reminders block is checked gone.
// - I2 in a real share menu (Copy) and a notes app, I4 in a real maps app,
//   and J7's "clears the gesture bar": emulation draws no system bars and
//   has no share menu, notes app or maps app.
// - I5's Record N card ("No sign read"): Record N comes from F3 to F6,
//   which needs an AI read of photo 3. Here the second browser's own park
//   is logged with "No sign here? Just log my park", which reads no sign, so
//   its card says "No posted restrictions" instead. (I3 only needs the
//   second browser to have a park, for its Weekly reminders screen, and
//   this one does.)
// - "Test sweep 2" arriving during I (H5): a push.
import { test, expect, photos, t, exactly, startsWith, containing, download, verifyEvidence, fetchPublicKey, BASE_URL, APP_PATH, LANDMARK } from '../support/test'
import {
  SHARED_SCREEN_TITLE,
  DRIVER,
  NEXT_DRIVER,
  ZONE,
  addConditionPart,
  addPaymentProofPart,
  angleTile,
  chainPanel,
  decodeShareLink,
  departureSheet,
  detailRow,
  directionsLink,
  directionsUrl,
  evidenceGroup,
  expectNoDetails,
  expectSharedFacts,
  expectTopToBottom,
  handOver,
  handoverSheet,
  inZone,
  installShareStub,
  logNoSignPark,
  oneOf,
  onlyOwnRecord,
  parkAndSign,
  partsOf,
  pasteLink,
  saveDriverName,
  saveStatus,
  sameDayInZone,
  setShareMode,
  shareBanner,
  shareBundleIsValid,
  shareLink,
  shareSheet,
  shareState,
  sharedCopies,
  sharedHistoryRows,
  shortFingerprint,
  signedTimeOf,
  storedRecords,
  stubMaps,
  takePhoto,
  withDriver,
  withMiddleLetterChanged,
  withSignedLimitMoved,
  withVersion,
  waitUntilSigned,
  type StoredPhotoRef,
} from '../support/area-ij'

/** "This link has been changed since it was shared" or "This share link can't be read...": I8 takes either. */
const CHANGED_OR_UNREADABLE = oneOf('share.tampered', 'share.unreadable')

// ─── I. Share where the car is, and hand it over ─────────────────────────

test('[I1][I2] the share confirm comes first, from the Home card and from the record, and Share link hands over the link', async ({ app, page }) => {
  await installShareStub(page, 'share')
  await app.open()
  await saveDriverName(app, DRIVER)
  await parkAndSign(app)
  const record = await onlyOwnRecord(page)

  // I1: Home's main active card has a Share icon at its top right.
  await app.goHome()
  const card = app.activeCard()
  await expect(card).toHaveCount(1)
  const icon = page.getByRole('button', { name: exactly('share.action') })
  await expect(icon).toBeVisible()
  const cardBox = await card.boundingBox()
  const iconBox = await icon.boundingBox()
  if (!cardBox || !iconBox) throw new Error('The active card or its Share icon has no box on the page')
  expect(iconBox.x + iconBox.width / 2, 'the Share icon sits at the right of the card').toBeGreaterThan(cardBox.x + cardBox.width * 0.75)
  expect(iconBox.y + iconBox.height / 2, 'the Share icon sits at the top of the card').toBeLessThan(cardBox.y + cardBox.height * 0.4)

  // The icon asks before any link is made, and Cancel makes none.
  await icon.click()
  const sheet = shareSheet(page)
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('common.cancel') }).click()
  await expect(sheet).toBeHidden()
  expect((await shareState(page)).shared).toHaveLength(0)

  // I2: Record A's "Share where the car is" shows the same confirm; Share link gives the phone's
  // share menu the words "Where the car is parked, from ParkProof." and the link.
  await app.openActiveRecord()
  const shared = await shareLink(page, app.button('share.action'))
  expect(shared.text).toBe(t('share.shareText'))
  expect(shared.url.startsWith(`${BASE_URL}${APP_PATH}#share=1.`), shared.url.slice(0, 60)).toBe(true)

  // What the link carries: the record's signed arrival, as ParkProof signed it, and the sender's few
  // extras. No photos, no chain key, no permit details.
  const link = decodeShareLink(shared.url)
  expect(Object.keys(link.json)).toEqual(['bundle', 'shared_at', 'driver', 'time_zone', 'ended_at', 'rules', 'standard_until'])
  expect(Object.keys(link.payload.bundle)).toEqual(['canonical_payload', 'signature_base64', 'signed_at', 'key_alias'])
  expect(record.signature, 'Record A is signed').toBeTruthy()
  expect(link.payload.bundle.canonical_payload).toBe(record.signature!.canonical_payload)
  expect(link.payload.bundle.signature_base64).toBe(record.signature!.signature_base64)
  expect(shareBundleIsValid(link.payload.bundle, await fetchPublicKey()), 'the link\'s signature checks against the live key').toBe(true)
  expect(link.signed.session_id).toBe(record.id)
  expect(link.signed.location).toMatchObject({ lat: LANDMARK.latitude, lng: LANDMARK.longitude })
  expect(link.payload).toMatchObject({ driver: DRIVER, time_zone: ZONE, ended_at: null, rules: record.rules, standard_until: null })
  expect(Math.abs(Date.parse(link.payload.shared_at) - Date.now())).toBeLessThan(5 * 60_000)
  const text = Buffer.from(link.body, 'base64url').toString('utf8')
  expect(record.chain_key, 'Record A has a chain key').toBeTruthy()
  expect(text).not.toContain(record.chain_key!)
  expect(text).not.toContain('data:image')
  expect(text).not.toContain('permit_context')

  // The share menu closed without picking anything: the sheet is still there, on the same
  // confirm (I2's tip: tap Cancel), and nothing was shared.
  await setShareMode(page, 'cancel')
  await app.button('share.action').click()
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  const shareButton = sheet.getByRole('button', { name: exactly('share.shareButton') })
  await shareButton.click()
  await expect(shareButton).toBeEnabled()
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('common.cancel') }).click()
  await expect(sheet).toBeHidden()
  expect((await shareState(page)).shared).toHaveLength(1)

  // No share menu: the copy fallback puts the bare link on the clipboard and says so.
  await setShareMode(page, 'clipboard')
  await app.button('share.action').click()
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('share.shareButton') }).click()
  await expect(sheet.getByRole('status')).toHaveText(exactly('share.copied'))
  const { copied } = await shareState(page)
  expect(copied).toHaveLength(1)
  expect(copied[0].startsWith(`${BASE_URL}${APP_PATH}#share=1.`)).toBe(true)
  expect(decodeShareLink(copied[0]).payload.bundle).toEqual(link.payload.bundle)
  await sheet.getByRole('button', { name: exactly('common.done') }).click()
  await expect(sheet).toBeHidden()

  // No share menu and no clipboard: the sheet shows the link to copy by hand.
  await setShareMode(page, 'manual')
  await app.button('share.action').click()
  await expect(sheet.getByText(exactly('share.confirm'))).toBeVisible()
  await sheet.getByRole('button', { name: exactly('share.shareButton') }).click()
  await expect(sheet.getByText(exactly('share.copyManually'))).toBeVisible()
  const field = sheet.getByRole('textbox', { name: exactly('share.linkFieldLabel') })
  await expect(field).toHaveAttribute('readonly', '')
  expect(decodeShareLink(await field.inputValue()).payload.bundle).toEqual(link.payload.bundle)
  await sheet.getByRole('button', { name: exactly('common.done') }).click()
  await expect(sheet).toBeHidden()
})

test('[I3][I4][I5][I6][I7] the second browser opens the link: signed and unsigned details, Directions, a read-only copy in History, and a valid signature', async ({ app, page, newDevice }) => {
  // Your phone: Record A with your name on it, shared through the share menu (I2).
  await installShareStub(page)
  await app.open()
  await saveDriverName(app, DRIVER)
  await parkAndSign(app)
  const link = decodeShareLink((await shareLink(page, app.button('share.action'))).url)

  // The second browser: signed out, with its own park (the plan's Record N), left on Weekly reminders (H6).
  const b = await newDevice()
  await stubMaps(b.context)
  await b.app.open()
  await logNoSignPark(b.app)
  await b.app.openWeeklyReminders()

  // I3's tip: a link pasted while Weekly reminders is open leaves the address bar and waits there.
  await pasteLink(b.page, link.url)
  await expect.poll(() => b.page.url()).not.toContain('#share=')
  await expect(b.app.heading('recurring.title')).toBeVisible()
  await expect(b.app.heading('share.receivedTitle')).toHaveCount(0)

  // I3: "← Home", and the link opens: "Where the car is", the banner naming you and when you shared,
  // Signed details, From the sender, not signed, Directions, and the copy saved as "Shared with you".
  await expect(b.app.backButton()).toHaveText(exactly('common.backToHome'))
  await b.app.back()
  await expect(b.app.heading('share.receivedTitle')).toBeVisible()
  await expectSharedFacts(b.page, link)
  await expect(saveStatus(b.page, 'share.saved')).toBeVisible()
  expect(b.page.url()).not.toContain('#share=')
  await expect(b.page).toHaveTitle(SHARED_SCREEN_TITLE)

  // I4: Directions opens walking directions to the signed spot in a new tab. Close it and come back.
  const [maps] = await Promise.all([b.context.waitForEvent('page'), directionsLink(b.page).click()])
  await maps.waitForLoadState()
  expect(maps.url()).toBe(directionsUrl(link.signed.location!))
  await maps.close()
  await expect(b.app.heading('share.receivedTitle')).toBeVisible()

  // I5: Home still shows the second browser's own park, and no card for the shared copy.
  await b.app.tap('common.done')
  expect(await b.app.waitForHome()).toBe('home')
  await expect(b.app.activeCard()).toHaveCount(1)
  await expect(b.app.activeCardBox()).toContainText(t('active.noPostedRestrictions'))
  await expect(b.page.getByText(exactly('active.morePill'))).toHaveCount(0)
  // History has the copy, once, marked Shared with you.
  await b.app.openHistory()
  await expect(sharedHistoryRows(b.page)).toHaveCount(1)
  expect(await storedRecords(b.page)).toHaveLength(2)
  expect(await sharedCopies(b.page)).toHaveLength(1)

  // I6: the copy opens with the same details, then Check the signature and Remove, and nothing that acts on the car.
  await sharedHistoryRows(b.page).click()
  await expect(b.app.heading('share.badge')).toBeVisible()
  await expectSharedFacts(b.page, link)
  const check = b.page.getByRole('button', { name: exactly('share.check') })
  const remove = b.page.getByRole('button', { name: exactly('share.remove') })
  await expectTopToBottom([
    ['the banner', shareBanner(b.page)],
    ['Signed details', b.page.getByRole('heading', { name: exactly('share.signedHeading') })],
    ['Directions', directionsLink(b.page)],
    ['From the sender, not signed', b.page.getByRole('heading', { name: exactly('share.unsignedHeading') })],
    ['Check the signature', check],
    ['Remove', remove],
  ])
  for (const key of [
    'session.endSession',
    'evidence.addCondition',
    'evidence.addMeterTicketOrPermit',
    'share.action',
    'handover.action',
    'session.exportAsPdf',
    'session.deleteSession',
  ]) {
    await expect(b.page.getByRole('button', { name: startsWith(key) }), `no "${t(key)}" on a shared copy`).toHaveCount(0)
  }
  await expect(b.page.getByRole('button', { name: containing('chain.heading') })).toHaveCount(0)

  // I7: Check the signature.
  await check.click()
  await expect(b.page.getByRole('status').filter({ hasText: exactly('share.checkValid') })).toBeVisible()
})

test('[I8] a changed link shows no details and no Directions, and keeps nothing', async ({ app, page, newDevice }) => {
  await installShareStub(page)
  await app.open()
  await saveDriverName(app, DRIVER)
  await parkAndSign(app)
  const { url } = await shareLink(page, app.button('share.action'))

  const b = await newDevice()
  const alert = b.page.getByRole('alert')

  // "share=1." changed to "share=2.": a link from a newer version. The browser opens ParkProof on it.
  await pasteLink(b.page, withVersion(url, '2'))
  await expect(b.app.heading('share.receivedTitle')).toBeVisible()
  await expect(alert).toHaveText(exactly('share.newerVersion'))
  await expectNoDetails(b.page)
  await expect.poll(() => b.page.url()).not.toContain('#share=')

  // One letter changed near the middle, pasted with ParkProof open (on Home): changed or unreadable.
  await b.app.tap('common.done')
  await b.app.waitForHome()
  await pasteLink(b.page, withMiddleLetterChanged(url))
  await expect(b.app.heading('share.receivedTitle')).toBeVisible()
  await expect(alert).toHaveText(CHANGED_OR_UNREADABLE)
  await expectNoDetails(b.page)

  // The signed limit moved two hours later and the link made again, so it still reads as a link:
  // only the signature catches it.
  await b.app.tap('common.done')
  await b.app.waitForHome()
  await pasteLink(b.page, withSignedLimitMoved(url, 120))
  await expect(alert).toHaveText(exactly('share.tampered'))
  await expectNoDetails(b.page)

  // None of them left anything on the second browser.
  expect(await storedRecords(b.page)).toEqual([])
  await b.app.tap('common.done')
  expect(await b.app.waitForHome()).toBe('welcome')

  // Why the plan says "not near the end": the end of a link carries the sender's unsigned extras.
  // A changed name still opens, because the signature doesn't cover it, and it shows only as the
  // sender's word (the banner and "From the sender, not signed"); the signed details are untouched.
  const renamed = decodeShareLink(withDriver(url, 'Someone Else'))
  await pasteLink(b.page, renamed.url)
  await expect(saveStatus(b.page, 'share.saved')).toBeVisible()
  await expectSharedFacts(b.page, renamed)
  expect(renamed.payload.bundle).toEqual(decodeShareLink(url).payload.bundle)
})

test('[I9][I10][I11][I12][I13][J13] handing the car over keeps the record active and signs a Handover; the new link updates the one copy and still names who parked', async ({ app, page, context, newDevice }) => {
  await installShareStub(page)
  await app.open()
  await saveDriverName(app, DRIVER)
  await parkAndSign(app)

  // I2 and I3: the first link, opened in the second browser, so I13 has a copy to update.
  const first = decodeShareLink((await shareLink(page, app.button('share.action'))).url)
  const b = await newDevice()
  await pasteLink(b.page, first.url)
  await expect(saveStatus(b.page, 'share.saved')).toBeVisible()
  const copiesBefore = await sharedCopies(b.page)
  expect(copiesBefore).toHaveLength(1)

  // I9: "Hand the car over" names the driver the record names now, and says ParkProof doesn't check it.
  await app.button('handover.action').click()
  const sheet = handoverSheet(page)
  await expect(sheet.getByText(exactly('handover.fromDriver', { from_driver: DRIVER }))).toBeVisible()
  await expect(sheet.getByText(exactly('handover.intro'))).toBeVisible()
  const nameField = sheet.getByRole('textbox', { name: exactly('handover.nameLabel') })
  const submit = sheet.getByRole('button', { name: exactly('handover.submit') })

  // I10: no name, no handover.
  await submit.click()
  await expect(sheet.getByRole('alert')).toHaveText(exactly('handover.nameRequired'))
  expect(partsOf(await onlyOwnRecord(page), 'handover')).toHaveLength(0)

  // I11: another name, Record the handover.
  await nameField.fill(NEXT_DRIVER)
  const handedAt = Date.now()
  await submit.click()
  await expect(sheet.getByRole('status')).toHaveText(exactly('handover.doneFromTo', { from_driver: DRIVER, to_driver: NEXT_DRIVER }))
  await expect(sheet.getByText(exactly('handover.offerShare'))).toBeVisible()

  // I12: the sheet's own "Share where the car is" swaps it for the share sheet, which asks first again.
  const second = decodeShareLink((await shareLink(page, sheet.getByRole('button', { name: exactly('share.action') }))).url)
  await expect(sheet).toBeHidden()
  // The new link names who parked the car, not who's driving now, and carries the same signed arrival.
  expect(second.payload.driver).toBe(DRIVER)
  expect(JSON.stringify(second.json)).not.toContain(NEXT_DRIVER)
  expect(second.payload.bundle).toEqual(first.payload.bundle)
  expect(Date.parse(second.payload.shared_at)).toBeGreaterThan(Date.parse(first.payload.shared_at))

  // I11, the rest: the record stays active, says who it was handed to, and gains a Handover part,
  // signed within seconds.
  await expect(detailRow(page, 'session.status').locator('dd').first()).toHaveText(containing('session.active'))
  await expect(app.button('session.endSession')).toBeVisible()
  await waitUntilSigned(app, 3, { within: 15_000, since: handedAt })
  const [handover] = partsOf(await onlyOwnRecord(page), 'handover')
  expect(handover?.bundle, 'the Handover part is signed').toBeTruthy()
  expect(handover.data).toMatchObject({ from_driver: DRIVER, to_driver: NEXT_DRIVER })
  await expect(detailRow(page, 'chain.kind.handover')).toContainText(
    t('handover.lineFromTo', {
      from_driver: DRIVER,
      to_driver: NEXT_DRIVER,
      time: await inZone(page, String(handover.data?.handed_over_at)),
    }),
  )
  await page.getByRole('button', { name: containing('chain.heading') }).click()
  const handoverPart = chainPanel(page).getByRole('listitem').filter({ has: page.getByText(exactly('chain.kind.handover')) })
  await expect(handoverPart).toContainText(t('chain.signedAt', { time: await inZone(page, signedTimeOf(handover.bundle!)) }))
  await app.goHome()
  await expect(app.activeCard()).toHaveCount(1)

  // I13: the second browser opens the new link: still one copy, updated, and its banner still says
  // "Shared by" you, now at the later time.
  await b.app.tap('common.done')
  await b.app.waitForHome()
  await pasteLink(b.page, second.url)
  await expect(saveStatus(b.page, 'share.saved')).toBeVisible()
  await expectSharedFacts(b.page, second)
  await expect(b.page.getByText(NEXT_DRIVER)).toHaveCount(0)
  const copies = await sharedCopies(b.page)
  expect(copies).toHaveLength(1)
  expect(copies[0].id).toBe(copiesBefore[0].id)
  expect(copies[0].shared_from?.shared_at).toBe(second.payload.shared_at)
  await b.app.tap('common.done')
  await b.app.openHistory()
  await expect(sharedHistoryRows(b.page)).toHaveCount(1)

  // Opening the older link again keeps the newer copy.
  await pasteLink(b.page, first.url)
  await expect(saveStatus(b.page, 'share.keptNewer')).toBeVisible()
  expect((await sharedCopies(b.page)).map((c) => c.shared_from?.shared_at)).toEqual([second.payload.shared_at])

  // J13: the link opened in a new tab on the phone that made it: its own record, so nothing is added.
  const tab = await context.newPage()
  await tab.goto(second.url)
  await expect(tab.getByRole('heading', { name: exactly('share.receivedTitle') })).toBeVisible()
  await expect(saveStatus(tab, 'share.ownRecord')).toBeVisible()
  await tab.close()
  expect(await sharedCopies(page)).toHaveLength(0)
})

// ─── J. Leaving, and live sync ───────────────────────────────────────────

test('[J7][J8][J9] I\'ve left on the record screen takes return photos, ends with the tap time, signs the departure, and every signature checks', async ({ app, page }) => {
  await app.open()
  await saveDriverName(app, DRIVER)
  await parkAndSign(app)
  // Record A as J finds it: a Condition photos part (G10), a Proof of payment or permit part (G11)
  // and a Handover (I11), each signed. Every photo is a different picture.
  await addConditionPart(app, photos.conditionLeft)
  await addPaymentProofPart(app, photos.conditionDetail)
  await handOver(app, NEXT_DRIVER)
  await waitUntilSigned(app, 5)
  const scheduled = page.getByText(exactly('scheduledReminders.header'))
  await expect(scheduled).toBeVisible()
  const record = await onlyOwnRecord(page)
  const logged = page.getByText(exactly('session.arrived'))
  await expect(logged).toBeVisible()

  // J7: I've left on the record screen opens the sheet: the confirm, the location line, a closed
  // "Record the car's condition now (optional)", Confirm I've left and Cancel.
  await app.button('session.endSession').click()
  const sheet = departureSheet(page)
  await expect(sheet.getByText(exactly('session.endConfirm'))).toBeVisible()
  await expect(sheet.getByRole('status')).toHaveText(exactly('departure.located', { accuracy: `±${LANDMARK.accuracy}m` }))
  const toggle = sheet.getByRole('button', { name: startsWith('departure.condition.toggle') })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const confirm = sheet.getByRole('button', { name: exactly('departure.confirm') })
  await expect(confirm).toBeVisible()
  await expect(sheet.getByRole('button', { name: exactly('common.cancel') })).toBeVisible()

  // J8: open the condition section, take Front and Rear, Confirm I've left: the sheet closes at once.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await takePhoto(page, angleTile(sheet, 'photoGrid.front'), photos.conditionFront)
  await takePhoto(page, angleTile(sheet, 'photoGrid.rear'), photos.conditionRear)
  await expect(sheet.getByText(exactly('photoGrid.saved'))).toHaveCount(2)
  const tappedFrom = Date.now()
  await confirm.click()
  await expect(sheet).toBeHidden({ timeout: 2_000 })
  const tappedTo = Date.now()

  // The status line names the tap time ("Ended 5:23 pm AEDT"), and "Logged ... (phone clock)" stays.
  const ended = await onlyOwnRecord(page)
  expect(ended.ended_at, 'the record has ended').toBeTruthy()
  const endedAt = ended.ended_at!
  expect(Date.parse(endedAt)).toBeGreaterThanOrEqual(tappedFrom - 1_000)
  expect(Date.parse(endedAt)).toBeLessThanOrEqual(tappedTo + 1_000)
  const endedWhen = await inZone(page, endedAt, { withDate: !sameDayInZone(endedAt, ended.arrived_at) })
  await expect(detailRow(page, 'session.status').locator('dd').first()).toHaveText(exactly('session.endedAt', { when: endedWhen }))
  await expect(logged).toBeVisible()

  // DEPARTURE: the tap as the phone's time, then ParkProof's own signing time once it signs the
  // departure, within about 10 seconds.
  const departureRow = detailRow(page, 'departure.heading')
  await expect(departureRow.locator('dd').first()).toHaveText(exactly('departure.tapped', { time: await inZone(page, endedAt) }))
  await waitUntilSigned(app, 6, { within: 15_000, since: tappedFrom })
  const [departure] = partsOf(await onlyOwnRecord(page), 'departure')
  expect(departure?.bundle, 'the Departure part is signed').toBeTruthy()
  const departureSignedAt = await inZone(page, signedTimeOf(departure.bundle!))
  await expect(departureRow.locator('dd').nth(1)).toHaveText(exactly('chain.signedAt', { time: departureSignedAt }))

  // CONDITION ON RETURN: both photos, each with its time and fingerprint, signed with the departure.
  const signedDeparture = JSON.parse(departure.bundle!.canonical_payload) as { data: { return_photos?: StoredPhotoRef[] } }
  const returnPhotos = signedDeparture.data.return_photos ?? []
  expect(returnPhotos.map((p) => p.role).sort()).toEqual(['return-front', 'return-rear'])
  const returnGroup = evidenceGroup(page, 'evidence.group.return')
  await expect(returnGroup.getByRole('listitem')).toHaveCount(2)
  for (const [role, label] of [
    ['return-front', 'chain.photoRole.returnFront'],
    ['return-rear', 'chain.photoRole.returnRear'],
  ] as const) {
    const ref = returnPhotos.find((p) => p.role === role)!
    const item = returnGroup.getByRole('listitem').filter({ hasText: t(label) })
    await expect(item.getByRole('img', { name: exactly(label) })).toBeVisible()
    await expect(item).toContainText(t('evidence.addedAt', { time: await inZone(page, ref.captured_at) }))
    await expect(item).toContainText(t('evidence.fingerprint', { fingerprint: shortFingerprint(ref.sha256) }))
    await expect(item).toContainText(t('chain.signedAt', { time: departureSignedAt }))
  }

  // Scheduled reminders for Record A is gone, and so is I've left.
  await expect(scheduled).toHaveCount(0)
  await expect(app.button('session.endSession')).toHaveCount(0)

  // J9: SIGNED PARTS OF THIS RECORD, Check signatures: all 6 valid, in the order they were added,
  // and every photo matches its signed fingerprint.
  await app.checkSignatures()
  const panel = chainPanel(page)
  await expect(panel.getByText(exactly('chain.checkValid', { count: 6 }))).toBeVisible({ timeout: 30_000 })
  const parts = panel.getByRole('list').first().getByRole('listitem')
  await expect(parts).toHaveCount(6)
  await expect(parts).toContainText(
    ['arrival', 'arrivalContext', 'condition', 'compliance', 'handover', 'departure'].map((kind) => t(`chain.kind.${kind}`)),
  )
  const checkedPhotos = panel.getByRole('list').nth(1).getByRole('listitem')
  await expect(checkedPhotos).toHaveCount(6)
  for (const item of await checkedPhotos.all()) await expect(item).toContainText(t('verifier.photo.matches'))
  for (const label of ['chain.photoRole.returnFront', 'chain.photoRole.returnRear']) {
    await expect(checkedPhotos.filter({ hasText: t(label) })).toHaveCount(1)
  }

  // Beyond J9: the evidence file checks out without ParkProof too, departure and return photos included.
  const file = await download(page, () => app.button('evidenceFile.download').click())
  const report = await verifyEvidence(file.path)
  expect(report.problems).toEqual([])
  expect(report.links.map((l) => [l.kind, l.signature])).toEqual([
    ['arrival', 'valid'],
    ['arrival_context', 'valid'],
    ['condition', 'valid'],
    ['compliance', 'valid'],
    ['handover', 'valid'],
    ['departure', 'valid'],
  ])
  expect(report.photosChecked).toBe(6)
  expect(report.photos.filter((p) => p.role.startsWith('return-')).map((p) => p.matches)).toEqual([true, true])

  // The record is no longer active: Home has no card for it.
  expect(record.id).toBe(ended.id)
  await app.goHome()
  await expect(app.activeCard()).toHaveCount(0)
})
