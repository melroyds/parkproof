// The field test's section K (plan session "field", K. Got a fine?, and the
// language check), on the emulated Pixel 7:
//   K1          a photo that isn't a notice
//   K2 to K5    the Testville notice read, matched to Record A, and compared:
//               after I've left, during the park, and on a day with no records
//   K6 to K8    an appeal drafted with Record A, Back, and Record A's
//               evidence PDF from the notice screen, read in Node
//   K9 to K13   the language check: 简体中文, 한국어, हिन्दी, ਪੰਜਾਬੀ and
//               Tiếng Việt, then English again
// Every test starts on a fresh phone and makes its own Record A: plan photo
// 1 (2P at all times) read from the library, saved with a driver's name and
// a car photo, handed over (I11), then I've left (J8). Signing is live; the
// AI's answers are replayed from e2e/recordings (kd-* names). The notice is
// the fictional Testville one (TEST ONLY).
//
// Record A here is a minute or two old, not the 2 hours 21 minutes of the
// real field test, so "the middle of the park" in K4 is a minute after it
// was logged (the test waits for the minute to turn before I've left), and
// the times on screen are today's.
//
// Left for a person:
// - K1 with the real camera and a real coffee cup, and K2 with the real
//   (blurred) notice: here the photos are synthetic and the AI's answers
//   replayed.
// - K7's download message or notification, and K10 and K11 opened in a
//   real PDF viewer: here the PDF's text, its fonts and missing glyphs are
//   read in Node (a missing glyph is what draws as an empty box), which
//   can't judge how Hindi or Punjabi shaping looks. K8 asks only what
//   Record A's English PDF says, and all of that is read here.
// - Whether the appeal letter reads well: here it is checked for "verified"
//   and for sentences that say a signature proves when or where.
import {
  test,
  expect,
  photos,
  download,
  t,
  exactly,
  containing,
  MODE,
  type AiKind,
} from '../support/test'
import type { AiRouter } from '../support/ai-router'
import type { ParkProofApp } from '../support/app'
import { escapeRegExp } from '../support/labels'
import {
  DAY,
  DRIVER,
  LANGUAGE_NAMES,
  MINUTE,
  NEXT_DRIVER,
  PDF_FONT,
  REC,
  addressStrings,
  comparisonHeading,
  comparisonLine,
  emDashesIn,
  floorMinute,
  inZone,
  languagePill,
  leading,
  leftovers,
  lt,
  makeRecordA,
  minutesBetween,
  ms,
  noticeBoxes,
  noticeDateBox,
  noticeDuration,
  noticeTimeBox,
  partOf,
  proofClaims,
  readPdf,
  runIndexOf,
  setNoticeTime,
  signedData,
  softClaims,
  squash,
  stringsIn,
  switchLanguage,
  waitForHomeIn,
  whole,
  type AppealDraftText,
  type Lang,
  type PdfDoc,
  type StoredRecord,
} from '../support/area-kd'

/** How long a replayed answer may take to show; a recorded one is a real AI call. */
const ANSWER = MODE === 'replay' ? 30_000 : 120_000

/** Record A's times, as signed. */
function timesOf(record: StoredRecord) {
  const departure = partOf(record, 'departure')
  const handover = signedData(partOf(record, 'handover'))
  return {
    arrived: ms(record.arrived_at),
    tapped: ms(String(signedData(departure).ended_at)),
    departureSigned: ms(departure?.bundle?.signed_at),
    handedOver: ms(String(handover.handed_over_at)),
  }
}

/** How many AI calls of a kind the test made. */
const callsOf = (calls: Array<{ kind: AiKind }>, kind: AiKind) => calls.filter((c) => c.kind === kind).length

