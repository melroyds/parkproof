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
import * as pdfFonts from './pdf-fonts'
import { makePdf, PDF_KINDS, record, type Typed } from './test-support/pdf-records'
import {
  drawnText,
  embeddedFont,
  fontPieces,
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
const boxes = (runs: DrawnText[]) => runs.filter(isBox).map((run) => run.text)
const read = (runs: DrawnText[]) => runs.map((run) => run.text).join('')
/** The font that drew a run, whichever piece of it: NotoSansSC-12 is part of NotoSansSC. */
const fontOf = (run: DrawnText) => run.font.replace(/-\d+$/, '')

/** A PDF page set up the way the PDF code does it, for a record with this text in it. */
async function page(locale: string, typed: unknown, fonts = pdfFonts): Promise<jsPDF> {
  await fonts.prefetchPdfFont(locale, typed)
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  doc.setFont(fonts.registerPdfFonts(doc, locale), 'normal')
  doc.setFontSize(10)
  return doc
}

/** One line of text, as it is drawn. */
async function drawn(locale: string, text: string, fonts = pdfFonts): Promise<DrawnText[]> {
  const doc = await page(locale, text, fonts)
  doc.text(text, 40, 40)
  return drawnText(doc)
}

/** The font code as the app starts it, with nothing downloaded. */
async function freshStart(): Promise<typeof pdfFonts> {
  vi.resetModules()
  return import('./pdf-fonts')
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
      const runs = drawnText(doc)

      // The typed text reads back whole and in order, and so does each signed payload that isn't plain English.
      const text = read(runs).replace(/[\s\u00a0]/g, '')
      const { signature, addenda } = record(typed)
      const signed = [signature!, ...addenda!.map((link) => link.bundle!)]
      const expected = [typed.name, typed.address, typed.note, ...(kind === 'appeal letter' ? [typed.letter] : []), ...signed.map((s) => s.canonical_payload)]
      for (const words of expected) expect(text).toContain(words.replace(/\s/g, ''))

      // In the glyphs those letters have, all of them in the file. Nothing is a box.
      expect(await wronglyDrawn(runs)).toEqual([])
      expect(boxes(runs)).toEqual([])
      const file = doc.output()
      const ours = runs.filter((run) => run.font.startsWith('Noto') || run.font === SYMBOLS)
      for (const fontId of new Set(ours.map((run) => run.fontId))) {
        const mine = ours.filter((run) => run.fontId === fontId)
        const outlined = outlinedGlyphs(await readPdfFont(mine[0].font))
        const embedded = outlinedGlyphs(embeddedFont(file, fontId))
        expect(mine.flatMap((run) => run.glyphs.map((g) => g.id)).filter((glyph) => outlined.has(glyph) && !embedded.has(glyph))).toEqual([])
      }

      // Nothing runs into what follows it, or into the margin. (A Hindi or Punjabi word can close with a blank.
      // jsPDF measures its own Helvetica lines with the letters set a little closer than it draws them.)
      const right = doc.internal.pageSize.getWidth() - 40
      const inOrder = runs.toSorted((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
      inOrder.forEach((run, i) => {
        const next = inOrder[i + 1]
        const blanks = run.text.length - run.text.trimEnd().length || Number(HINDI_OR_PUNJABI.test(run.text))
        const limit = next?.page === run.page && next.y === run.y ? next.x : right
        expect(run.end - blanks * 0.28 * run.size, run.text).toBeLessThanOrEqual(limit + (run.font === 'helvetica' ? 2 : 0.1))
      })

      // The signed bytes stay in courier, as they were signed.
      const courier = read(runs.filter((run) => run.font === 'courier'))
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
    ['zh-CN', '赵鑫', ['NotoSansSC']],
    ['zh-CN', '车被撞了，保险杠有划痕，旁边的树挡住了标志。', ['NotoSansSC']],
    ['zh-CN', '陳龘、李𬱟、𬭎', ['NotoSansSC']],
    ['ko', '김철수', ['NotoSansKR']],
    ['ko', '옆 건물 벽에 남궁뷁 ㅠㅠ', ['NotoSansKR']],
    ['ko', '金哲洙', ['NotoSansSC']],
    ['en', '赵鑫', ['NotoSansSC']],
    ['id', '车被撞了 the bumper is scratched.', ['NotoSansSC', 'helvetica']],
    ['en', '김철수', ['NotoSansKR']],
    ['vi', '山田さくら、髙橋', ['NotoSansSC']],
    ['en', '① ⚠ ♥ ☎ Ⅷ ㎡', ['NotoSansSC']],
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
    const runs = await drawn(locale, text)
    expect(read(runs)).toBe(text)
    expect(await wronglyDrawn(runs)).toEqual([])
    expect(boxes(runs)).toEqual([])
    expect(runs.map(fontOf).filter((font, i, all) => font !== all[i - 1])).toEqual(fonts)
  })

  it('a word stays in one font, and only that word leaves the page’s own', async () => {
    const runs = await drawn('en', 'Mr Nguyễn, of Hội-An Rd.')
    expect(runs.map((run) => [run.font, run.text])).toEqual([
      ['helvetica', 'Mr '],
      ['NotoSans', 'Nguyễn'],
      ['helvetica', ', of '],
      ['NotoSans', 'Hội'],
      ['helvetica', '-An Rd.'],
    ])
  })

  it.each(LOCALES)('%s: accents typed apart from their letters print the same', async (locale) => {
    const names = ['Nguyễn Thị Mỹ', 'Ίων', 'café', '김철수']
    const glyphs = async (form: 'NFC' | 'NFD') => {
      const runs = await drawn(locale, names.join(' ').normalize(form))
      return runs.map((run) => [run.font, run.text, run.glyphs.map((g) => g.id)])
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
      const runs = await drawn(locale, text)
      expect(boxes(runs)).toEqual(expected)
      expect(read(runs)).toBe(text)
      // One glyph each, with an outline.
      const outlined = outlinedGlyphs(await readPdfFont(SYMBOLS))
      for (const run of runs.filter(isBox)) {
        expect(run.glyphs).toEqual([{ id: expect.any(Number), x: 0, y: 0, reads: '□' }])
        expect(outlined).toContain(run.glyphs[0].id)
      }
    },
  )

  it('Arabic letters print as boxes too', async () => {
    const runs = await drawn('en', 'Mr محمد')
    expect(boxes(runs)).toHaveLength(4)
    // jsPDF swaps each letter for the shape it takes in the word.
    expect(read(runs).normalize('NFKC')).toBe('Mr محمد')
  })

  it.each(LOCALES)('%s: characters that print nothing leave no mark', async (locale) => {
    const runs = await drawn(locale, 'A\u200bB\u200d \u202aC\u202c\ufeff\u0007D')
    expect(read(runs)).toBe('AB CD')
    expect(runs.flatMap((run) => run.glyphs).filter((g) => g.reads === '\u0000')).toEqual([])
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
        // Each run starts where the one before it ends, and the last ends the line.
        line.forEach((run, i) => {
          const blank = HINDI_OR_PUNJABI.test(run.text) && !run.text.endsWith(' ') && i === line.length - 1 ? 2.6 : 0
          expect(run.end - blank, run.text).toBeCloseTo(line[i + 1]?.x ?? start + width, 1)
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
    const names = Object.entries(TYPED).map(([key, { name }]) => [key, name.replace(/ /g, '_')])
    const text = JSON.stringify(Object.fromEntries([...names, ['apart', '김철수Mỹ'.normalize('NFD')]])).repeat(3)
    const doc = await page(locale, text)
    const lines = doc.splitTextToSize(`{ ${text}`, 150) as string[]
    expect(lines.join('')).toBe(`{ ${text}`)
    for (const line of lines) {
      expect(doc.getTextWidth(line)).toBeLessThanOrEqual(150)
      expect(line).not.toMatch(/^[\p{M}\u1160-\u11ff]|[\u094d\u0a4d]$/u)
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
    const fresh = await freshStart()
    await fresh.prefetchPdfFont(locale, ...typed)
    await fresh.prefetchPdfFont(locale, ...typed)
    return vi.mocked(fetch).mock.calls.map(([url]) => String(url).replace(/.*\/(fonts|assets|dist)\//, ''))
  }
  /** The list of a font's pieces, and the ones with these letters. */
  const piecesWith = async (family: string, letters: string) => {
    const pieces = await fontPieces(family)
    return [`${family}/pieces.txt`, ...pieces.flatMap((has, i) => (has.some((ch) => letters.includes(ch)) ? [`${family}/${i + 1}.ttf`] : []))]
  }
  const NEEDS: Array<[locale: string, typed: string, files: string[]]> = [
    ['en', "Sam O'Brien, café, £2, “1½ hours” – paid", []],
    ['en', 'NGUYỄN', ['NotoSans.ttf']],
    ['en', 'Nguye\u0302\u0303n and cafe\u0301', ['NotoSans.ttf']],
    ['en', 'cafe\u0301', []],
    ['it', 'प्रीति', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm']],
    ['id', 'ਗੁਰਪ੍ਰੀਤ', ['NotoSansGurmukhi.ttf', 'harfbuzz.wasm']],
    ['en', 'Thanks 🙏 שלום → ★ ✓', []],
    ['vi', 'NGUYỄN', ['NotoSans.ttf']],
    ['zh-CN', '停车', ['NotoSansSC.ttf']],
    ['hi', 'मीटर', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm']],
    ['hi', '1½ घंटे', ['NotoSansDevanagari.ttf', 'harfbuzz.wasm', 'NotoSans.ttf']],
  ]
  it.each(NEEDS)('%s, with "%s" typed: %j', async (locale, typed, files) => {
    expect(await downloads(locale, { sessions: [{ note: null, addenda: [{ data: { condition_note: typed } }] }] }, undefined)).toEqual(files)
  })

  // Chinese and Korean come in pieces. Their own pages also have a file with the app's words.
  it.each([
    ['en', '赵鑫', [], 'NotoSansSC', '赵鑫'],
    ['en', '김철수', [], 'NotoSansKR', '김철수'],
    ['zh-CN', '停车: 赵鑫', ['NotoSansSC.ttf'], 'NotoSansSC', '赵鑫'],
    ['ko', '주차: 김철수', ['NotoSansKR.ttf'], 'NotoSansKR', '철'],
    ['ko', '金哲洙', ['NotoSansKR.ttf'], 'NotoSansSC', '金哲洙'],
    // Looked up, and not there.
    ['en', 'Kept ❤️ left', [], 'NotoSansSC', ''],
  ])('%s, with "%s" typed: %j and the pieces of %s with %s', async (locale, typed, files, family, letters) => {
    expect(await downloads(locale, { note: typed })).toEqual([...files, ...(await piecesWith(family, letters))])
  })

  it('a name and a note need few pieces: the letters drivers use together stand together', async () => {
    for (const [family, locale, most] of [['NotoSansSC', 'zh-CN', 5], ['NotoSansKR', 'ko', 3]] as const) {
      const { name, note } = TYPED[locale]
      const own = pdfFonts.characterGlyphs((await readPdfFont(family)).buffer)
      const letters = Array.from(name + note).filter((ch) => !own.has(ch.codePointAt(0)!))
      expect((await piecesWith(family, letters.join(''))).length - 1).toBeLessThanOrEqual(most)
    }
  })

  it('a font can have changed since the browser kept it, so it asks. Without a connection it takes what it has', async () => {
    const fresh = await freshStart()
    const saved = fetch
    const asked: string[] = []
    let online = true
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      asked.push(`${init?.cache} ${url.split('/fonts/')[1]}`)
      if (!online && init?.cache !== 'force-cache') throw new TypeError('Failed to fetch')
      return saved(url)
    })
    await fresh.prefetchPdfFont('en', 'Mỹ')
    expect(asked).toEqual(['no-cache NotoSans.ttf'])
    asked.length = 0
    online = false
    expect((await drawn('en', '김', fresh)).map(fontOf)).toEqual(['NotoSansKR'])
    const files = await piecesWith('NotoSansKR', '김')
    expect(asked).toEqual(files.flatMap((file) => [`no-cache ${file}`, `force-cache ${file}`]))
  })

  it('a PDF comes out the same whatever was exported before it', async () => {
    const text = '停车 赵鑫 주차 김철수 ⚠ Mỹ'
    const fonts = async (fresh: typeof pdfFonts) => (await drawn('en', text, fresh)).map((run) => [run.font, run.text])
    const alone = await fonts(await freshStart())
    const fresh = await freshStart()
    for (const locale of LOCALES) await drawn(locale, everyName, fresh)
    expect(await fonts(fresh)).toEqual(alone)
  })

  it('two exports at once download each font once', async () => {
    const fresh = await freshStart()
    await Promise.all([fresh.prefetchPdfFont('vi', '1'), fresh.prefetchPdfFont('en', 'Mỹ')])
    expect(fetch).toHaveBeenCalledOnce()
  })

  const webPage = () => new Response('<!doctype html>\n<html></html>', { headers: { 'Content-Type': 'text/html' } })

  it.each([
    ['its list', () => 'NotoSansSC/pieces.txt', '赵鑫'],
    ['a piece', async () => (await piecesWith('NotoSansSC', '鑫'))[1], '鑫'],
  ])('when %s of a font in pieces is not there, those letters print as boxes, and the next PDF tries again', async (_what, file, lost) => {
    const fresh = await freshStart()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const working = fetch
    const broken = await file()
    vi.stubGlobal('fetch', async (url: string) => (url.endsWith(`/${broken}`) ? webPage() : working(url)))
    const without = await drawn('en', '赵鑫 (Zhao Xin)', fresh)
    expect(boxes(without).join('')).toBe(lost)
    expect(read(without)).toBe('赵鑫 (Zhao Xin)')
    vi.stubGlobal('fetch', working)
    expect(boxes(await drawn('en', '赵鑫 (Zhao Xin)', fresh))).toEqual([])
    expect(warn).toHaveBeenCalledOnce()
  })

  it.each([
    ['fails', () => new Response('', { status: 503 })],
    ['comes back as a web page', webPage],
  ])('when a font %s, its letters print as boxes, and the next PDF tries again', async (_what, broken) => {
    const fresh = await freshStart()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const working = fetch
    const make = async (locale: string) => (await drawn(locale, 'Bà Mỹ', fresh)).map((run) => [run.font, run.text])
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
