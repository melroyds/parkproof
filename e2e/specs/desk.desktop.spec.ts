// The desk session (plan session "desk", the desk tester at a computer), on
// the emulated desktop Chrome, for the steps that need no account:
//   D3 to D9   the evidence file and the PDF of a record made in the test,
//              checked in Node (and with openssl and certutil when the
//              machine has them), following the /verify/ page's own commands
//   D10        the "Include permit details" tick, unticked and ticked: a
//              "Permit displayed" photo, and a record saved with a permit
//              answer (plan photo 4, replayed from the E and F writer's
//              recording, with the same Area 25 permit saved)
//   D11        the website: no em-dashes, no banned claims, "verif" only in
//              openssl's words, the accuracy page
//   D12        the link preview's image and text
// Record M is made here the way IP2 makes it on the iPhone (no sign,
// condition photos Front and Rear with a damage note), plus IP8's proof
// photo from the library, so it has the three parts D3 names. No AI call:
// a no-sign record needs no sign read. Signing is live.
//
// Left for a person:
// - D1 and D2 (reminders on another device): they need real push and an
//   account.
// - D3 on the real desktop with Record M from the real iPhone (here a
//   record made in this browser). D4, copying the file into an empty folder
//   as evidence.json, is done here in Node, and asks nothing more.
// - D5 and D9 in a real PowerShell window. Here the page's PowerShell lines
//   are followed in Node, and openssl runs when the machine has it; the
//   test notes the two snags the plan lists (openssl's path in Git for
//   Windows, the "\" line break) when the page doesn't mention them.
// - D12 in a real chat app. Here the page's preview tags and image are
//   checked, and the image is attached to the report: the "SIGNED RECORD"
//   card was read by eye once and its bytes pinned.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  test,
  expect,
  photos,
  download,
  verifyEvidence,
  verifyEvidenceFile,
  tamperEvidence,
  fetchPublicKey,
  REPO_PUBLIC_KEY_PEM,
  t,
  exactly,
  containing,
  startsWith,
  BASE_URL,
  type EvidenceFile,
} from '../support/test'
import { canonicalize } from '../../lambda/addendum-schema.js'
import { REPO_ROOT } from '../support/env'
import {
  BANNED_WEB_CLAIMS,
  PERMIT_AREA,
  SHARED_PERMIT_RECORDING,
  addProofPhoto,
  addResidentPermit,
  base64Block,
  certutilDecode,
  certutilSha256,
  emDashesIn,
  fillLoggerAndSave,
  findOpenssl,
  hasCertutil,
  jqPaths,
  makeRecordM,
  opensslVerify,
  pngSize,
  powershellPaths,
  readPdf,
  resolvePath,
  runWriteAllBytes,
  saveFromAnswer,
  sha256Hex,
  squash,
  verifWords,
  verifiesWith,
  visibleText,
  waitForParts,
} from '../support/area-kd'

/**
 * The link preview image as it was read by eye on 6 Dec 2026: the "SIGNED
 * RECORD" card, "You can park", no "verified" anywhere. If the image
 * changes, look at the attached copy and, if it still makes no verified
 * claim, update this.
 */
const REVIEWED_OG_IMAGE_SHA256 = 'f2d05875e2e6a2d405f0fa417940cbd7372ebaefdfabf4cedf69b90ade326868'

/** The languages that have their own /verify/ page (Italian's verifica is just "check", D11 leaves it out of the verif search). */
const VERIFY_LANGUAGES = ['zh-CN', 'vi', 'id', 'ko', 'el', 'hi', 'pa'] as const