/** Read the Testville notice from the library on "Got a fine? Start here", and wait for its fields. */
async function readTheNotice(app: ParkProofApp, ai: AiRouter) {
  await app.openNoticeLookup()
  ai.use(REC.notice, 'read-notice')
  await app.choosePhoto('scanner.fromLibrary', photos.notice)
  await expect(app.page.getByRole('heading', { name: exactly('notice.fields.heading') })).toBeVisible({ timeout: ANSWER })
}

test("[K1] a photo that isn't a notice says so, and Draft an appeal anyway opens the appeal flow at its own photo step", async ({
  app,
  ai,
  page,
}) => {
  expect(await app.open()).toBe('welcome')
  await app.openNoticeLookup()
  await expect(page.getByText(exactly('notice.captureIntro'))).toBeVisible()

  // Photograph something that isn't a notice: a coffee cup.
  ai.use(REC.cup, 'read-notice')
  await app.choosePhoto('scanner.takePhoto', photos.notANotice)
  await expect(app.heading('notice.errorHeader')).toBeVisible({ timeout: ANSWER })
  await expect(page.getByRole('alert')).toHaveText(
    new RegExp(`^\\s*(?:${escapeRegExp(t('errors.notANotice'))}|${escapeRegExp(t('errors.noticeUnreadable'))})\\s*$`),
  )
  await expect(app.button('appeal.tryDifferentPhoto')).toBeVisible()
  await expect(app.button('notice.actions.draftAnyway')).toBeVisible()

  // Draft an appeal anyway: the appeal flow, at its own photo step, with nothing drafted yet.
  await app.tap('notice.actions.draftAnyway')
  await expect(app.heading('appeal.captureHeader')).toBeVisible()
  await expect(page.getByText(exactly('appeal.captureIntroStandalone'))).toBeVisible()
  await expect(app.button('scanner.takePhoto')).toBeVisible()
  await expect(app.button('scanner.fromLibrary')).toBeVisible()

  // Back Home.
  await expect(app.backButton()).toHaveText(exactly('common.backToHome'))
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  expect(ai.calls.map((c) => `${c.kind}:${c.name}`)).toEqual([`read-notice:${REC.cup}`])
})

