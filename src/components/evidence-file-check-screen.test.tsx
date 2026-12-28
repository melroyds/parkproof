// @vitest-environment happy-dom
//
// "Check an evidence file" (design audit F31): the screen /verify's button
// opens. A reader picks a file (or drops it), and sees each signed part and
// each photo checked, in the record screen's own words where they fit and
// "this file" where those say "this device". A PDF, a file that isn't one
// ParkProof writes and a file someone changed each get their own words. The
// files are written by the real evidence file code for chains signed by the
// real Lambda handler with a local test key (lib/test-support/
// evidence-file-fixture.ts), which the screen is told to trust.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { evidenceFileJson, type EvidenceFile } from '../lib/evidence-bundle'
import { DEV_KEY_ALIAS } from '../lib/evidence-chain'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { formatInZone } from '../lib/time-format'
import { resetVerifierForTests } from '../lib/verify'
import {
  createFileSigner,
  evidenceFileFor,
  signedRecord,
  toBase64,
  type FileSigner,
} from '../lib/test-support/evidence-file-fixture'
import EvidenceFileCheck from './EvidenceFileCheck'

let signer: FileSigner
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)
const asFile = (text: string, name = 'parkproof-evidence-1a2b3c4d.json', type = 'application/json') =>
  new File([text], name, { type })
const copy = (file: EvidenceFile): EvidenceFile => JSON.parse(JSON.stringify(file)) as EvidenceFile

function renderScreen(onBack = vi.fn()) {
  render(
    <EvidenceFileCheck onBack={onBack} backLabelKey="common.backToHome" checkOptions={{ publicKeys: [signer.publicKey] }} />,
  )
  return onBack
}

const input = () => screen.getByTestId('evidence-file-input') as HTMLInputElement
const status = () => screen.getByRole('status')
const alert = () => screen.getByRole('alert')

/** The reader picks a file, and the check finishes. */
async function pick(file: File) {
  fireEvent.change(input(), { target: { files: [file] } })
  await waitFor(() => expect(screen.getByRole('button', { name: t('fileCheck.choose') })).toBeTruthy())
}

/** A file, written by the record screen, for a fresh chain. */
async function goodFile(keyAlias?: string): Promise<EvidenceFile> {
  return evidenceFileFor(await signedRecord(signer, keyAlias))
}

beforeAll(async () => {
  signer = await createFileSigner()
})

beforeEach(async () => {
  await i18n.changeLanguage('en')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  resetVerifierForTests()
})

afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('before a file is picked', () => {
  it('says what it does and that nothing is uploaded, offers the file, and points PDF readers to /verify', () => {
    const onBack = renderScreen()
    expect(screen.getByRole('heading', { level: 1, name: t('fileCheck.title') })).toBeTruthy()
    expect(screen.getByText(t('fileCheck.intro'))).toBeTruthy()
    const choose = screen.getByRole('button', { name: t('fileCheck.choose') })
    expect(choose.getAttribute('aria-disabled')).toBeNull()
    expect(input().getAttribute('accept')).toBe('.json,application/json')
    // The PDF note, with its link to the signature check page in this language.
    const link = screen.getByRole('link', { name: 'signature check page' })
    expect(link.getAttribute('href')).toBe('/verify/')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.closest('p')?.textContent).toBe(
      "A PDF can't be checked here. Use the commands on the signature check page, or ask the driver for the evidence file.",
    )
    // What a signature shows, and what it doesn't.
    expect(screen.getByText(t('chain.intro'))).toBeTruthy()
    // Both message regions are on the page already, and empty.
    expect(alert().textContent).toBe('')
    expect(status().textContent).toBe('')
    fireEvent.click(screen.getByRole('button', { name: t('common.backToHome') }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('in Korean, its words and its link to the Korean signature check page', async () => {
    await i18n.changeLanguage('ko')
    renderScreen()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(i18n.t('fileCheck.title'))
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toBe('Check an evidence file')
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href')?.startsWith('/verify/'))
    expect(link?.getAttribute('href')).toBe('/verify/ko/')
  })
})

describe('a file ParkProof wrote', () => {
  it('each part is signed by ParkProof at its time in the record zone, valid, and each photo matches', async () => {
    renderScreen()
    const regionBefore = status()
    await pick(asFile(evidenceFileJson(await goodFile())))
    // The summary lands in the status region that was there before it.
    expect(status()).toBe(regionBefore)
    expect(within(status()).getByText('parkproof-evidence-1a2b3c4d.json')).toBeTruthy()
    expect(within(status()).getByText(t('chain.checkValid', { count: 4 }))).toBeTruthy()
    expect(alert().textContent).toBe('')

    const [partList, photoList] = screen.getAllByRole('list')
    expect([partList.tagName, photoList.tagName]).toEqual(['OL', 'UL'])
    const parts = within(partList).getAllByRole('listitem')
    expect(parts.map((li) => li.querySelector('p')?.textContent)).toEqual(
      ['arrival', 'arrivalContext', 'condition', 'departure'].map((k) => t(`chain.kind.${k}`)),
    )
    for (const part of parts) {
      expect(part.textContent).toContain('Signed by ParkProof at ')
      // Parked in Perth: Western Australia's time, not the default zone's (Melbourne, AEDT in December).
      expect(part.textContent).toContain('AWST')
      expect(part.textContent).toContain(t('verifier.link.valid'))
    }
    expect(screen.getAllByText(t('verifier.photo.matches'))).toHaveLength(3)
    expect(screen.getByText(t('chain.photoRole.sign'))).toBeTruthy()
    expect(screen.getByText(t('chain.photoRole.conditionFront'))).toBeTruthy()
    expect(screen.getByText(t('chain.photoRole.returnRear'))).toBeTruthy()
  })

  // The record screen's times follow the app's language (design audit F25), and so do these, in the record's
  // zone, whose name stays as it is there. The tab names the screen (audit A11Y-16).
  it("in Greek, each part's signing time is in Greek, in the record's zone, and the tab names the screen", async () => {
    await i18n.changeLanguage('el')
    renderScreen()
    expect(document.title).toBe(`${t('fileCheck.title')} · ParkProof`)
    const file = await goodFile()
    await pick(asFile(evidenceFileJson(file)))
    const signed = file.links.map((link) => (JSON.parse(link.canonical_payload) as { signed_at: string }).signed_at)
    const parts = within(screen.getAllByRole('list')[0]).getAllByRole('listitem')
    expect(parts).toHaveLength(signed.length)
    parts.forEach((part, i) => {
      const greek = formatInZone(signed[i], 'Australia/Perth', { language: 'el' })
      expect(greek).toContain('AWST')
      expect(part.textContent).toContain(t('chain.signedAt', { time: greek }))
      expect(part.textContent).not.toContain(formatInZone(signed[i], 'Australia/Perth'))
    })
  })

  it('a photo the file has no bytes for: not in this file, with its signed fingerprint, and the summary says so', async () => {
    const record = await signedRecord(signer)
    const file = await evidenceFileFor(record, new Map([...record.photoBytes].filter(([sha]) => sha !== record.shas.rear)))
    renderScreen()
    await pick(asFile(evidenceFileJson(file)))
    expect(within(status()).getByText(t('fileCheck.validPhotosNotInFile', { count: 4 }))).toBeTruthy()
    expect(
      screen.getByText(`Photo not in this file. Signed fingerprint ${record.shas.rear.slice(0, 4)}…${record.shas.rear.slice(-4)}.`),
    ).toBeTruthy()
  })

  it('makes no network request', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    renderScreen()
    await pick(asFile(evidenceFileJson(await goodFile())))
    expect(within(status()).getByText(t('chain.checkValid', { count: 4 }))).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a dropped file is checked too', async () => {
    const text = evidenceFileJson(await goodFile())
    renderScreen()
    const screenBox = screen.getByRole('heading', { level: 1 }).parentElement as HTMLElement
    const dataTransfer = { files: [asFile(text)], types: ['Files'] }
    fireEvent.dragOver(screenBox, { dataTransfer })
    fireEvent.drop(screenBox, { dataTransfer })
    await waitFor(() => expect(within(status()).getByText(t('chain.checkValid', { count: 4 }))).toBeTruthy())
  })
})

describe('a file that was changed, or never was one', () => {
  it('a changed photo: the summary says a part or photo failed, and the photo is not the one signed', async () => {
    const file = copy(await goodFile())
    file.photos[1].bytes_base64 = toBase64(new TextEncoder().encode('a different photo'))
    renderScreen()
    await pick(asFile(evidenceFileJson(file)))
    expect(within(status()).getByText(t('chain.checkProblem'))).toBeTruthy()
    expect(screen.getByText(t('verifier.photo.differs'))).toBeTruthy()
  })

  it("a part taken out: the next part's place can't be checked, because the part before it is missing from this file", async () => {
    const file = copy(await goodFile())
    file.links.splice(2, 1)
    renderScreen()
    await pick(asFile(evidenceFileJson(file)))
    expect(screen.getByText(t('fileCheck.chainBroken'))).toBeTruthy()
    expect(t('fileCheck.chainBroken')).toContain('missing from this file')
  })

  it('a photo swapped in with its label changed: the signed one is not in the file, and the new one carries no signature', async () => {
    const file = copy(await goodFile())
    const swapped = new TextEncoder().encode('a photo someone else took')
    file.photos[1].bytes_base64 = toBase64(swapped)
    file.photos[1].sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', swapped)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    renderScreen()
    await pick(asFile(evidenceFileJson(file)))
    expect(within(status()).getByText(t('chain.checkProblem'))).toBeTruthy()
    expect(screen.getByText(t('fileCheck.photoUnsigned'))).toBeTruthy()
  })

  it('a development key is never valid', async () => {
    renderScreen()
    await pick(asFile(evidenceFileJson(await goodFile(DEV_KEY_ALIAS))))
    expect(within(status()).getByText(t('chain.checkDevKey'))).toBeTruthy()
    expect(screen.queryByText(t('verifier.link.valid'))).toBeNull()
    expect(screen.getAllByText(/with a development key, not ParkProof's published key/)).toHaveLength(4)
  })

  it('a file that is not an evidence file: the alert says so, and there is no result', async () => {
    renderScreen()
    await pick(asFile('{"hello": "world"}'))
    expect(alert().textContent).toBe(t('fileCheck.unreadable'))
    expect(status().textContent).toBe('')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('a PDF: the alert says a PDF is checked with the commands, or with the evidence file', async () => {
    renderScreen()
    await pick(asFile('%PDF-1.3 ...', 'parkproof-record.pdf', 'application/pdf'))
    expect(alert().textContent).toBe(t('fileCheck.isPdf'))
  })

  it("the file's name is shown as text, never as markup", async () => {
    const name = '<img src=x onerror="window.hacked=1">.json'
    renderScreen()
    await pick(asFile(evidenceFileJson(await goodFile()), name))
    expect(within(status()).getByText(name)).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
    expect((window as unknown as { hacked?: number }).hacked).toBeUndefined()
  })
})

describe('while a file is checked', () => {
  it('the button says so and takes no more files until it is done (aria-disabled, so focus stays on it)', async () => {
    const good = evidenceFileJson(await goodFile())
    renderScreen()
    // A file that is quick to refuse first, then a good one that takes longer
    // to check: if both ran, the good one's result would land last.
    fireEvent.change(input(), { target: { files: [asFile('not json', 'first.json')] } })
    const busy = screen.getByRole('button', { name: t('chain.checking') })
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.hasAttribute('disabled')).toBe(false)
    // The second file, picked while the first is checked, is ignored.
    fireEvent.change(input(), { target: { files: [asFile(good, 'second.json')] } })
    await waitFor(() => expect(alert().textContent).toBe(t('fileCheck.unreadable')))
    // Long enough for the good file's check to have landed, had it run.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(alert().textContent).toBe(t('fileCheck.unreadable'))
    expect(status().textContent).toBe('')
    expect(screen.getByRole('button', { name: t('fileCheck.choose') }).getAttribute('aria-disabled')).toBeNull()
  })
})
