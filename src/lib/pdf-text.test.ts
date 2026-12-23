// @vitest-environment happy-dom
//
// What a driver types, in the PDFs (pdf-text.ts and pdf-fonts.ts), read back
// from the pages of finished PDFs. jsPDF on its own leaves out a letter its
// font lacks without a word, and in Helvetica it turns the line into
// garbage. So these type a name and a note in every language into every
// language's PDFs, and check the glyphs as well as the text they read as.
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
import en from '../locales/en.json'
import it_ from '../locales/it.json'
import id from '../locales/id.json'
import zhCN from '../locales/zh-CN.json'
import ko from '../locales/ko.json'
import vi_ from '../locales/vi.json'
import el from '../locales/el.json'
import i18n from './i18n'
import { base64Utf8 } from './pdf'
import { prefetchPdfFont, registerPdfFonts } from './pdf-fonts'
import { makePdf, PDF_KINDS, record, type Typed } from './test-support/pdf-records'
import {
  drawnText,
  embeddedFont,
  HINDI_OR_PUNJABI,
  isBox,
  outlinedGlyphs,
  readPdfFont,
  stubPdfDownloads,
  SYMBOLS,
  wronglyDrawn,
  type DrawnText,
} from './test-support/pdf-text'

/** What a driver types in each language, with letters the app's own words don't use. */
const TYPED: Record<string, Pick<Typed, 'name' | 'note'>> = {
  en: { name: "Seán O'Brien", note: 'Paid £2 for “1½ hours” – the machine ate it.' },
  it: { name: 'Niccolò D’Angiò', note: 'Il cartello è nascosto. Perché? Città più là.' },
  id: { name: 'Nur Aisyah', note: 'Rambu tertutup pohon di depan mobil.' },
  vi: { name: 'NGUYỄN THỊ MỸ', note: 'BIỂN BÁO BỊ CÂY CHE KHUẤT. ĨŨƠẪẲẴẸẺẼỄỆỈỎỐỒỔỠỤỪỮỲỴỵỶỸ' },
  el: { name: 'Ίων Ύψηλός', note: 'Η πινακίδα δεν φαινόταν. ΊΎΪΫΰϋ' },
  hi: { name: 'कृष्णमूर्ति श्रीवास्तव', note: 'पेड़ ने साइन को ढक रखा था।' },
  pa: { name: 'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ', note: 'ਦਰੱਖਤ ਨੇ ਸਾਈਨ ਨੂੰ ਢੱਕਿਆ ਹੋਇਆ ਸੀ।' },
  'zh-CN': { name: '赵鑫', note: '车被撞了，保险杠有划痕，旁边的树挡住了标志。' },
  ko: { name: '김철수', note: '옆 건물 벽에 긁혔어요.' },
}
const LOCALES = Object.keys(TYPED)
const everyName = Object.values(TYPED).map(({ name }) => name).join(', ')

/** What printed as an empty box. */
const boxes = (pieces: DrawnText[]) => pieces.filter(isBox).map((piece) => piece.text)
const read = (pieces: DrawnText[]) => pieces.map((piece) => piece.text).join('')
/** The Chinese and Korean files still have the letters of the app's own words only. Any other prints as a box. */
const CHINESE_OR_KOREAN = /^[\p{Script=Han}\p{Script=Hangul}]$/u

/** A PDF page set up the way the PDF code does it, for a record with this text in it. */
async function page(locale: string, ...typed: unknown[]): Promise<jsPDF> {
  await prefetchPdfFont(locale, typed)
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  doc.setFont(registerPdfFonts(doc, locale), 'normal')
  doc.setFontSize(10)
  return doc
}

/** One line of text, as it is drawn. */
async function drawn(locale: string, text: string): Promise<DrawnText[]> {
  const doc = await page(locale, text)
  doc.text(text, 40, 40)
  return drawnText(doc)
}

// jsPDF swallows an error in a drawing hook, says so on the console, and draws the text its own way.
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

