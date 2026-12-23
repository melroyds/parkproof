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
import i18n from './i18n'
import { base64Utf8 } from './pdf'
import { prefetchPdfFont, registerPdfFonts } from './pdf-fonts'
import { makePdf, PDF_KINDS, record } from './test-support/pdf-records'
import {
  drawnText,
  embeddedFont,
  HINDI_OR_PUNJABI,
  outlinedGlyphs,
  readPdfFont,
  stubPdfDownloads,
  wronglyDrawn,
  type DrawnText,
} from './test-support/pdf-text'

const LOCALES = {
  hi: {
    strings: hi.pdf,
    family: 'NotoSansDevanagari',
    // What a driver types: letters, digits and signs no PDF string has.
    name: 'कृष्णमूर्ति श्रीवास्तव',
    address: '12 किंग स्ट्रीट, मेलबर्न VIC 3000',
    note: 'मैं किसी भी साइन को नहीं देख पाया। ऋषि ने ₹20 दिए, १०:३० से १२:४५ तक॥ वाङ्मय, ॐ, मुंबईकर ळ, दर्‍या',
    letter: 'परिषद के समक्ष अपील,\n\nपेड़ की शाखाओं ने साइन को ढक रखा था, इसलिए किसी भी प्रतिबंध को पढ़ना संभव नहीं था।',
  },
  pa: {
    strings: pa.pdf,
    family: 'NotoSansGurmukhi',
    name: 'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ ਢਿੱਲੋਂ',
    address: '12 ਕਿੰਗ ਸਟ੍ਰੀਟ, ਮੈਲਬੌਰਨ VIC 3000',
    note: 'ਮੈਂ ਕਿਸੇ ਵੀ ਸਾਈਨ ਨੂੰ ਨਹੀਂ ਦੇਖ ਸਕਿਆ। ₹20 ਦਿੱਤੇ, ੧੦:੩੦ ਤੋਂ ੧੨:੪੫ ਤੱਕ। ਕੰਙਣ, ਵਞਣਾ, ੴ, ਪੜ੍ਹਿਆ, ਸ੍ਵੈ',
    letter: 'ਕੌਂਸਲ ਅੱਗੇ ਅਪੀਲ,\n\nਦਰੱਖਤ ਦੀਆਂ ਟਾਹਣੀਆਂ ਨੇ ਸਾਈਨ ਨੂੰ ਢੱਕਿਆ ਹੋਇਆ ਸੀ, ਇਸ ਲਈ ਕਿਸੇ ਵੀ ਪਾਬੰਦੀ ਨੂੰ ਪੜ੍ਹਨਾ ਸੰਭਵ ਨਹੀਂ ਸੀ।',
  },
} as const
type Locale = keyof typeof LOCALES
const both = Object.keys(LOCALES) as Locale[]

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
async function expectSpeltRight(pieces: DrawnText[]): Promise<void> {
  expect(await wronglyDrawn(pieces)).toEqual([])
  expect(pieces.filter((piece) => HINDI_OR_PUNJABI.test(piece.text)).length).toBeGreaterThan(0)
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
    await expectSpeltRight(drawnText(doc))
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

  it('a tab is a space', async () => {
    const doc = await page('hi')
    doc.text(['Paid at\tthe meter', 'मीटर\tपर'], 40, 40)
    expect(drawnText(doc).map((piece) => piece.text).join('')).toBe('Paid at the meterमीटर पर')
  })

  it('the other languages never download HarfBuzz', async () => {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    for (const locale of ['en', 'it', 'id', 'zh-CN', 'ko', 'vi', 'el']) await fresh.prefetchPdfFont(locale)
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(urls.map((url) => url.split('/').pop())).toEqual(['NotoSansSC.ttf', 'NotoSansKR.ttf', 'NotoSans.ttf'])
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
  beforeEach(() => vi.spyOn(console, 'warn'))
  afterEach(async () => {
    expect(console.warn).not.toHaveBeenCalled()
    await i18n.changeLanguage('en')
  })

  describe.each(both)('%s', (locale) => {
    it.each(PDF_KINDS)('%s: spelt right, with every glyph in the file, and nothing runs into anything else', async (kind) => {
      await makePdf(kind, locale, LOCALES[locale])
      const doc = docs[0] as jsPDF
      const pieces = drawnText(doc)
      const ours = pieces.filter((piece) => piece.font === LOCALES[locale].family)
      await expectSpeltRight(ours)
      // Every glyph with an outline in our font has it in the PDF's own copy too.
      const file = doc.output()
      const outlined = outlinedGlyphs(await readPdfFont(LOCALES[locale].family))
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
      const { signature, addenda } = record(LOCALES[locale])
      for (const signed of [signature!, ...addenda!.map((link) => link.bundle!)]) {
        expect(courier).toContain(base64Utf8(signed.canonical_payload))
        expect(courier).toContain(signed.signature_base64)
      }
    })
  })
})
