// @vitest-environment happy-dom
//
// Hindi and Punjabi in the PDFs (pdf-shaping.ts and harfbuzz.ts), read back
// from the pages of finished PDFs. jsPDF on its own draws one glyph per
// character in typing order. That misspells about one Hindi word in four and
// one Punjabi word in five, and no check for missing characters can see it.
// So these check the glyphs themselves: a few known misprints written out by
// hand, and then every word against HarfBuzz's own JavaScript wrapper, which
// the app doesn't use.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ endpointUrl: (p: string) => `/api${p}` }))
vi.mock('./features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./features')>()),
  isWorkdayEnabled: () => true,
}))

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

import { jsPDF } from 'jspdf'
import hi from '../locales/hi.json'
import pa from '../locales/pa.json'
import type { ParkingSession, SignatureBundle } from '../types'
import i18n from './i18n'
import { base64Utf8, downloadAppealPdf, downloadFullExportPdf, downloadPdf } from './pdf'
import { downloadWorkdayPdf } from './pdf-workday'
import { prefetchPdfFont, registerPdfFonts } from './pdf-fonts'
import {
  drawnText,
  embeddedFont,
  harfbuzzShaper,
  outlinedGlyphs,
  readPdfFont,
  stubPdfDownloads,
  type DrawnText,
} from './test-support/pdf-text'

const LOCALES = {
  hi: {
    strings: hi.pdf,
    family: 'NotoSansDevanagari',
    file: 'NotoSansDevanagari.ttf',
    script: 'Deva',
    // What a driver types: letters, digits and signs no PDF string has.
    name: 'कृष्णमूर्ति श्रीवास्तव',
    address: '12 किंग स्ट्रीट, मेलबर्न VIC 3000',
    note: 'मैं किसी भी साइन को नहीं देख पाया। ऋषि ने ₹20 दिए, १०:३० से १२:४५ तक॥ वाङ्मय, ॐ, मुंबईकर ळ, दर्‍या',
    letter: 'परिषद के समक्ष अपील,\n\nपेड़ की शाखाओं ने साइन को ढक रखा था, इसलिए किसी भी प्रतिबंध को पढ़ना संभव नहीं था।',
  },
  pa: {
    strings: pa.pdf,
    family: 'NotoSansGurmukhi',
    file: 'NotoSansGurmukhi.ttf',
    script: 'Guru',
    name: 'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ ਢਿੱਲੋਂ',
    address: '12 ਕਿੰਗ ਸਟ੍ਰੀਟ, ਮੈਲਬੌਰਨ VIC 3000',
    note: 'ਮੈਂ ਕਿਸੇ ਵੀ ਸਾਈਨ ਨੂੰ ਨਹੀਂ ਦੇਖ ਸਕਿਆ। ₹20 ਦਿੱਤੇ, ੧੦:੩੦ ਤੋਂ ੧੨:੪੫ ਤੱਕ। ਕੰਙਣ, ਵਞਣਾ, ੴ, ਪੜ੍ਹਿਆ, ਸ੍ਵੈ',
    letter: 'ਕੌਂਸਲ ਅੱਗੇ ਅਪੀਲ,\n\nਦਰੱਖਤ ਦੀਆਂ ਟਾਹਣੀਆਂ ਨੇ ਸਾਈਨ ਨੂੰ ਢੱਕਿਆ ਹੋਇਆ ਸੀ, ਇਸ ਲਈ ਕਿਸੇ ਵੀ ਪਾਬੰਦੀ ਨੂੰ ਪੜ੍ਹਨਾ ਸੰਭਵ ਨਹੀਂ ਸੀ।',
  },
} as const
type Locale = keyof typeof LOCALES
const both = Object.keys(LOCALES) as Locale[]

const HINDI_OR_PUNJABI = /[\u0900-\u097F\u0A00-\u0A7F]/
const BLANKS = [' ', '\u00a0']

/** Every string a PDF can draw in the locale, on one line, and the driver's own text. */
function texts(locale: Locale): string[] {
  const { strings, name, address, note, letter } = LOCALES[locale]
  const all = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(all))
  return [...all(strings), name, address, note, letter].map((s) => s.replace(/\s+/g, ' ').trim())
}