test('[K2][K3][K4][K5] the Testville notice is read, matched to Record A and compared: after I\'ve left, during the park, and on a day with no records', async ({
  app,
  ai,
  page,
}) => {
  test.slow()
  await app.open()
  const record = await makeRecordA(app, { laterMinute: true })
  const { arrived, tapped, departureSigned, handedOver } = timesOf(record)

  // K2: Got a fine? Start here, From library, photo 6. The reading screen's steps first.
  await app.openNoticeLookup()
  ai.use(REC.notice, 'read-notice')
  // A replayed read finishes on the app's first poll, 1.5 s in. Keep it pending for 4.5 s, as a real
  // read takes seconds, so the reading screen's second step (at 3 s) shows. Live and record reads are slow anyway.
  ai.holdJobs(4_500, 'read-notice')
  await app.choosePhoto('scanner.fromLibrary', photos.notice)
  await expect(page.getByText(exactly('loading.stepOf', { current: 1, total: 3 }))).toBeVisible()
  await expect(page.getByText(exactly('notice.reading.step1'))).toBeVisible()
  await expect(page.getByText(exactly('loading.stepOf', { current: 2, total: 3 }))).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(exactly('notice.reading.step2'))).toBeVisible()

  // WHAT THE NOTICE SAYS: only the fields the AI read, then the editable date and time. No registration.
  await expect(page.getByRole('heading', { name: exactly('notice.fields.heading') })).toBeVisible({ timeout: ANSWER })
  await expect(page.getByText(exactly('notice.fields.intro'))).toBeVisible()
  // What the AI read, as the app got it (a replay or the live AI's own words).
  const read = await ai.lastResult<Record<string, string | null>>('read-notice', ANSWER)
  const offence = [read.offence_code, read.offence_description].filter((v) => !!v).join(' ')
  const expected: Array<[string, string]> = (
    [
      ['notice.fields.noticeNumber', read.notice_number],
      ['notice.fields.issuedBy', read.issuing_authority],
      ['notice.fields.location', read.location_text],
      ['notice.fields.offence', offence || null],
    ] as Array<[string, string | null]>
  ).flatMap(([key, value]) => (value ? [[t(key), value] as [string, string]] : []))
  expect(expected.length, 'the AI read at least the council and the offence').toBeGreaterThanOrEqual(2)
  expect(await page.getByRole('term').allTextContents()).toEqual(expected.map(([label]) => label))
  expect(await page.getByRole('definition').allTextContents()).toEqual(expected.map(([, value]) => value))
  await expect(page.getByText(/registration/i)).toHaveCount(0)
  await expect(page.getByText('TEST00')).toHaveCount(0)
  await expect(noticeDateBox(page)).toBeEditable()
  await expect(noticeTimeBox(page)).toBeEditable()
  // The printed date and time, 14/11/2026 3:33 PM, read day first.
  await expect(noticeDateBox(page)).toHaveValue('2026-11-14')
  await expect(noticeTimeBox(page)).toHaveValue('15:33')
  // The amber "Some of the notice was hard to read..." note shows when, and only when, the AI says so
  // (a pass either way, K2). The date and time were read, so "We couldn't read the date and time" doesn't.
  const partlyReadable = page.getByText(exactly('notice.fields.partlyReadable'))
  if (read.legibility === 'clear') {
    await expect(partlyReadable).toHaveCount(0)
  } else {
    await expect(partlyReadable).toBeVisible()
    test.info().annotations.push({ type: 'note', description: `K2: the AI called the synthetic notice "${read.legibility}", so the amber note shows.` })
  }
  await expect(page.getByText(exactly('notice.fields.enterDateTime'))).toHaveCount(0)
  // A fictional notice on a day with no records yet: nothing matches until the date is set.
  await expect(page.getByText(exactly('notice.matches.none'))).toBeVisible()

  // K3: today, 10 minutes after Record A's I've left.
  const afterLeaving = floorMinute(tapped) + 10 * MINUTE
  await setNoticeTime(page, afterLeaving)
  await expect(page.getByRole('heading', { name: exactly('notice.matches.heading') })).toBeVisible()
  // One card, already open: Record A, by the time it was logged.
  await expect(page.getByText(whole(inZone(arrived)))).toBeVisible()
  await expect(comparisonHeading(page)).toHaveCount(1)
  await expect(app.button('notice.match.compare')).toHaveCount(0)
  await expect(
    comparisonLine(page, 'notice.compare.departureSignedBefore', {
      time: inZone(tapped),
      duration: noticeDuration(10),
      signedTime: inZone(departureSigned),
    }),
  ).toBeVisible()
  await expect(
    comparisonLine(page, 'notice.compare.arrivalBefore', {
      time: inZone(arrived),
      duration: noticeDuration(minutesBetween(arrived, afterLeaving)),
    }),
  ).toBeVisible()
  await expect(comparisonLine(page, 'notice.compare.driver', { driver: DRIVER })).toBeVisible()
  await expect(comparisonLine(page, 'notice.compare.handover', { to_driver: NEXT_DRIVER, time: inZone(handedOver) })).toBeVisible()
  await expect(comparisonLine(page, 'notice.compare.checkRegistration')).toBeVisible()
  await expect(comparisonLine(page, 'notice.compare.checkDueDate')).toBeVisible()
  // Nothing on the card says it's far from the notice's (fictional) place, which has no map point.
  await expect(page.getByText(containing('notice.match.far'))).toHaveCount(0)
  await expect(page.getByText(exactly('notice.disclaimer'))).toBeVisible()

  // K4: the middle of the park, before I've left. The best match opens again.
  const duringPark = floorMinute(Math.min(tapped, departureSigned))
  expect(duringPark, 'the notice time falls after the record was logged').toBeGreaterThan(arrived)
  await setNoticeTime(page, duringPark)
  await expect(comparisonHeading(page)).toHaveCount(1)
  await expect(
    comparisonLine(page, 'notice.compare.departureSignedAfter', {
      time: inZone(tapped),
      signedTime: inZone(departureSigned),
      noticeTime: inZone(duringPark),
    }),
  ).toBeVisible()
  await expect(
    comparisonLine(page, 'notice.compare.arrivalBefore', {
      time: inZone(arrived),
      duration: noticeDuration(minutesBetween(arrived, duringPark)),
    }),
  ).toBeVisible()

  // K5: a day with no records.
  await setNoticeTime(page, afterLeaving - 40 * DAY)
  await expect(page.getByText(exactly('notice.matches.none'))).toBeVisible()
  await expect(app.button('notice.actions.draftAnyway')).toBeVisible()
  await expect(comparisonHeading(page)).toHaveCount(0)

  expect(ai.calls.map((c) => c.kind)).toEqual(['sign-translate', 'read-notice'])
})

