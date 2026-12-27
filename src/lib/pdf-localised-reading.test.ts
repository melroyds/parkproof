// @vitest-environment happy-dom
//
// The sign reader's words in the driver's language, in the evidence PDF
// (design audit F4). Since the reader writes the side question's options
// and its notes in the app's language, a new record can carry a Chinese side
// label (link 0's chosen_label) and a Hindi note (the arrival context's
// sign_issues), signed as they came. The PDF prints both through the typed
// text path (pdf-text.ts), like a name or a note the driver types: here a
// record with both is exported in English, Chinese and Hindi, and every
// word reads back whole, drawn in the right glyphs, with no empty box and no
// error from jsPDF (which swallows an error it hits while drawing and says
// so on the console).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ endpointUrl: (p: string) => `/api${p}` }))

// Every PDF made, and no real download.
const { docs } = vi.hoisted(() => ({ docs: [] as unknown[] }))
vi.mock('jspdf', async (importOriginal) => {
  const mod = await importOriginal<typeof import('jspdf')>()
  function Recording(...args: ConstructorParameters<typeof mod.jsPDF>) {
    const doc = new mod.jsPDF(...args)
    ;(doc as unknown as { save: () => unknown }).save = () => doc
    docs.push(doc)
    return doc
  }
  Recording.API = mod.jsPDF.API
  return { ...mod, jsPDF: Recording, default: Recording }
})

import type { jsPDF } from 'jspdf'
import type { ParkingSession, SignedAddendum } from '../types'
import i18n from './i18n'
import { downloadPdf } from './pdf'
import { prefetchPdfFont } from './pdf-fonts'
import { record } from './test-support/pdf-records'
import { drawnText, isBox, stubPdfDownloads, wronglyDrawn } from './test-support/pdf-text'

/** The side the driver picked, as a reading in Chinese names it ("Right side"). */
const SIDE = '\u53F3\u4FA7'
/** A note as a reading in Hindi writes it ("The bottom plate is faded, the time doesn't show"). */
const NOTE =
  '\u0928\u0940\u091A\u0947 \u0915\u0940 \u092A\u094D\u0932\u0947\u091F \u092B\u0940\u0915\u0940 \u0939\u0948, \u0938\u092E\u092F \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u093E'

/** A signed record whose side label is Chinese and whose signed sign condition carries a Hindi note. */
function localisedRecord(): ParkingSession {
  const base = record({ name: 'Sam Lee', address: '12 King Street, Melbourne VIC 3000', note: 'Scratch on the rear bumper', letter: '' })
  const addenda = base.addenda!.map((link): SignedAddendum => {
    if (link.kind !== 'arrival_context') return link
    const data = { ...(link.data as unknown as Record<string, unknown>), sign_status: 'partially_obscured', sign_issues: [NOTE] }
    const payload = { ...JSON.parse(link.bundle!.canonical_payload), data }
    return { ...link, data: data as unknown as SignedAddendum['data'], bundle: { ...link.bundle!, canonical_payload: JSON.stringify(payload) } }
  })
  const link0 = { ...JSON.parse(base.signature!.canonical_payload), chosen_label: SIDE }
  return {
    ...base,
    chosen_label: SIDE,
    sign_status: 'partially_obscured',
    sign_issues: [NOTE],
    signature: { ...base.signature!, canonical_payload: JSON.stringify(link0) },
    addenda,
  }
}

beforeEach(async () => {
  docs.length = 0
  vi.spyOn(console, 'error')
  await stubPdfDownloads()
})
afterEach(async () => {
  expect(console.error).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('en')
})

describe("the reader's words in the driver's language, in the evidence PDF (audit F4)", () => {
  it.each(['en', 'zh-CN', 'hi'])('%s: the Chinese side and the Hindi note print whole, in the right glyphs, with no box', async (locale) => {
    const session = localisedRecord()
    await i18n.changeLanguage(locale)
    // As the record screen does: the font loader is told what the PDF prints that isn't the app's own words.
    await prefetchPdfFont(locale, session)
    downloadPdf(session, i18n.t, locale)
    expect(docs).toHaveLength(1)
    const runs = drawnText(docs[0] as jsPDF)

    const text = runs
      .map((run) => run.text)
      .join('')
      .replace(/[\s\u00a0]/g, '')
    const squeezed = (s: string) => s.replace(/[\s\u00a0]/g, '')
    // In their rows: the side, and the sign condition with the note.
    expect(text).toContain(squeezed(`${i18n.t('pdf.evidence.field.sideVariant')}${SIDE}`))
    expect(text).toContain(squeezed(i18n.t('pdf.evidence.signCondition.notes', { notes: NOTE })))
    // And in the signed payloads printed after them.
    expect(text).toContain(squeezed(`"chosen_label":"${SIDE}"`))
    expect(text).toContain(squeezed(`"sign_issues":["${NOTE}"]`))

    expect(await wronglyDrawn(runs)).toEqual([])
    expect(runs.filter(isBox).map((run) => run.text)).toEqual([])
  })
})