/** A PDF page set up the way the PDF code does it. */
async function page(locale: string): Promise<jsPDF> {
  await prefetchPdfFont(locale)
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  doc.setFont(registerPdfFonts(doc, locale), 'normal')
  doc.setFontSize(10)
  return doc
}

/** The glyphs of a word that print something: not the spaces after it. */
const inked = (piece: DrawnText) => piece.glyphs.filter((g) => !BLANKS.includes(g.reads))

/** Fails unless every Hindi or Punjabi word is drawn with HarfBuzz's glyphs, in HarfBuzz's places. */
async function expectSpeltRight(pieces: DrawnText[], locale: Locale): Promise<void> {
  const shape = await harfbuzzShaper(LOCALES[locale].file, LOCALES[locale].script, locale)
  const words = pieces.filter((piece) => HINDI_OR_PUNJABI.test(piece.text))
  const round = (glyphs: Array<{ id: number; x: number; y: number }>) => glyphs.map((g) => `${g.id} at ${Math.round(g.x)},${Math.round(g.y)}`)
  const wrong = words.filter((piece) => {
    const want = round(shape(piece.text.trimEnd()))
    return round(piece.glyphs.slice(0, want.length)).join() !== want.join() || inked(piece).length > want.length
  })
  expect(wrong.map((piece) => piece.text)).toEqual([])
  expect(words.length).toBeGreaterThan(0)
}