test('[K6][K7][K8] the appeal drafted with Record A claims nothing is verified or proven, Back keeps Record A open, and its evidence PDF reads right', async ({
  app,
  ai,
  page,
}, testInfo) => {
  test.slow()
  await app.open()
  const record = await makeRecordA(app)
  const { arrived, tapped } = timesOf(record)
  await app.goHome()
  await readTheNotice(app, ai)

  // K6: the date and time of K3, and Record A's card is the open one.
  const afterLeaving = floorMinute(tapped) + 10 * MINUTE
  await setNoticeTime(page, afterLeaving)
  await expect(comparisonHeading(page)).toHaveCount(1)
  await expect(page.getByText(whole(inZone(arrived)))).toBeVisible()

  // Draft an appeal with this record: no second photo step, one draft.
  await page.evaluate((captureHeader) => {
    const w = window as unknown as { __kdSawCapture?: boolean }
    w.__kdSawCapture = false
    const look = () => {
      if ([...document.querySelectorAll('h1, h2')].some((h) => h.textContent?.trim() === captureHeader)) w.__kdSawCapture = true
    }
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true })
  }, t('appeal.captureHeader'))
  let choosers = 0
  page.on('filechooser', () => choosers++)
  ai.use(REC.appeal, 'draft-appeal')
  await app.tap('notice.actions.draftAppeal')
  await expect(app.heading('appeal.reviewHeader')).toBeVisible({ timeout: ANSWER })
  expect(await page.evaluate(() => (window as unknown as { __kdSawCapture?: boolean }).__kdSawCapture)).toBe(false)
  expect(choosers).toBe(0)
  expect(callsOf(ai.calls, 'draft-appeal')).toBe(1)
  await expect(page.getByRole('textbox', { name: exactly('appeal.letter') })).toHaveCount(1)

  // The draft on screen is the one drafted, and nothing labels how strong the case is.
  const draft = await ai.lastResult<AppealDraftText>('draft-appeal', ANSWER)
  await expect(page.getByRole('textbox', { name: exactly('appeal.letter') })).toHaveValue(draft.appeal_letter)
  await expect(page.getByText(draft.appeal_subject, { exact: true })).toBeVisible()
  const screen = await page.locator('body').innerText()
  expect(screen).not.toMatch(/\b(?:strong|moderate|weak)\s+(?:evidence|case)\b/i)
  if (draft.evidence_strength) {
    await expect(page.getByText(new RegExp(`^\\s*${escapeRegExp(draft.evidence_strength)}\\s*$`, 'i'))).toHaveCount(0)
  }
  // No "verified", no "GPS-verified", and no sentence saying the signature proves when or where.
  const everything = [draft.ticket_summary, draft.appeal_subject, draft.appeal_letter, draft.notes].join('\n')
  expect(everything).not.toMatch(/verified/i)
  expect(proofClaims(everything), 'sentences that say a signature proves when the car arrived or left, or where it was').toEqual([])
  for (const sentence of softClaims(everything)) {
    testInfo.annotations.push({ type: 'K6 read this', description: sentence })
  }
  await testInfo.attach('appeal-draft.txt', { body: everything, contentType: 'text/plain' })

  // K7: Back goes to the notice screen with Record A still open, without reading the notice again.
  await expect(app.backButton()).toHaveText(exactly('common.back'))
  await app.back()
  await expect(app.heading('notice.title')).toBeVisible()
  await expect(comparisonHeading(page)).toHaveCount(1)
  await expect(page.getByText(whole(inZone(arrived)))).toBeVisible()
  await expect(noticeDateBox(page)).toHaveValue(noticeBoxes(afterLeaving).date)
  await expect(noticeTimeBox(page)).toHaveValue(noticeBoxes(afterLeaving).time)
  expect(callsOf(ai.calls, 'read-notice')).toBe(1)

  // Export evidence PDF: Record A's PDF downloads, named parkproof- plus 8 characters.
  const pdfFile = await download(page, () => app.button('notice.actions.exportPdf').click())
  expect(pdfFile.name).toMatch(/^parkproof-[0-9a-f]{8}\.pdf$/)
  expect(pdfFile.name).toBe(`parkproof-${record.id.slice(0, 8)}.pdf`)
  await testInfo.attach(pdfFile.name, { path: pdfFile.path, contentType: 'application/pdf' })
  const pdf = readPdf(pdfFile.bytes())
  expect(pdf.pageCount).toBeGreaterThanOrEqual(2)
  expect(pdf.flat).toContain(squash(t('pdf.evidence.sessionId', { id: record.id })))

  // K8: the driver, the handover, the departure, the sign's condition.
  expect(pdf.flat).toContain(`${squash(t('pdf.evidence.field.driver'))} ${DRIVER}`)
  expect(pdf.flat).toContain(squash(t('pdf.evidence.field.handover')))
  expect(pdf.flat.indexOf(squash(t('pdf.evidence.field.handover'))), '"Driver ...", then "Handover ..."').toBeGreaterThan(
    pdf.flat.indexOf(squash(t('pdf.evidence.field.driver'))),
  )
  expect(pdf.flat).toMatch(containing('pdf.evidence.value.handoverFromTo', { from_driver: DRIVER, to_driver: NEXT_DRIVER }))
  expect(pdf.flat).toContain(squash(t('pdf.evidence.field.handoverSigned')))
  expect(pdf.flat).toContain(squash(t('pdf.evidence.field.endedAt')))
  expect(pdf.flat).toContain(squash(t('pdf.evidence.field.departureSigned')))
  const sign = await ai.lastResult<{ sign_status?: string }>('sign-translate')
  const condition = sign.sign_status === 'partially_obscured' ? 'partiallyObscured' : 'readable'
  expect(pdf.flat).toContain(`${t('pdf.evidence.field.signCondition')} ${t(`pdf.evidence.signCondition.${condition}`)}`)
  // The guidance row says parking was allowed, in the answer screen's words ("You can park"), never "Free to
  // park", which also reads as "parking costs nothing". Record A's limit (2P at all times) is still ahead.
  expect(pdf.flat).toMatch(containing('pdf.evidence.guidanceFree'))
  expect(pdf.flat).not.toMatch(/free to park/i)
  // The Windows paragraph in the verify steps.
  expect(pdf.flat).toContain(squash(t('pdf.signature.verifyWindows')))
  expect(pdf.flat).toContain('certutil -f -decode')
  expect(pdf.flat).toContain('curl.exe')
  // The closing statement ends the record details, just before the "Cryptographic signature" pages.
  const appendix = runIndexOf(pdf, t('pdf.signature.title'))
  expect(appendix).toBeGreaterThan(0)
  const body = squash(pdf.runs.slice(0, appendix).map((r) => r.text).join(' '))
  expect(body.endsWith(squash(t('pdf.evidence.statement')))).toBe(true)
  expect(body).toContain('It is not a legal finding about what happened. The council or court decides that.')
  // No em-dashes in ParkProof's own text, and "Verified" only in the openssl step.
  expectNoOwnEmDashes(pdf, sign, (note) => testInfo.annotations.push({ type: 'note', description: note }))
  // The record details say nothing "verif...". In the signature pages the openssl steps use
  // "verify" for what the reader does, and "Verified" only in 'Expect "Verified OK"'.
  expect(body).not.toMatch(/verif/i)
  const steps = squash(pdf.runs.slice(appendix).map((r) => r.text).join(' '))
  const expectOk = steps.split('Expect "Verified OK"').length - 1
  expect(expectOk).toBeGreaterThanOrEqual(1)
  expect(steps.match(/verified/gi)?.length ?? 0, '"Verified" outside \'Expect "Verified OK"\'').toBe(expectOk)
})