test('[D3][D4][D5][D6][D7][D8][D9] a record made here: every signature, the chain and the photos check out from the evidence file and the PDF, and a changed payload fails', async ({
  app,
  page,
  context,
}, testInfo) => {
  test.slow()
  const note = (description: string) => testInfo.annotations.push({ type: 'note', description })
  await app.open()

  // Record M, as IP2 makes it: no sign, Front and Rear with a damage note.
  await makeRecordM(app)
  await app.openActiveRecord()
  await waitForParts(app, 2)
  // IP8's proof photo: a payment confirmation from the library.
  await addProofPhoto(app, { from: 'library', photo: photos.conditionDetail })

  // D3: SIGNED PARTS OF THIS RECORD says 3 parts signed: Arrival, Details at parking, Proof of payment or permit.
  await waitForParts(app, 3)
  await page.getByRole('button', { name: containing('chain.heading') }).click()
  const panel = page.getByRole('list').filter({ has: page.getByText(exactly('chain.kind.arrival')) })
  for (const kind of ['arrival', 'arrivalContext', 'compliance']) {
    await expect(panel.getByText(exactly(`chain.kind.${kind}`))).toBeVisible()
  }
  await expect(panel.getByText(containing('chain.signedAt'))).toHaveCount(3)
  await expect(page.getByText(exactly('verifier.link.pending'))).toHaveCount(0)

  // D3: Export as PDF, then Download evidence file.
  const pdfFile = await download(page, () => app.button('session.exportAsPdf').click())
  expect(pdfFile.name).toMatch(/^parkproof-[0-9a-f]{8}\.pdf$/)
  const evidenceFile = await download(page, () => app.button('evidenceFile.download').click())
  expect(evidenceFile.name).toMatch(/^parkproof-evidence-[0-9a-f]{8}\.json$/)
  await expect(page.getByText(containing('evidenceFile.photosMissing', { count: 2 }))).toHaveCount(0)
  await expect(page.getByText(containing('evidenceFile.photosMissing', { count: 1 }))).toHaveCount(0)
  const evidence = evidenceFile.json<EvidenceFile>()
  expect(evidence.record_id.slice(0, 8)).toBe(evidenceFile.name.slice('parkproof-evidence-'.length, -'.json'.length))
  expect(evidence.links.map((l) => [l.name, l.kind])).toEqual([
    ['0', 'arrival'],
    ['1', 'arrival_context'],
    ['2', 'compliance'],
  ])
  expect(evidence.parts_not_signed).toEqual([])
  expect(evidence.photos.map((p) => p.bytes)).toEqual(['included', 'included', 'included'])

  // The whole file, checked independently of the app: every signature, the chain, every photo.
  const report = await verifyEvidence(evidenceFile.path)
  expect(report.problems).toEqual([])
  expect(report.links.map((l) => l.signature)).toEqual(['valid', 'valid', 'valid'])
  expect(report.photosChecked).toBe(3)
  expect(report.ok).toBe(true)

  // D4: the file in an empty folder, as evidence.json.
  const work = testInfo.outputPath('powershell-folder')
  mkdirSync(work, { recursive: true })
  copyFileSync(evidenceFile.path, path.join(work, 'evidence.json'))
  const openssl = findOpenssl()
  if (!openssl) note('openssl not found on this machine: the Node check stands in for each openssl step.')
  if (!hasCertutil) note('Not Windows: the Node decode and hash stand in for certutil.')

  // D5: the /verify/ page, "Using the evidence file instead of the PDF", "In PowerShell".
  const web = await context.newPage()
  await web.goto('/verify/')
  await expect(web.getByRole('heading', { name: 'Using the evidence file instead of the PDF' })).toBeVisible()
  await expect(web.getByText('In PowerShell:', { exact: true })).toBeVisible()
  const blocks = await web.locator('pre').allInnerTexts()
  const block = (needle: string) => {
    const found = blocks.find((b) => b.includes(needle))
    if (!found) throw new Error(`The /verify/ page has no command block with ${needle}`)
    return found
  }
  const fileBlock = block('$e.links[0].canonical_payload_base64')
  const photoBlock = block('$e.photos[0].bytes_base64')
  const opensslBlock = block('openssl dgst -sha256 -verify')
  // Every field the page's commands read is in the file (PowerShell and jq alike).
  for (const expression of [...blocks.flatMap(powershellPaths), ...blocks.flatMap(jqPaths)]) {
    expect(resolvePath(evidence, expression), `the page reads ${expression} from the evidence file`).toBeDefined()
    expect(resolvePath(evidence, expression), `the page reads ${expression} from the evidence file`).not.toBeNull()
  }
  // The page's lines, followed: link0-payload.txt and link0-sig.bin.
  expect(runWriteAllBytes(fileBlock, evidence, work)).toEqual(['link0-payload.txt', 'link0-sig.bin'])
  const link0Payload = readFileSync(path.join(work, 'link0-payload.txt'))
  expect(link0Payload.toString('utf8')).toBe(evidence.links[0].canonical_payload)
  // curl.exe -O https://www.parkproof.com.au/parkproof-public-key.pem: the key as served, byte for byte.
  const keyUrl = /curl(?:\.exe)? -O (\S+)/.exec(blocks.join('\n'))?.[1]
  expect(keyUrl).toBe('https://www.parkproof.com.au/parkproof-public-key.pem')
  const served = await page.request.get(`${BASE_URL}/parkproof-public-key.pem`)
  expect(served.status()).toBe(200)
  const servedPem = await served.text()
  expect(servedPem, 'the published key is the repo key, byte for byte (no CR)').toBe(REPO_PUBLIC_KEY_PEM)
  writeFileSync(path.join(work, 'parkproof-public-key.pem'), servedPem)
  // openssl dgst -sha256 -verify parkproof-public-key.pem -signature link0-sig.bin link0-payload.txt, on one line.
  const opensslLine = opensslBlock
    .replace(/\\\r?\n\s*/g, ' ')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith('openssl dgst -sha256 -verify'))
  expect(opensslLine?.trim().split(/\s+/)).toEqual([
    'openssl', 'dgst', '-sha256', '-verify', 'parkproof-public-key.pem', '-signature', 'link0-sig.bin', 'link0-payload.txt',
  ])
  const link0Sig = readFileSync(path.join(work, 'link0-sig.bin'))
  expect(verifiesWith(servedPem, link0Payload, link0Sig), 'link 0 verifies in Node').toBe(true)
  if (openssl) {
    const result = opensslVerify(openssl, work, { pem: 'parkproof-public-key.pem', sig: 'link0-sig.bin', payload: 'link0-payload.txt' })
    expect(result.output).toBe('Verified OK')
  }
  // The plan's two snags: note whether the page prepares a PowerShell user for them.
  const pageText = await web.locator('body').innerText()
  if (!/Git\\usr\\bin|Git\/usr\/bin/i.test(pageText)) {
    note("D5: the page doesn't say where Git for Windows keeps openssl (C:\\Program Files\\Git\\usr\\bin).")
  }
  if (opensslBlock.includes('\\\n') && !/one line/i.test(pageText)) {
    note('D5: the page prints the openssl command split with "\\", which PowerShell doesn\'t understand, and doesn\'t say to type it on one line.')
  }

  // D6: the PDF route. Link 1's base64 blocks, as printed in the appendix, decoded with certutil and checked with openssl.
  const pdf = readPdf(pdfFile.bytes())
  expect(pdf.pageCount).toBeGreaterThanOrEqual(2)
  const payloadBlock = base64Block(pdf, t('pdf.signature.payloadB64Header', { file: 'link1-payload.b64' }))
  const sigBlock = base64Block(pdf, t('pdf.signature.signatureBlobHeader', { file: 'link1-sig.b64' }))
  writeFileSync(path.join(work, 'link1-payload.b64'), payloadBlock.lines.join('\r\n') + '\r\n')
  writeFileSync(path.join(work, 'link1-sig.b64'), sigBlock.lines.join('\r\n') + '\r\n')
  if (hasCertutil) {
    certutilDecode(work, 'link1-payload.b64', 'link1-payload.txt')
    certutilDecode(work, 'link1-sig.b64', 'link1-sig.bin')
  } else {
    writeFileSync(path.join(work, 'link1-payload.txt'), Buffer.from(payloadBlock.value, 'base64'))
    writeFileSync(path.join(work, 'link1-sig.bin'), Buffer.from(sigBlock.value, 'base64'))
  }
  const link1Payload = readFileSync(path.join(work, 'link1-payload.txt'))
  const link1Sig = readFileSync(path.join(work, 'link1-sig.bin'))
  expect(link1Payload.toString('utf8'), "the PDF's link 1 is the evidence file's link 1").toBe(evidence.links[1].canonical_payload)
  expect(link1Sig.toString('base64')).toBe(evidence.links[1].signature_base64)
  expect(verifiesWith(servedPem, link1Payload, link1Sig), 'link 1 from the PDF verifies in Node').toBe(true)
  if (openssl) {
    const result = opensslVerify(openssl, work, { pem: 'parkproof-public-key.pem', sig: 'link1-sig.bin', payload: 'link1-payload.txt' })
    expect(result.output).toBe('Verified OK')
  }
  // The Windows paragraph the D6 commands come from.
  expect(pdf.flat).toContain(squash(t('pdf.signature.verifyWindows')))
  expect(pdf.flat).toContain('certutil -decode link0-payload.b64 link0-payload.txt')

  // D7: the chain. Link 0's payload hash is parent_payload_sha256 in link 1.
  const link0Hash = hasCertutil ? certutilSha256(work, 'link0-payload.txt') : sha256Hex(link0Payload)
  expect(link0Hash).toBe(sha256Hex(link0Payload))
  const link1 = JSON.parse(link1Payload.toString('utf8')) as { parent_payload_sha256: string; data: { photos: Array<{ sha256: string }> } }
  expect(link1.parent_payload_sha256).toBe(link0Hash)

  // D8: "Check the photos", "On Windows": photo1.jpg from the file, hashed, and where it's signed.
  expect(runWriteAllBytes(photoBlock, evidence, work)).toEqual(['photo1.jpg'])
  const photoHash = hasCertutil ? certutilSha256(work, 'photo1.jpg') : sha256Hex(readFileSync(path.join(work, 'photo1.jpg')))
  expect(photoHash).toBe(evidence.photos[0].sha256)
  // Record M has no sign or car photo, so its first photo is a condition photo, signed once: link 1, data.photos.
  expect(evidence.photos[0].role).toBe('condition-front')
  expect(evidence.photos[0].signed_in).toEqual([{ link: '1', field: 'data.photos' }])
  expect(link1Payload.toString('utf8')).toContain(photoHash)
  expect(link1.data.photos.map((p) => p.sha256)).toContain(photoHash)

  // D9: one character changed in link0-payload.txt, and the check fails.
  const changed = Buffer.from(link0Payload)
  const digit = changed.findIndex((b, i) => b >= 0x30 && b <= 0x39 && i > changed.indexOf('"arrived_at"'))
  changed[digit] = changed[digit] === 0x39 ? 0x30 : changed[digit] + 1
  writeFileSync(path.join(work, 'link0-payload.txt'), changed)
  expect(verifiesWith(servedPem, changed, link0Sig), 'a changed payload fails in Node').toBe(false)
  if (openssl) {
    const result = opensslVerify(openssl, work, { pem: 'parkproof-public-key.pem', sig: 'link0-sig.bin', payload: 'link0-payload.txt' })
    expect(result.ok).toBe(false)
    expect(result.output).toContain('Verification failure')
  }
  // The same in the file itself: a changed payload, a changed signature, a changed photo, a missing link.
  const pem = await fetchPublicKey()
  expect(verifyEvidenceFile(tamperEvidence(evidenceFile.path, { payloadOf: '0' }), pem).links[0].signature).toBe('invalid')
  expect(verifyEvidenceFile(tamperEvidence(evidenceFile.path, { signatureOf: '1' }), pem).links[1].signature).toBe('invalid')
  const photoChanged = verifyEvidenceFile(tamperEvidence(evidenceFile.path, { photo: 'condition-front' }), pem)
  expect(photoChanged.photos.find((p) => p.role === 'condition-front')?.matches).toBe(false)
  expect(verifyEvidenceFile(tamperEvidence(evidenceFile.path, { dropLink: '0' }), pem).ok).toBe(false)

  await testInfo.attach('evidence.json', { path: evidenceFile.path, contentType: 'application/json' })
  await testInfo.attach(pdfFile.name, { path: pdfFile.path, contentType: 'application/pdf' })
  await web.close()
})