// jsPDF swallows an error in a drawing hook, says so on the console, and draws the text its own way.
beforeEach(async () => {
  docs.length = 0
  vi.spyOn(console, 'error')
  await stubPdfDownloads()
})
afterEach(() => {
  expect(console.error).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe('the misprints jsPDF makes', () => {
  // The glyphs in the order they're drawn, each as the letter it shows. A
  // half letter shows its own letter, with no joining sign after it.
  const WORDS: Array<[Locale, string, string]> = [
    ['hi', 'किसी', 'ि क स ी'],
    ['hi', 'सत्यापित', 'स त य ा ि प त'],
    ['hi', 'प्लेटफ़ॉर्म', 'प ल े ट फ़ ॉ म र'],
    ['pa', 'ਕਿਸੇ', 'ਿ ਕ ਸ ੇ'],
    ['pa', 'ਗੁਰਪ੍ਰੀਤ', 'ਗ ੁ ਰ ਪ ਰ ੀ ਤ'],
  ]
  it.each(WORDS)('%s: %s is drawn %s', async (locale, word, drawn) => {
    const doc = await page(locale)
    doc.text(word, 40, 40)
    const letters = drawnText(doc).flatMap(inked).map((g) => g.reads)
    expect(letters.join(' ').normalize('NFC')).toBe(drawn.normalize('NFC'))
  })
})

describe('every word, checked against HarfBuzz', () => {
  it.each(both)('%s: the PDF strings and what a driver types', async (locale) => {
    const doc = await page(locale)
    for (const text of texts(locale)) doc.text(text, 40, 40)
    await expectSpeltRight(drawnText(doc), locale)
  })

  it.each(both)('%s: search and copy find the text as it was typed', async (locale) => {
    const doc = await page(locale)
    const lines = texts(locale)
    lines.forEach((text, i) => doc.text(text, 40, i))
    // jsPDF counts y from the top, the page counts it from the bottom.
    const height = doc.internal.pageSize.getHeight()
    const found = lines.map(() => '')
    for (const piece of drawnText(doc)) found[Math.round(height - piece.y)] += piece.text
    expect(found).toEqual(lines)
  })

  it('an emoji the font has no glyph for leaves no mark, nor do the joining characters inside it', async () => {
    const doc = await page('hi')
    doc.text('परिवार 👨‍👩‍👧 साथ', 40, 40)
    expect(drawnText(doc).map((piece) => inked(piece).length)).toEqual([6, 0, 3])
  })
})

describe('widths and line breaks', () => {
  /** Where the ink of a line can end: the pen, less the blank that closes a marked word. */
  const lineEnd = (pieces: DrawnText[]) => {
    const last = pieces.at(-1)!
    return last.end - (HINDI_OR_PUNJABI.test(last.text) && !last.text.endsWith(' ') ? 0.26 * last.size : 0)
  }

  it.each(both)('%s: text measures as wide as it is drawn, so it lines up on the right and in the middle', async (locale) => {
    const doc = await page(locale)
    for (const text of texts(locale)) {
      const width = doc.getTextWidth(text)
      for (const [align, start] of [['left', 40], ['right', 40 - width], ['center', 40 - width / 2]] as const) {
        const before = drawnText(doc).length
        doc.text(text, 40, 40, { align })
        const line = drawnText(doc).slice(before)
        expect(line[0].x).toBeCloseTo(start, 1)
        expect(lineEnd(line)).toBeCloseTo(start + width, 1)
      }
      doc.deletePage(1)
      doc.addPage()
    }
  })

  it('lines aligned on the right together each end there', async () => {
    const doc = await page('hi')
    const lines = ['पार्किंग रिकॉर्ड', 'साइन', 'किसी भी समय']
    doc.text(lines, 300, 40, { align: 'right' })
    const pieces = drawnText(doc)
    const rows = [...new Set(pieces.map((piece) => piece.y))].map((y) => pieces.filter((piece) => piece.y === y))
    expect(rows.map((row) => row.map((piece) => piece.text).join(''))).toEqual(lines)
    for (const row of rows) expect(lineEnd(row)).toBeCloseTo(300, 1)
  })

  it.each(both)('%s: a line breaks only where the next word does not fit, and nothing is lost', async (locale) => {
    const doc = await page(locale)
    for (const text of texts(locale)) {
      const lines = doc.splitTextToSize(text, 200) as string[]
      expect(lines.join(' ')).toBe(text)
      lines.forEach((line, i) => {
        expect(doc.getTextWidth(line)).toBeLessThanOrEqual(200)
        if (i) expect(doc.getTextWidth(`${lines[i - 1]} ${line.split(' ')[0]}`)).toBeGreaterThan(200)
      })
    }
    expect(doc.splitTextToSize('एक दो\nतीन', 120)).toEqual(['एक दो', 'तीन'])
    // A bigger size fits less on a line: autotable passes the size, not the font.
    const text = LOCALES[locale].note
    expect(doc.splitTextToSize(text, 200, { fontSize: 20 }).length).toBeGreaterThan(doc.splitTextToSize(text, 200).length)
  })

  it('a word wider than its column is cut between syllables, never inside one', async () => {
    const doc = await page('hi')
    expect(doc.splitTextToSize('क्षतिग्रस्त', doc.getTextWidth('क्षतिग्र') - 1)).toEqual(['क्षति', 'ग्रस्त'])
    const long = 'विश्वविद्यालयस्तरीय'.repeat(5)
    const lines = doc.splitTextToSize(`यह ${long}`, 90) as string[]
    expect(lines.join('')).toBe(`यह ${long}`)
    for (const line of lines) {
      expect(doc.getTextWidth(line)).toBeLessThanOrEqual(91)
      expect(line).not.toMatch(/^[\p{M}\u200c\u200d]|\u094d$/u)
    }
  })
})

describe('what stays as it was', () => {
  /** The same page without the fix: the font added by hand, as jsPDF alone would draw it. */
  async function plainPage(): Promise<jsPDF> {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' })
    const bytes = new Uint8Array(await (await fetch('/fonts/NotoSansDevanagari.ttf')).arrayBuffer())
    doc.addFileToVFS('hi.ttf', btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')))
    doc.addFont('hi.ttf', 'NotoSansDevanagari', 'normal')
    doc.setFont('NotoSansDevanagari', 'normal')
    doc.setFontSize(10)
    return doc
  }
  const content = (doc: jsPDF) => (doc.internal as unknown as { pages: string[][] }).pages[1].join('\n')

  it('signature blocks and commands, in courier, are the same to the byte', async () => {
    const block = `${base64Utf8(JSON.stringify({ address: LOCALES.hi.address })).repeat(6)}\nopenssl dgst -sha256 link0-payload.txt`
    const [fixed, plain] = [await page('hi'), await plainPage()].map((doc) => {
      doc.setFont('courier', 'normal')
      doc.text(doc.splitTextToSize(block, 300), 40, 40)
      doc.text('sig', 300, 90, { align: 'right' })
      return content(doc)
    })
    expect(fixed).toBe(plain.replaceAll(/\/F\d+ 10 Tf/g, /\/F\d+ 10 Tf/.exec(fixed)![0]))
  })

  it('a line with no Hindi or Punjabi in it is drawn as jsPDF draws it', async () => {
    const [fixed, plain] = [await page('hi'), await plainPage()].map((doc) => {
      doc.text(doc.splitTextToSize('Tue 27 Oct 2026, 9:00 am AEDT, https://www.parkproof.com.au/verify/', 150), 40, 40)
      return content(doc)
    })
    expect(fixed).toBe(plain)
  })

  it('a character the font lacks no longer takes the rest of its line with it, and a tab is a space', async () => {
    const doc = await page('hi')
    doc.text(['Paid for 1½ hours\tat the meter', 'मीटर पर\t1½ घंटे'], 40, 40)
    expect(drawnText(doc).map((piece) => piece.text).join('')).toBe('Paid for 1 hours at the meterमीटर पर 1 घंटे')
  })

  it('the other languages never download HarfBuzz', async () => {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    for (const locale of ['en', 'it', 'id', 'zh-CN', 'ko', 'vi', 'el']) await fresh.prefetchPdfFont(locale)
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(urls.map((url) => url.split('/').pop())).toEqual(['NotoSansSC.ttf', 'NotoSansKR.ttf', 'NotoSans.ttf', 'NotoSans.ttf'])
  })
})

describe('when HarfBuzz does not download', () => {
  it('the PDF still comes out, spelt the old way, and the next one is right', async () => {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const working = fetch
    vi.stubGlobal('fetch', async (url: string) => (url.endsWith('.wasm') ? new Response('', { status: 503 }) : working(url)))
    const export_ = async () => {
      await fresh.prefetchPdfFont('hi')
      const doc = new jsPDF({ unit: 'pt', format: 'a4' })
      doc.setFont(fresh.registerPdfFonts(doc, 'hi'), 'normal')
      doc.text('किसी', 40, 40)
      return drawnText(doc)[0].glyphs.map((g) => g.reads).join('').trimEnd()
    }
    expect(await export_()).toBe('किसी')
    expect(warn.mock.calls).toEqual([[expect.any(String), new Error('HTTP 503')]])
    vi.stubGlobal('fetch', working)
    expect(await export_()).toBe('\u093f\u0915\u0938\u0940')
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('whole PDFs', () => {
  // A valid 1x1 JPEG.
  const JPEG =
    'data:image/jpeg;base64,AAAA'
  const WORKDAY = 'aaaaaaaa-1111-4111-8111-111111111111'

  function bundle(payload: Record<string, unknown>): SignatureBundle {
    return {
      schema: String(payload.schema),
      signed_at: String(payload.signed_at),
      algorithm: 'ECDSA_SHA_256',
      key_alias: 'alias/parkproof-evidence-signing',
      canonical_payload: JSON.stringify(payload),
      signature_base64: `MEUCIQD${String(payload.kind ?? 'arrival')}==`,
    }
  }

  /** A signed record with photos, a departure and the driver's own words, as one stop of a workday. */
  function record(locale: Locale, stop: number): ParkingSession {
    const { name, address, note } = LOCALES[locale]
    const id = `rec-${stop}`
    const location = { lat: -37.8136, lng: 144.9631, address, source: 'gps' as const, accuracy_meters: 450 }
    const context = {
      driver_name: name,
      sign_status: 'readable',
      sign_issues: [],
      rule_flags: null,
      gate_acks: null,
      permit_commitment: null,
      photos: [],
      condition_note: note,
      compliance_type: null,
      jurisdiction: 'VIC',
      workday: { workday_id: WORKDAY, leg_index: stop, stretch_deadline: null, previous_departure_payload_sha256: null },
      boundary: null,
    }
    const departure = { ended_at: '2026-10-26T23:50:00.000Z', location, distance_from_arrival_m: 6, return_photos: [] }
    const link = (seq: number, kind: 'arrival_context' | 'departure', data: Record<string, unknown>) => ({
      id: `${id}-${kind}`,
      seq,
      kind,
      captured_at: '2026-10-26T22:00:00.000Z',
      data,
      bundle: bundle({ schema: 'parkproof-addendum-v1', addendum_id: `${id}-${kind}`, kind, session_id: id, seq, signed_at: '2026-10-26T23:50:09.000Z', data }),
    })
    return {
      id,
      arrived_at: '2026-10-26T22:00:00.000Z',
      location,
      sign_photo: JPEG,
      car_photo: JPEG,
      rules: '2P 8am-6pm',
      observations: [],
      expires_at: '2026-10-27T00:00:00.000Z',
      confidence: 'high',
      note,
      driver_name: name,
      condition_note: note,
      ended_at: departure.ended_at,
      workday_id: WORKDAY,
      leg_index: stop,
      signature: bundle({ schema: 'parkproof-evidence-v1', session_id: id, address, signed_at: '2026-10-26T22:00:04.000Z' }),
      addenda: [link(1, 'arrival_context', context), link(2, 'departure', departure)],
    }
  }

  const MAKE: Record<string, (locale: Locale) => void> = {
    evidence: (locale) => downloadPdf(record(locale, 0), i18n.t, locale),
    'appeal letter': (locale) =>
      downloadAppealPdf({
        session: record(locale, 0),
        draft: { ticket_summary: '', appeal_subject: LOCALES[locale].name, appeal_letter: '', evidence_strength: 'moderate', notes: '' },
        editedLetter: LOCALES[locale].letter,
        ticketPhoto: JPEG,
        t: i18n.t,
        locale,
      }),
    'full export': (locale) =>
      downloadFullExportPdf(
        {
          exported_at: '2026-10-27T00:00:00.000Z',
          schema: 'parkproof-export-v1',
          account: { user_id: 'u-1', email: 'driver@example.com', created_at: null },
          sessions: [record(locale, 0), record(locale, 1)],
        },
        i18n.t,
        locale,
      ),
    workday: (locale) => downloadWorkdayPdf({ legs: [record(locale, 0), record(locale, 1)], workday: null, t: i18n.t, locale }),
  }

  beforeEach(() => vi.spyOn(console, 'warn'))
  afterEach(async () => {
    expect(console.warn).not.toHaveBeenCalled()
    await i18n.changeLanguage('en')
  })

  describe.each(both)('%s', (locale) => {
    it.each(Object.keys(MAKE))('%s: spelt right, with every glyph in the file, and nothing runs into anything else', async (kind) => {
      await i18n.changeLanguage(locale)
      await prefetchPdfFont(locale)
      MAKE[kind](locale)
      const doc = docs[0] as jsPDF
      const pieces = drawnText(doc)
      const ours = pieces.filter((piece) => piece.font === LOCALES[locale].family)
      await expectSpeltRight(ours, locale)
      // Every glyph with an outline in our font has it in the PDF's own copy too.
      const file = doc.output()
      const outlined = outlinedGlyphs(await readPdfFont(LOCALES[locale].file))
      for (const fontId of new Set(ours.map((piece) => piece.fontId))) {
        const embedded = outlinedGlyphs(embeddedFont(file, fontId))
        const drawn = ours.filter((piece) => piece.fontId === fontId).flatMap((piece) => piece.glyphs.map((g) => g.id))
        expect(drawn.filter((id) => outlined.has(id) && !embedded.has(id))).toEqual([])
      }

      // Reading order: page by page, each line from the top, left to right.
      const right = doc.internal.pageSize.getWidth() - 40
      const inOrder = ours.toSorted((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
      inOrder.forEach((piece, i) => {
        const next = inOrder[i + 1]
        const spaces = piece.text.length - piece.text.trimEnd().length || Number(HINDI_OR_PUNJABI.test(piece.text))
        const limit = next?.page === piece.page && next.y === piece.y ? next.x : right
        expect(piece.end - spaces * 0.26 * piece.size, piece.text).toBeLessThanOrEqual(limit + 0.1)
      })

      // The driver's words are all there, in order, and so are the signed bytes.
      const { name, address, note, letter } = LOCALES[locale]
      const all = ours.map((piece) => piece.text.trimEnd()).join('').replace(/ /g, '')
      for (const typed of [name, address, note, ...(kind === 'appeal letter' ? [letter] : [])]) {
        expect(all).toContain(typed.replace(/\s/g, ''))
      }
      const courier = pieces.filter((piece) => piece.font === 'courier').map((piece) => piece.text).join('')
      const { signature, addenda } = record(locale, 0)
      for (const signed of [signature!, ...addenda!.map((link) => link.bundle!)]) {
        expect(courier).toContain(base64Utf8(signed.canonical_payload))
        expect(courier).toContain(signed.signature_base64)
      }
    })
  })
})