describe('whole PDFs, with every language typed into each', () => {
  describe.each(LOCALES)('%s', (locale) => {
    it.each(PDF_KINDS)('%s: every word is there, in the right glyphs, and on the page', async (kind) => {
      const { name, note } = TYPED[locale]
      const typed: Typed = {
        name,
        address: `12 King Street (${name}), Melbourne VIC 3000`,
        note: `${note} ${everyName}`,
        letter: `${note}\n\n${everyName}. ${note}`,
      }
      await makePdf(kind, locale, typed)
      const doc = docs[0] as jsPDF
      const pieces = drawnText(doc)

      // The typed text reads back whole and in order, and so does each signed payload that isn't plain English.
      const text = read(pieces).replace(/[\s\u00a0]/g, '')
      const { signature, addenda } = record(typed)
      const signed = [signature!, ...addenda!.map((link) => link.bundle!)]
      const expected = [typed.name, typed.address, typed.note, ...(kind === 'appeal letter' ? [typed.letter] : []), ...signed.map((s) => s.canonical_payload)]
      for (const words of expected) expect(text).toContain(words.replace(/\s/g, ''))

      // In the glyphs those letters have, all of them in the file. Nothing is a box but the Chinese and Korean letters we have no glyph for.
      expect(await wronglyDrawn(pieces)).toEqual([])
      expect(boxes(pieces).filter((letter) => !CHINESE_OR_KOREAN.test(letter))).toEqual([])
      const file = doc.output()
      const ours = pieces.filter((piece) => piece.font.startsWith('Noto') || piece.font === SYMBOLS)
      for (const fontId of new Set(ours.map((piece) => piece.fontId))) {
        const mine = ours.filter((piece) => piece.fontId === fontId)
        const outlined = outlinedGlyphs(await readPdfFont(mine[0].font))
        const embedded = outlinedGlyphs(embeddedFont(file, fontId))
        expect(mine.flatMap((piece) => piece.glyphs.map((g) => g.id)).filter((glyph) => outlined.has(glyph) && !embedded.has(glyph))).toEqual([])
      }

      // Nothing runs into what follows it, or into the margin. (A Hindi or Punjabi word can close with a blank.
      // jsPDF measures its own Helvetica lines with the letters set a little closer than it draws them.)
      const right = doc.internal.pageSize.getWidth() - 40
      const inOrder = pieces.toSorted((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
      inOrder.forEach((piece, i) => {
        const next = inOrder[i + 1]
        const blanks = piece.text.length - piece.text.trimEnd().length || Number(HINDI_OR_PUNJABI.test(piece.text))
        const limit = next?.page === piece.page && next.y === piece.y ? next.x : right
        expect(piece.end - blanks * 0.28 * piece.size, piece.text).toBeLessThanOrEqual(limit + (piece.font === 'helvetica' ? 2 : 0.1))
      })

      // The signed bytes stay in courier, as they were signed.
      const courier = read(pieces.filter((piece) => piece.font === 'courier'))
      for (const { canonical_payload, signature_base64 } of signed) {
        expect(courier).toContain(base64Utf8(canonical_payload))
        expect(courier).toContain(signature_base64)
      }
    })
  })
})

describe('the letters that went missing', () => {
  // Each prints whole: the text, and the font that draws it where the page's own can't.
  const LINES: Array<[locale: string, text: string, fonts: string[]]> = [
    ['vi', 'NGUYỄN THỊ MỸ', ['NotoSans']],
    ['vi', 'ĨŨƠẪẲẴẸẺẼỄỆỈỎỐỒỔỠỤỪỮỲỴỵỶỸ', ['NotoSans']],
    ['el', 'Ίων', ['NotoSans']],
    ['el', 'ΊΎΪΫΰϋ', ['NotoSans']],
    ['en', 'NGUYỄN THỊ MỸ', ['NotoSans']],
    ['it', 'Signor NGUYỄN', ['helvetica', 'NotoSans']],
    ['id', 'Ίων (Ion)', ['NotoSans', 'helvetica']],
    ['en', 'Юлия Ковалёва', ['NotoSans']],
    ['en', 'प्रीति', ['NotoSansDevanagari']],
    ['it', 'ਗੁਰਪ੍ਰੀਤ', ['NotoSansGurmukhi']],
    ['id', '车被 the bumper is scratched.', ['NotoSansSC', 'helvetica']],
    ['en', '김수', ['NotoSansKR']],
    ['hi', 'मीटर पर 1½ घंटे', ['NotoSansDevanagari', 'NotoSans', 'NotoSansDevanagari']],
    ['hi', 'ਗੁਰਪ੍ਰੀਤ', ['NotoSansGurmukhi']],
    ['pa', 'प्रीति', ['NotoSansDevanagari']],
    ['zh-CN', 'NGUYỄN', ['NotoSans']],
    ['ko', 'Ίων', ['NotoSans']],
    ['en', '←↑→↓↔↕↖↗↘↙√∆∞≈≠≤≥※■▪▲▼◆◇○●★☆✓', [SYMBOLS]],
    ['en', '← 2P Ticket ★', [SYMBOLS, 'helvetica', SYMBOLS]],
    ['vi', '✓ Bà Mỹ → 5 m ≤ 6', [SYMBOLS, 'NotoSans', SYMBOLS, 'NotoSans', SYMBOLS, 'NotoSans']],
    ['hi', 'मीटर ■ 1', ['NotoSansDevanagari', SYMBOLS, 'NotoSansDevanagari']],
  ]
  it.each(LINES)('%s: %s', async (locale, text, fonts) => {
    const pieces = await drawn(locale, text)
    expect(read(pieces)).toBe(text)
    expect(await wronglyDrawn(pieces)).toEqual([])
    expect(pieces.map((piece) => piece.font).filter((font, i, all) => font !== all[i - 1])).toEqual(fonts)
  })

  it('a word stays in one font, and only that word leaves the page’s own', async () => {
    const pieces = await drawn('en', 'Mr Nguyễn, of Hội-An Rd.')
    expect(pieces.map((piece) => [piece.font, piece.text])).toEqual([
      ['helvetica', 'Mr '],
      ['NotoSans', 'Nguyễn'],
      ['helvetica', ', of '],
      ['NotoSans', 'Hội'],
      ['helvetica', '-An Rd.'],
    ])
  })

  it.each(LOCALES)('%s: accents typed apart from their letters print the same', async (locale) => {
    const names = ['Nguyễn Thị Mỹ', 'Ίων', 'café', '김수']
    const glyphs = async (form: 'NFC' | 'NFD') => {
      const pieces = await drawn(locale, names.join(' ').normalize(form))
      return pieces.map((piece) => [piece.font, piece.text, piece.glyphs.map((g) => g.id)])
    }
    expect(await glyphs('NFD')).toEqual(await glyphs('NFC'))
  })
})

describe('letters no font has', () => {
  // One box for each character a reader sees, however many it is made of.
  const LINES: Array<[text: string, boxes: string[]]> = [
    ['Thanks 🙏', ['🙏']],
    ['Family 👨‍👩‍👧 of 3', ['👨‍👩‍👧']],
    ['👍🏽🇦🇺 OK', ['👍🏽', '🇦🇺']],
    ['Kept ❤️ left → here ♿', ['❤️', '♿']],
    ['Mr שלום', ['ש', 'ל', 'ו', 'ם']],
    ['ที่จอด', ['ที่', 'จ', 'อ', 'ด']],
  ]
  it.each(LINES.flatMap(([text, expected]) => ['en', 'vi', 'hi'].map((locale) => ({ locale, text, expected }))))(
    '$locale: $text prints a box for each, and reads as it was typed',
    async ({ locale, text, expected }) => {
      const pieces = await drawn(locale, text)
      expect(boxes(pieces)).toEqual(expected)
      expect(read(pieces)).toBe(text)
      // One glyph each, with an outline.
      const outlined = outlinedGlyphs(await readPdfFont(SYMBOLS))
      for (const piece of pieces.filter(isBox)) {
        expect(piece.glyphs).toEqual([{ id: expect.any(Number), x: 0, y: 0, reads: '□' }])
        expect(outlined).toContain(piece.glyphs[0].id)
      }
    },
  )

  it('Arabic letters print as boxes too', async () => {
    const pieces = await drawn('en', 'Mr محمد')
    expect(boxes(pieces)).toHaveLength(4)
    // jsPDF swaps each letter for the shape it takes in the word.
    expect(read(pieces).normalize('NFKC')).toBe('Mr محمد')
  })

  it.each(LOCALES)('%s: characters that print nothing leave no mark', async (locale) => {
    const pieces = await drawn(locale, 'A\u200bB\u200d \u202aC\u202c\ufeff\u0007D')
    expect(read(pieces)).toBe('AB CD')
    expect(pieces.flatMap((piece) => piece.glyphs).filter((g) => g.reads === '\u0000')).toEqual([])
  })
})

describe('widths and line breaks', () => {
  const MIXED = [everyName, `Hi 🙏 ${everyName} 1½`, 'नमस्ते🙏 प्रीति.', 'Nguyễn']

  it.each(LOCALES)('%s: a line in several fonts measures as wide as it is drawn', async (locale) => {
    const doc = await page(locale, MIXED)
    for (const text of MIXED) {
      const width = doc.getTextWidth(text)
      for (const [align, start] of [['left', 40], ['right', 40 - width], ['center', 40 - width / 2]] as const) {
        const before = drawnText(doc).length
        doc.text(text, 40, 40, { align })
        const line = drawnText(doc).slice(before)
        expect(line[0].x).toBeCloseTo(start, 1)
        // Each piece starts where the one before it ends, and the last ends the line.
        line.forEach((piece, i) => {
          const blank = HINDI_OR_PUNJABI.test(piece.text) && !piece.text.endsWith(' ') && i === line.length - 1 ? 2.6 : 0
          expect(piece.end - blank, piece.text).toBeCloseTo(line[i + 1]?.x ?? start + width, 1)
        })
      }
      doc.deletePage(1)
      doc.addPage()
    }
  })

  it.each(LOCALES)('%s: it breaks at a space, only where the next word does not fit, and nothing is lost', async (locale) => {
    const text = `${TYPED[locale].note} ${everyName}. `.repeat(3).trim()
    const doc = await page(locale, text)
    for (const room of [120, 200, 400]) {
      const lines = doc.splitTextToSize(text, room) as string[]
      expect(lines.join(' ').replace(/ /g, '')).toBe(text.replace(/ /g, ''))
      lines.forEach((line, i) => {
        expect(doc.getTextWidth(line.trimEnd())).toBeLessThanOrEqual(room)
        if (i) expect(doc.getTextWidth(`${lines[i - 1]} ${line.split(' ')[0]}`)).toBeGreaterThan(room)
      })
    }
    // Text in several paragraphs, and at a size of its own, as autotable passes it.
    expect(doc.splitTextToSize(`Nguyễn\nOK\r\n${everyName}`, 1000)).toEqual(['Nguyễn', 'OK', everyName])
    expect(doc.splitTextToSize(text, 400, { fontSize: 20 }).length).toBeGreaterThan(doc.splitTextToSize(text, 400).length)
  })

  it.each(LOCALES)('%s: text with no spaces is cut to the width of the page, never inside a letter', async (locale) => {
    const text = JSON.stringify(Object.fromEntries(Object.entries(TYPED).map(([key, { name }]) => [key, name.replace(/ /g, '_')]))).repeat(3)
    const doc = await page(locale, text)
    const lines = doc.splitTextToSize(`{ ${text}`, 150) as string[]
    expect(lines.join('')).toBe(`{ ${text}`)
    for (const line of lines) {
      expect(doc.getTextWidth(line)).toBeLessThanOrEqual(150)
      expect(line).not.toMatch(/^\p{M}|[\u094d\u0a4d]$/u)
    }
  })
})

describe('what stays as it was', () => {
  const content = (doc: jsPDF) => (doc.internal as unknown as { pages: string[][] }).pages[1].join('\n')
  const all = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(all))
  const PAGES: Array<[locale: string, strings: object, family: string | null]> = [
    ['en', en.pdf, null],
    ['it', it_.pdf, null],
    ['id', id.pdf, null],
    ['vi', vi_.pdf, 'NotoSans'],
    ['el', el.pdf, 'NotoSans'],
    ['zh-CN', zhCN.pdf, 'NotoSansSC'],
    ['ko', ko.pdf, 'NotoSansKR'],
  ]

  it.each(PAGES)('%s: a line its own font can draw is the same to the byte', async (_locale, strings, family) => {
    const locale = _locale
    /** The same page with jsPDF alone: the font added by hand. */
    const alone = new jsPDF({ unit: 'pt', format: 'a4' })
    if (family) {
      const bytes = await readPdfFont(family)
      alone.addFileToVFS('own.ttf', btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')))
      for (const style of ['normal', 'bold', 'italic']) alone.addFont('own.ttf', family, style)
      alone.setFont(family, 'normal')
    }
    alone.setFontSize(10)
    // A note typed in another script needs a second font. The other lines don't.
    const [fixed, plain] = [await page(locale, everyName), alone].map((doc) => {
      for (const text of [...all(strings), "Sam O'Brien (2P), 9:00 am", family ? 'x'.repeat(200) : 'Paid\tat\\the (meter)']) {
        doc.text(doc.splitTextToSize(text, 150), 40, 40)
        doc.text(text.replace(/\n/g, ' '), 300, 40, { align: 'right' })
      }
      doc.setFont('courier', 'normal')
      doc.text(doc.splitTextToSize(`${base64Utf8(everyName).repeat(4)}\nopenssl dgst -sha256 link0-payload.txt`, 300), 40, 40)
      return doc
    })
    expect(content(fixed)).toBe(content(plain))
    // And no font is put in the file that isn't drawn with.
    expect(Object.keys(fixed.getFontList()).filter((font) => font.startsWith('Noto') || font === SYMBOLS)).toEqual(family ? [family] : [])
  })
})

describe('downloads', () => {
  /** The files a fresh start of the app downloads for one PDF. */
  async function downloads(locale: string, ...typed: unknown[]): Promise<string[]> {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    await fresh.prefetchPdfFont(locale, ...typed)
    await fresh.prefetchPdfFont(locale, ...typed)
    return vi.mocked(fetch).mock.calls.map(([url]) => String(url).split('/').pop()!)
  }
  const NEEDS: Array<[locale: string, typed: string, files: string[]]> = [
    ['en', "Sam O'Brien, café, £2, “1½ hours” – paid", []],
    ['en', 'NGUYỄN', ['NotoSans.ttf']],
    ['en', 'Nguye\u0302\u0303n and cafe\u0301', ['NotoSans.ttf']],
    ['en', 'cafe\u0301', []],
    ['it', 'प्रीति', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm']],
    ['id', 'ਗੁਰਪ੍ਰੀਤ', ['NotoSansGurmukhi.ttf', 'harfbuzz.wasm']],
    ['en', '赵鑫', ['NotoSansSC.ttf']],
    ['en', '김철수', ['NotoSansKR.ttf']],
    ['en', 'Thanks 🙏 שלום', []],
    ['vi', 'NGUYỄN', ['NotoSans.ttf']],
    ['zh-CN', '停车', ['NotoSansSC.ttf']],
    ['hi', 'मीटर', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm']],
    ['hi', '1½ घंटे', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm', 'NotoSans.ttf']],
  ]
  it.each(NEEDS)('%s, with "%s" typed: %j', async (locale, typed, files) => {
    expect(await downloads(locale, { sessions: [{ note: null, addenda: [{ data: { condition_note: typed } }] }] }, undefined)).toEqual(files)
  })

  it('two exports at once download each font once', async () => {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    await Promise.all([fresh.prefetchPdfFont('vi', '1'), fresh.prefetchPdfFont('en', 'Mỹ')])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.each([
    ['fails', () => new Response('', { status: 503 })],
    ['comes back as a web page', () => new Response('<!doctype html><html></html>')],
  ])('when a font %s, its letters print as boxes, and the next PDF tries again', async (_what, broken) => {
    vi.resetModules()
    const fresh = await import('./pdf-fonts')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const working = fetch
    const make = async (locale: string) => {
      await fresh.prefetchPdfFont(locale, 'Mỹ')
      const doc = new jsPDF({ unit: 'pt', format: 'a4' })
      doc.setFont(fresh.registerPdfFonts(doc, locale), 'normal')
      doc.text('Bà Mỹ', 40, 40)
      return drawnText(doc).map((piece) => [piece.font, piece.text])
    }
    vi.stubGlobal('fetch', async () => broken())
    expect(await make('en')).toEqual([['helvetica', 'Bà M'], [SYMBOLS, 'ỹ']])
    // Vietnamese pages are drawn in that font. Without it they fall back to Helvetica.
    expect(await make('vi')).toEqual([['helvetica', 'Bà M'], [SYMBOLS, 'ỹ']])
    vi.stubGlobal('fetch', working)
    warn.mockClear()
    expect(await make('en')).toEqual([['helvetica', 'Bà '], ['NotoSans', 'Mỹ']])
    expect(await make('vi')).toEqual([['NotoSans', 'Bà Mỹ']])
    expect(warn).not.toHaveBeenCalled()
  })
})