test('[D10] Include permit details: a "Permit displayed" photo is withheld from the evidence file until it is ticked', async ({
  app,
  page,
}) => {
  test.slow()
  await app.open()
  // A record with nothing but a proof photo marked "Permit displayed" (camera, so the type can be chosen).
  await app.openScanner()
  await app.tap('scanner.noSignHere')
  await app.tap('scanner.noSignSkip')
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await fillLoggerAndSave(app)
  await app.doneWithReminders()
  await app.openActiveRecord()
  await waitForParts(app, 2)
  await addProofPhoto(app, { from: 'camera', photo: photos.conditionDetail, type: 'permitDisplayed' })
  await waitForParts(app, 3)

  const tick = page.getByRole('checkbox', { name: startsWith('evidenceFile.includePermit') })
  await expect(tick).toBeVisible()
  await expect(tick).not.toBeChecked()

  // Unticked: "permit": null, and the permit photo's bytes withheld.
  const unticked = await download(page, () => app.button('evidenceFile.download').click())
  const without = unticked.json<EvidenceFile>()
  expect(without.permit).toBeNull()
  const withheld = without.photos.find((p) => p.role === 'compliance')
  expect(withheld?.bytes).toBe('withheld_permit')
  expect(withheld?.bytes_base64).toBeNull()
  // Its fingerprint is still signed, and everything else still checks out.
  expect((await verifyEvidence(without)).problems).toEqual([])

  // Ticked: the permit photo's bytes are in, and they hash to the signed fingerprint.
  await tick.check()
  const ticked = await download(page, () => app.button('evidenceFile.download').click())
  const withPermit = ticked.json<EvidenceFile>()
  const included = withPermit.photos.find((p) => p.role === 'compliance')
  expect(included?.bytes).toBe('included')
  expect(sha256Hex(Buffer.from(included?.bytes_base64 ?? '', 'base64'))).toBe(withheld?.sha256)
  const report = await verifyEvidence(withPermit)
  expect(report.problems).toEqual([])
  expect(report.photosChecked).toBe(1)
  // No permit answer on this record, so there are no permit details to add (the next test has one).
  expect(withPermit.permit).toBeNull()
})