/**
 * K8 and K12: an em-dash in a PDF is a fail in ParkProof's own text, and a
 * note inside AI text (the sign rules) or the signed payload (drawn in
 * courier).
 */
function expectNoOwnEmDashes(pdf: PdfDoc, aiAnswer: unknown, note: (text: string) => void): void {
  const ai = stringsIn(aiAnswer)
  for (const run of pdf.runs.filter((r) => r.text.includes('\u2014'))) {
    const aiText = /courier/i.test(run.font) || ai.some((s) => s.includes(run.text.trim()))
    if (aiText) note(`An em-dash in AI text in the PDF (not a fail): ${run.text.trim()}`)
    else expect(run.text, "an em-dash in ParkProof's own text in the PDF").not.toContain('\u2014')
  }
}

/** The step ids each language covers: K9 and K10 in Chinese and Korean, K11 in Hindi and Punjabi, K12 in Vietnamese. */
const LANGUAGE_STEPS: Record<Exclude<Lang, 'en'>, string> = {
  'zh-CN': '[K9][K10][K13]',
  ko: '[K9][K10][K13]',
  hi: '[K11][K13]',
  pa: '[K11][K13]',
  vi: '[K12][K13]',
}

for (const lang of ['zh-CN', 'ko', 'hi', 'pa', 'vi'] as const) {
  test(`${LANGUAGE_STEPS[lang]} ${LANGUAGE_NAMES[lang]}: Home, History, Record A, its PDF and Settings have no English left and no em-dash, then English again`, async ({
    app,
    ai,
    page,
  }, testInfo) => {
    test.slow()
    await app.open()
    const record = await makeRecordA(app)
    // The sign reading the app got (a replay, or the live AI's own words).
    const signRead = await ai.lastResult('sign-translate')
    await app.goHome()
    // Text that isn't ParkProof's own UI: the AI's sign reading, the address, the names.
    const dynamic = [
      ...stringsIn(signRead),
      ...addressStrings(),
      record.location?.address ?? '',
      DRIVER,
      NEXT_DRIVER,
    ]
    const check = async (screen: string) => {
      const found = await leftovers(page, lang, dynamic)
      expect.soft(found.english, `English UI text on ${screen} in ${LANGUAGE_NAMES[lang]}`).toEqual([])
      expect.soft(found.emDashes, `em-dashes on ${screen} in ${LANGUAGE_NAMES[lang]}`).toEqual([])
    }
    const back = () => page.getByRole('button', { name: /^\s*←/ }).first().click()
    // The check does see English UI text when it's there: on Home, still in English.
    expect((await leftovers(page, lang, dynamic)).english.length, 'English UI text found on the English Home').toBeGreaterThan(3)

    // K9: the language pill on Home, then the Home rows in that language.
    await switchLanguage(page, 'en', lang)
    const historyRow = page.getByRole('button', { name: leading(lt(lang, 'home.history')) })
    await expect(historyRow).toBeVisible()
    await expect(page.getByRole('button', { name: leading(lt(lang, 'home.settings')) })).toBeVisible()
    // The pill is named by the language it now shows, then "Language" in that language (A11Y-07).
    const pill = languagePill(page, lang)
    await expect(pill).toContainText(LANGUAGE_NAMES[lang])
    await expect(pill.getByText(LANGUAGE_NAMES[lang], { exact: true })).toHaveAttribute('lang', lang)
    await check('Home')

    // K10, K11: Record A from History (it has ended, so it has no card on Home).
    await historyRow.click()
    await expect(page.getByText(whole(lt(lang, 'history.intro')))).toBeVisible()
    await check('History')
    await page.getByRole('main').getByRole('button', { name: /^(?!\s*←)/ }).first().click()
    const exportButton = page.getByRole('button', { name: whole(lt(lang, 'session.exportAsPdf')) })
    await expect(exportButton).toBeVisible()
    await expect(page.getByRole('heading', { name: whole(lt(lang, 'session.header')) })).toBeVisible()
    await check('Record A')

    // Its PDF: headings in the language, the language's font, and no character the font can't draw.
    const pdfFile = await download(page, () => exportButton.click())
    expect(pdfFile.name).toBe(`parkproof-${record.id.slice(0, 8)}.pdf`)
    await testInfo.attach(`${lang}-${pdfFile.name}`, { path: pdfFile.path, contentType: 'application/pdf' })
    const pdf = readPdf(pdfFile.bytes())
    const font = PDF_FONT[lang]
    const noto = pdf.fonts.filter((f) => f.subtype === 'Type0').map((f) => f.baseFont)
    expect(noto.some((name) => font?.test(name)), `the PDF embeds the ${LANGUAGE_NAMES[lang]} font (has ${noto.join(', ')})`).toBe(true)
    expect(pdf.fonts.filter((f) => f.missingGlyph !== null), 'characters the PDF font has no glyph for (empty boxes)').toEqual([])
    expect(pdf.garbled.map((r) => r.text), 'text drawn in a font that can\'t draw it').toEqual([])
    const compact = (s: string) => s.replace(/\s+/g, '')
    const text = compact(pdf.runs.map((r) => r.text).join(''))
    for (const key of ['pdf.evidence.title', 'pdf.evidence.field.driver', 'pdf.evidence.field.handover', 'pdf.signature.title', 'pdf.evidence.statement']) {
      expect.soft(text, `the PDF has ${key} in ${LANGUAGE_NAMES[lang]}`).toContain(compact(lt(lang, key)))
    }
    // The guidance row in the language's own words (Record A's limit is still ahead), with the date and time between.
    const [beforeWhen, afterWhen] = compact(lt(lang, 'pdf.evidence.guidanceFree')).split('{{when}}')
    expect.soft(text, `the PDF has pdf.evidence.guidanceFree in ${LANGUAGE_NAMES[lang]}`).toMatch(
      new RegExp(`${escapeRegExp(beforeWhen)}.+?${escapeRegExp(afterWhen)}`),
    )
    expectNoOwnEmDashes(pdf, signRead, (note) => testInfo.annotations.push({ type: 'note', description: note }))

    // K12: Settings, in the language.
    await back()
    await expect(page.getByText(whole(lt(lang, 'history.intro')))).toBeVisible()
    await back()
    await waitForHomeIn(page, lang)
    await page.getByRole('button', { name: leading(lt(lang, 'home.settings')) }).click()
    await expect(page.getByRole('heading', { name: whole(lt(lang, 'prefs.header')) })).toBeVisible()
    await check('Settings')
    await back()
    await waitForHomeIn(page, lang)

    // K13: back to English.
    await switchLanguage(page, lang, 'en')
    expect(await app.waitForHome()).toBe('home')
    await expect(app.button('home.history')).toBeVisible()
    expect(emDashesIn(await page.locator('body').innerText())).toEqual([])
  })
}
