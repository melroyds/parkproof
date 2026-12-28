// The evidence file check (design audit F31), on the emulated desktop Chrome:
// the screen /verify's first section opens (/app/?check=open), where whoever
// was given a record's evidence file checks it in their own browser, with
// the app's verifier and nothing uploaded.
//
//   [check] a record made here (Record M, as desk.desktop.spec.ts makes it:
//           no sign, so no AI call; signing is live) is downloaded as its
//           evidence file and checked on that screen, then a copy with one
//           photo changed, its PDF and a file that isn't one. No request
//           leaves the page while the files are checked.
//   [check] /verify's button opens the screen, and from a language's page,
//           in that language.
//
// On a dev server the signatures are the dev signer's throwaway key, which
// the check never calls valid: the file's own key alias says which result to
// expect, so the first test passes there as on the live site. A dev server
// serves no /verify, so the second test is skipped there.
import { writeFileSync } from 'node:fs'
import { test, expect, download, tamperEvidence, t, exactly, APP_PATH, type EvidenceFile } from '../support/test'
import { lt, makeRecordM, waitForParts } from '../support/area-kd'

const DEV_KEY_ALIAS = 'dev-ephemeral'

test('[check] a record\'s evidence file checks out on the check screen; a changed copy, its PDF and a file that isn\'t one each say why not', async ({
  app,
  page,
  context,
}, testInfo) => {
  test.slow()
  await app.open()
  await makeRecordM(app)
  await app.openActiveRecord()
  await waitForParts(app, 2)
  const pdfFile = await download(page, () => app.button('session.exportAsPdf').click())
  const evidenceFile = await download(page, () => app.button('evidenceFile.download').click())
  const evidence = evidenceFile.json<EvidenceFile>()
  expect(evidence.links.map((l) => l.kind)).toEqual(['arrival', 'arrival_context'])
  const devKey = evidence.links.every((l) => l.key_alias === DEV_KEY_ALIAS)

  // The reader's page: /verify's link.
  const reader = await context.newPage()
  await reader.goto(`${APP_PATH}?check=open`)
  await expect(reader.getByRole('heading', { level: 1, name: exactly('fileCheck.title') })).toBeVisible()
  await expect(reader).toHaveURL(new RegExp(`${APP_PATH.replace(/\//g, '\\/')}$`))
  const left: string[] = []
  reader.on('request', (r) => {
    const sameSite = new URL(r.url()).origin === new URL(reader.url()).origin
    if (r.method() !== 'GET' || !sameSite) left.push(`${r.method()} ${r.url()}`)
  })
  const input = reader.getByTestId('evidence-file-input')
  const status = reader.getByRole('status')
  const alert = reader.getByRole('alert')

  // The file as it was downloaded.
  await input.setInputFiles(evidenceFile.path)
  await expect(status).toContainText(evidenceFile.name)
  await expect(status).toContainText(devKey ? t('chain.checkDevKey') : t('chain.checkValid', { count: 2 }))
  await expect(alert).toHaveText('')
  const parts = reader.getByRole('list').first().getByRole('listitem')
  await expect(parts).toHaveCount(2)
  await expect(parts.nth(0)).toContainText(t('chain.kind.arrival'))
  await expect(parts.nth(1)).toContainText(t('chain.kind.arrivalContext'))
  if (!devKey) await expect(reader.getByText(exactly('verifier.link.valid'))).toHaveCount(2)
  await expect(reader.getByText(exactly('verifier.photo.matches'))).toHaveCount(2)

  // One photo changed: the photo isn't the one signed, and the summary says a part or photo failed.
  const changedPath = testInfo.outputPath('evidence-photo-changed.json')
  writeFileSync(changedPath, JSON.stringify(tamperEvidence(evidenceFile.path, { photo: 'condition-front' }), null, 2))
  await input.setInputFiles(changedPath)
  await expect(status).toContainText(t('chain.checkProblem'))
  await expect(reader.getByText(exactly('verifier.photo.differs'))).toHaveCount(1)

  // The record's PDF: checked with the commands, not here.
  await input.setInputFiles(pdfFile.path)
  await expect(alert).toHaveText(t('fileCheck.isPdf'))
  await expect(status).toHaveText('')

  // A file that isn't an evidence file.
  const otherPath = testInfo.outputPath('not-evidence.json')
  writeFileSync(otherPath, JSON.stringify({ format: 'something-else', links: [] }))
  await input.setInputFiles(otherPath)
  await expect(alert).toHaveText(t('fileCheck.unreadable'))

  // The PDF note points at the signature check page, in a new tab.
  const verifyLink = reader.locator('a[href^="/verify/"]')
  await expect(verifyLink).toHaveAttribute('href', '/verify/')
  await expect(verifyLink).toHaveAttribute('target', '_blank')

  // Nothing left the page: no upload, and no request to another site.
  expect(left).toEqual([])
})

test('[check] /verify\'s first section opens the check, and a language\'s page opens it in that language', async ({ page }) => {
  const res = await page.request.get('/verify/')
  test.skip(res.status() === 404, 'this site serves no /verify page (a dev server)')
  await page.goto('/verify/')
  const button = page.locator('main section.quick-check a.quick-check-button')
  await expect(button).toHaveText(t('fileCheck.title'))
  await button.click()
  await expect(page.getByRole('heading', { level: 1, name: exactly('fileCheck.title') })).toBeVisible()

  await page.goto('/verify/ko/')
  await page.locator('main section.quick-check a.quick-check-button').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await expect(page.getByRole('heading', { level: 1, name: lt('ko', 'fileCheck.title') })).toBeVisible()
})