test('[D10] Include permit details: a record saved with a permit answer gives its permit details only when ticked, and they match the signed commitment', async ({
  app,
  page,
}) => {
  test.slow()
  await app.open()
  // E7's permit, then plan photo 4 (Permit Zone Area 25), answered Yes to "Is this permit for this car...?" (F9).
  await addResidentPermit(app)
  expect(await app.scanSign(photos.permitArea25, { recording: SHARED_PERMIT_RECORDING })).toBe('result')
  const question = page.getByRole('group', { name: exactly('result.permit.forThisCarQuestion') })
  await question.getByText(exactly('common.yes')).click()
  await saveFromAnswer(app)
  await app.doneWithReminders()
  // No expiry on a permit zone at all times, so it opens from History.
  await app.openHistory()
  await page.getByRole('main').getByRole('button', { name: /^(?!\s*←)/ }).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await waitForParts(app, 2)

  const tick = page.getByRole('checkbox', { name: startsWith('evidenceFile.includePermit') })
  await expect(tick).not.toBeChecked()
  const unticked = (await download(page, () => app.button('evidenceFile.download').click())).json<EvidenceFile>()
  expect(unticked.permit).toBeNull()
  // The signed details carry a commitment to the permit, not the permit (N3).
  const link1 = JSON.parse(unticked.links[1].canonical_payload) as { data: { permit_commitment: string | null } }
  expect(link1.data.permit_commitment).toMatch(/^[0-9a-f]{64}$/)
  const signedText = unticked.links.map((l) => l.canonical_payload).join('\n')
  expect(signedText).not.toContain('permit_context')
  expect(signedText).not.toContain('permit_salt')

  await tick.check()
  const ticked = (await download(page, () => app.button('evidenceFile.download').click())).json<EvidenceFile>()
  const permit = ticked.permit as { permit_context: { type: string; area: string | null }; permit_salt: string; commitment_input: string; signed_in: string | null }
  expect(permit).not.toBeNull()
  expect(permit.permit_context.type).toBe('resident')
  expect(permit.permit_context.area).toBe(PERMIT_AREA)
  expect(permit.signed_in).toBe('1')
  expect(signedText).not.toContain(permit.permit_salt)
  // Anyone can check the details against the signed record: salt plus canonical details, hashed, is the commitment.
  expect(permit.commitment_input).toBe(permit.permit_salt + canonicalize(permit.permit_context))
  expect(sha256Hex(permit.commitment_input)).toBe(link1.data.permit_commitment)
  expect((await verifyEvidence(ticked)).problems).toEqual([])
})

test('[D11] the website: no em-dashes, no banned claims, "verif" only in openssl\'s words, and the accuracy page', async ({ page }) => {
  const pages = ['/', '/verify/', '/verify/zh-CN/', '/accuracy/']
  for (const url of pages) {
    await page.goto(url)
    await page.waitForLoadState('load')
    const text = await visibleText(page)
    expect(text.length, `${url} has text`).toBeGreaterThan(500)
    expect(emDashesIn(text), `em-dashes on ${url}`).toEqual([])
    for (const claim of BANNED_WEB_CLAIMS) {
      expect(text.toLowerCase().includes(claim.toLowerCase()), `"${claim}" on ${url}`).toBe(false)
    }
    expect(verifWords(text), `"verif" words on ${url} that aren't openssl's`).toEqual([])
  }

  // The accuracy page has no numbers yet, and says so.
  await page.goto('/accuracy/')
  await expect(
    page.getByText('No numbers yet. The first numbers will appear here once a held-out set of signs has been labelled and tested.'),
  ).toBeVisible()

  // It's linked from the landing footer only.
  await page.goto('/')
  const accuracyLinks = page.locator('a[href*="accuracy"]')
  await expect(accuracyLinks.first()).toBeAttached()
  const total = await accuracyLinks.count()
  await expect(page.getByRole('contentinfo').locator('a[href*="accuracy"]')).toHaveCount(total)
  await page.goto('/verify/')
  await expect(page.locator('a[href*="accuracy"]')).toHaveCount(0)

  // Every other language's verify page: no em-dashes. (Italian is left out of the verif search only.)
  for (const code of [...VERIFY_LANGUAGES, 'it']) {
    await page.goto(`/verify/${code}/`)
    await expect(page.locator('html')).toHaveAttribute('lang', code)
    const text = await visibleText(page)
    expect(emDashesIn(text), `em-dashes on /verify/${code}/`).toEqual([])
    for (const claim of BANNED_WEB_CLAIMS) {
      expect(text.toLowerCase().includes(claim.toLowerCase()), `"${claim}" on /verify/${code}/`).toBe(false)
    }
    if (code !== 'it') expect(verifWords(text), `"verif" words on /verify/${code}/`).toEqual([])
  }
})

test('[D12] the link preview: its image is the reviewed "SIGNED RECORD" card and nothing in it claims "verified"', async ({ page }, testInfo) => {
  await page.goto('/?v=11')
  const meta = async (selector: string) => page.locator(selector).first().getAttribute('content')
  const image = await meta('meta[property="og:image"]')
  const preview = {
    title: await meta('meta[property="og:title"]'),
    description: await meta('meta[property="og:description"]'),
    imageAlt: await meta('meta[property="og:image:alt"]'),
    twitterTitle: await meta('meta[name="twitter:title"]'),
    twitterDescription: await meta('meta[name="twitter:description"]'),
    twitterImage: await meta('meta[name="twitter:image"]'),
  }
  for (const [name, value] of Object.entries(preview)) {
    expect(value, `${name} is set`).toBeTruthy()
    expect(value ?? '', `${name} says nothing "verif..."`).not.toMatch(/verif/i)
  }
  expect(image).toMatch(/^https:\/\/www\.parkproof\.com\.au\/og-image\.png(?:\?.*)?$/)
  expect(preview.twitterImage).toBe(image)

  const response = await page.request.get(image ?? '')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toBe('image/png')
  const bytes = await response.body()
  const size = pngSize(bytes)
  expect(size).toEqual({
    width: Number(await meta('meta[property="og:image:width"]')),
    height: Number(await meta('meta[property="og:image:height"]')),
  })
  await testInfo.attach('og-image.png', { body: bytes, contentType: 'image/png' })
  // The image is the repo's, and the one read by eye.
  expect(bytes.equals(readFileSync(path.join(REPO_ROOT, 'public', 'og-image.png'))), 'the live image is public/og-image.png').toBe(true)
  expect(sha256Hex(bytes), 'the live image is the reviewed "SIGNED RECORD" card').toBe(REVIEWED_OG_IMAGE_SHA256)
})
