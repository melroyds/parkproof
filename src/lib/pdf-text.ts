import type { Font, jsPDF } from 'jspdf'
import symbolFile from './pdf-symbols.ttf?inline'
import type { Glyph } from './harfbuzz'

/**
 * Every letter a driver types, drawn in the PDFs.
 *
 * jsPDF draws a string in one font. A letter that font lacks is left out
 * without a word, and in the built-in Helvetica it turns the whole string
 * into garbage. A name, a note or an appeal letter can be in any alphabet,
 * and a council reads these PDFs. So this module cuts such a line into words
 * and draws each one in the first font that has all of it: the page's own,
 * then the others pdf-fonts.ts downloaded for this text. A letter no font
 * has, or an emoji, prints as an empty box, so it can be seen to be missing.
 *
 * pdf-fonts.ts installs it on every document. The PDF code calls doc.text,
 * splitTextToSize and getTextWidth as it would without it, and so do the
 * tables. A line the page's own font can draw goes through jsPDF untouched,
 * except in Hindi and Punjabi, which jsPDF misspells (pdf-shaping.ts).
 */

/** A font to draw with. */
export type PdfFont = {
  family: string
  /** The file, the way jsPDF takes it. */
  base64: string
  /** The number each character is written as in the PDF: its glyph, or its byte in a built-in font. */
  codes: ReadonlyMap<number, number>
  /** Hindi and Punjabi only: the glyphs of a word (pdf-shaping.ts). */
  spell?: (word: string) => PdfGlyph[]
}

/** `reads` is the one character a glyph reads as on its own. */
export type PdfGlyph = Omit<Glyph, 'at'> & { reads?: number }

/** What jsPDF keeps about an embedded font (its types say any). */
type FontData = {
  widthOfGlyph: (glyph: number) => number
  /** The glyphs to embed, their widths, and the character each one reads as. */
  glyIdsUsed: number[]
  Unicode: { widths: Array<number | number[]> }
  toUnicode: Record<number, number>
}

/** What jsPDF hands round while it draws text. preProcessText has the lines, postProcessText has them ready for the page. */
type TextEvent = {
  text: Array<string | [string] | [string, number, number]>
  mutex: { activeFontKey: string; activeFontSize: number; fonts: Record<string, Font>; isHex?: boolean }
}

/** Part of a line, in one font. */
type Run = { font: PdfFont; text: string }

/** `marked` when the glyphs don't read back as the text, so the PDF has to say what it is. */
type Word = { text: string; glyphs: PdfGlyph[]; marked: boolean }

/** jsPDF's built-in fonts, helvetica and courier. They have the WinAnsi (cp1252) characters only, a byte each. */
const BUILT_IN: PdfFont = {
  family: '',
  base64: '',
  codes: new Map(
    Array.from(new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, byte) => byte)))
      .map((ch, byte): [number, number] => [ch.charCodeAt(0), byte])
      .filter(([code]) => !/\p{Cc}/u.test(String.fromCharCode(code))),
  ),
}

/** Symbols from a phone's keyboard that most fonts lack. The file is part of the app: scripts/_subset_pdf_fonts.py makes it, in this order. */
const SYMBOLS: PdfFont = {
  family: 'ParkProofSymbols',
  base64: symbolFile.split(',')[1],
  codes: new Map(Array.from(' ←↑→↓↔↕↖↗↘↙√∆∞≈≠≤≥※■▪▲▼◆◇○●★☆✓□', (ch, i) => [ch.charCodeAt(0), i + 1])),
}

/** The box, for anything no font has. */
const BOX: PdfFont = { ...SYMBOLS }

function has(font: PdfFont, text: string): boolean {
  // A PDF can have a hundred fonts, and most lack the first letter. So it stops there.
  for (const ch of text) if (!font.codes.has(ch.codePointAt(0)!)) return false
  return true
}

/** Can jsPDF's built-in fonts draw every character of `text`? */
export const isWinAnsiText = (text: string): boolean => has(BUILT_IN, text)

/** Can the symbol font, which every PDF has? */
export const isSymbolText = (text: string): boolean => has(SYMBOLS, text)

/** Hindi and Punjabi letters, which join. */
const JOINS = /[\u0900-\u097F\u0A00-\u0A7F]/

/**
 * What a reader sees as one character: a letter with its marks, a Korean
 * syllable in its parts, letters joined by U+094D or U+0A4D (U+200C and
 * U+200D steer how), a flag, or an emoji made of several.
 */
const CHARACTER = String.raw`(?:\p{RI}{2}|[\u1100-\u115F][\u1160-\u11A7][\u11A8-\u11FF]?|.)(?:[\u094D\u0A4D][\u200C\u200D]?\p{L}|\u200D\p{ExtPict}|[\p{M}\p{EMod}\u{E0020}-\u{E007F}\u200C\u200D])*`
const CHARACTERS = new RegExp(CHARACTER, 'gsu')

/** Letters and digits that stand together, or one other character, each with the spaces after it. */
const WORDS = new RegExp(String.raw`(?:[\p{L}\p{N}][\p{M}\u200C\u200D]*)+ *|${CHARACTER} *`, 'gsu')

/** Characters that print nothing: controls, zero-width spaces, direction marks. In Hindi and Punjabi, U+200C and U+200D are for HarfBuzz. */
const INVISIBLE = /[\p{Cc}\p{DI}]/gu
const INVISIBLE_BUT_JOINERS = /(?![\u200C\u200D])[\p{Cc}\p{DI}]/gu

/** Text as it is drawn: what prints nothing goes, and an accent typed apart joins its letter. */
const tidied = (text: string): string =>
  JOINS.test(text) ? text.replace(INVISIBLE_BUT_JOINERS, '') : text.replace(INVISIBLE, '').normalize('NFC')

const NO_BREAK_SPACE = 0xa0

const hex = (n: number, digits = 4) => n.toString(16).padStart(digits, '0')

/** Makes a document draw its text with these fonts, tried in the order given. */
export function installPdfText(doc: jsPDF, fonts: PdfFont[]): void {
  const pageFont = (active: Font): PdfFont => fonts.find((font) => font.family === active.fontName) ?? BUILT_IN

  /** Does jsPDF draw this line right? In a built-in font it turns a tab into spaces. */
  const isPlain = (line: string, page: PdfFont): boolean =>
    !page.spell && has(page, page === BUILT_IN ? line.replace(/[\t\r\n]/g, ' ') : line) && line.normalize('NFC') === line

  const cut = (line: string, page: PdfFont): Run[] => {
    const inOrder = [page, SYMBOLS, ...fonts.filter((font) => font !== page)]
    const runs: Run[] = []
    const add = (font: PdfFont, text: string) => {
      const last = runs.at(-1)
      if (last?.font === font && font !== BOX) last.text += text
      else if (text) runs.push({ font, text })
    }
    for (const word of line.replace(/[^\S \uFEFF]/g, ' ').match(WORDS) ?? []) {
      const whole = tidied(word)
      const font = inOrder.find((font) => has(font, whole))
      if (font) add(font, whole)
      else {
        for (const character of word.match(CHARACTERS) ?? []) {
          const text = tidied(character)
          const font = inOrder.find((font) => has(font, text))
          add(font ?? BOX, font ? text : character)
        }
      }
    }
    return runs
  }

  const getFont = doc.getFont.bind(doc) as (family: string, style: string) => Font

  /** The fonts below that this document has. jsPDF makes its own list again each time it is asked, which is slow. */
  const added = new Map<string, Font>()

  /** A font as this document knows it. jsPDF puts every font it is given in the file, so it is given one when a line first needs it. */
  const inDocument = ({ family, base64 }: PdfFont): Font => {
    let font = added.get(family)
    if (!font) {
      if (!(family in doc.getFontList())) {
        doc.addFileToVFS(`${family}.ttf`, base64)
        doc.addFont(`${family}.ttf`, family, 'normal')
      }
      font = getFont(family, 'normal')
      added.set(family, font)
    }
    return font
  }

  const unitWidth = doc.getStringUnitWidth.bind(doc) as (text: string, options?: object) => number

  /** A line's width in 1/1000 of the font size. */
  const widthOf = (line: string, page: PdfFont, active: Font): number =>
    cut(line, page)
      .map((run) => {
        // jsPDF kerns the built-in fonts when it measures, but not when it draws.
        if (run.font === BUILT_IN) return unitWidth(run.text, { font: active, doKerning: false }) * 1000
        const words = read(run, (run.font === page ? active : inDocument(run.font)).metadata)
        return words.flatMap(({ glyphs }) => glyphs).reduce((sum, glyph) => sum + glyph.advance, 0)
      })
      .reduce((sum, width) => sum + width, 0)

  /**
   * A line as PDF operators. jsPDF writes `<` before it and `> Tj` after it,
   * so it starts and ends inside a hex string, in the page's font.
   */
  const draw = (line: string, page: PdfFont, active: Font, size: number): string => {
    let current = active
    const switchTo = (font: Font): string => {
      if (font === current) return ''
      current = font
      return `> Tj\n/${font.id} ${size} Tf\n<`
    }
    const runs = cut(line, page)
    const drawn = runs.map((run, i) => {
      const font = run.font === page ? active : inDocument(run.font)
      if (run.font === BUILT_IN) return switchTo(font) + Array.from(run.text, (ch) => hex(BUILT_IN.codes.get(ch.charCodeAt(0))!, 2)).join('')
      const words = read(run, font.metadata)
      return switchTo(font) + words.map((word) => write(word, font.metadata, size, i < runs.length - 1)).join('')
    })
    return drawn.join('') + switchTo(active)
  }

  let lines: string[] = []
  doc.internal.events.subscribe('preProcessText', ({ text, mutex }: TextEvent) => {
    const page = pageFont(mutex.fonts[mutex.activeFontKey])
    lines = text.map((line) => (typeof line === 'string' ? line : line[0]))
    if (lines.every((line) => isPlain(line, page))) lines = []
  })
  doc.internal.events.subscribe('postProcessText', (event: TextEvent) => {
    // Justified text comes back in more pieces than it went in. No PDF here uses it.
    if (lines.length !== event.text.length) return
    const { mutex } = event
    const active = mutex.fonts[mutex.activeFontKey]
    mutex.isHex = true
    event.text = event.text.map((drawn, i) => {
      const line = draw(lines[i], pageFont(active), active, mutex.activeFontSize)
      return Array.isArray(drawn) && drawn.length === 3 ? [line, drawn[1], drawn[2]] : line
    })
  })

  doc.getStringUnitWidth = (text: string, options?: { font?: Font }) => {
    const active = options?.font ?? doc.getFont()
    const page = pageFont(active)
    return isPlain(text, page) ? unitWidth(text, options) : widthOf(text, page, active) / 1000
  }

  const splitToSize = doc.splitTextToSize.bind(doc) as (text: string, width: number, options?: object) => string[]
  doc.splitTextToSize = (text: string | string[], width: number, options?: { fontSize?: number }) => {
    const active = doc.getFont()
    const page = pageFont(active)
    const room = (width * doc.internal.scaleFactor * 1000) / (options?.fontSize ?? doc.getFontSize())
    const paragraphs = Array.isArray(text) ? text : String(text).split(/\r?\n/)
    return paragraphs.flatMap((paragraph) =>
      isPlain(paragraph, page) ? splitToSize(paragraph, width, options) : wrap(paragraph, room, (line) => widthOf(line, page, active)),
    )
  }
}

/** A run's glyphs, word by word in Hindi and Punjabi. */
function read({ font, text }: Run, data: FontData): Word[] {
  const plain = (code: number): PdfGlyph => {
    const id = font.codes.get(code)!
    // jsPDF can't write down that a glyph reads as a character above U+FFFF.
    return { id, advance: pdfWidth(id, data), x: 0, y: 0, reads: code > 0xffff ? undefined : code }
  }
  if (font === BOX) return [{ text, glyphs: [plain(0x25a1)], marked: true }]
  const { spell } = font
  // A character above U+FFFF is a word by itself, so that it can be marked.
  const words = text.match(spell ? /^ +|[^ ]+ */g : /[^\0-\uFFFF]|[\0-\uFFFF]+/gu) ?? []
  return words.map((word) => {
    if (!spell || !JOINS.test(word)) {
      const glyphs = Array.from(word, (ch) => plain(ch.codePointAt(0)!))
      return { text: word, glyphs, marked: glyphs.some((glyph) => !glyph.reads) }
    }
    // It ends in no-break spaces, or in one that takes no room: see `write`.
    const letters = word.trimEnd()
    const blank = plain(NO_BREAK_SPACE)
    const blanks = letters === word ? [{ ...blank, advance: 0 }] : Array.from(word.slice(letters.length), () => blank)
    return { text: word, glyphs: [...spell(letters), ...blanks], marked: true }
  })
}

/**
 * A word's glyphs, from inside a hex string to inside the next one.
 *
 * Joined letters don't read back as the word, and a box reads as a box. So
 * those carry their own text (ActualText) for search and copy. A word's
 * spaces go in there with it, because Chrome's reader drops a run of text
 * that is only a space. The no-break space at the end prints nothing: MuPDF
 * (SumatraPDF) reads the last letters twice when the last glyph reads the
 * same as the end of the ActualText.
 */
function write({ text, glyphs, marked }: Word, data: FontData, size: number, moreFollows: boolean): string {
  if (!marked) return glyphs.map((g) => embed(g, data)).join('')
  const actual = Array.from({ length: text.length }, (_, i) => hex(text.charCodeAt(i))).join('')
  return `> Tj\n/Span <</ActualText <FEFF${actual}> >> BDC\n${place(glyphs, data, size, moreFollows)}\nEMC\n<`
}

/** The width jsPDF gives a glyph in the PDF. */
const pdfWidth = (id: number, data: FontData) => Math.trunc(data.widthOfGlyph(id))

/** Marks a glyph for embedding, as jsPDF does for the ones it draws. Returns it as hex. */
function embed({ id, reads }: PdfGlyph, data: FontData): string {
  data.glyIdsUsed.push(id)
  if (!data.Unicode.widths.includes(id)) data.Unicode.widths.push(id, [pdfWidth(id, data)])
  if (reads) data.toUnicode[id] ??= reads
  return hex(id)
}

/**
 * Glyphs in their places. A number inside TJ moves the pen left between two
 * glyphs, and Ts lifts what follows off the line. The blank that closes
 * every word puts both back.
 */
function place(glyphs: PdfGlyph[], data: FontData, size: number, moreFollows: boolean): string {
  const out: string[] = []
  let row = ''
  let move = 0
  let lift = 0
  const endRow = () => {
    if (row) out.push(`[${row.replaceAll('><', '')}] TJ`)
    row = ''
  }
  for (const g of glyphs) {
    if (g.y !== lift) {
      endRow()
      lift = g.y
      out.push(`${((lift * size) / 1000).toFixed(3)} Ts`)
    }
    move += g.x
    if (move) row += ` ${-move} `
    row += `<${embed(g, data)}>`
    move = g.advance - g.x - pdfWidth(g.id, data)
  }
  if (move && moreFollows) row += ` ${-move}`
  endRow()
  return out.join('\n')
}

/**
 * jsPDF's line breaking (at spaces only), with the text measured as it will
 * be drawn. A word's font doesn't depend on the words around it, so their
 * widths add up.
 */
function wrap(paragraph: string, room: number, widthOf: (text: string) => number): string[] {
  const lines: string[] = []
  // The line so far and its width, with the space before the next word.
  let line = ''
  let width = 0
  const endLine = (text: string) => {
    lines.push(text)
    line = ''
    width = 0
  }
  const add = (text: string) => {
    line += `${text} `
    width += widthOf(`${text} `)
  }
  for (const word of paragraph.split(' ')) {
    const wide = widthOf(word)
    if (width + wide > room && wide <= room) endLine(line.slice(0, -1))
    if (width + wide <= room) {
      add(word)
      continue
    }
    // Longer than a whole line: fill this one, then as many as it takes.
    let rest: string[] = word.match(CHARACTERS) ?? []
    const first = (count: number) => rest.slice(0, count).join('')
    for (;;) {
      // How many characters fit, by halving. The narrowest are about 1/5 of the size wide.
      let fit = line ? 0 : 1
      let most = Math.min(rest.length, Math.ceil(room / 190))
      while (fit < most) {
        const middle = Math.ceil((fit + most) / 2)
        if (width + widthOf(first(middle)) <= room) fit = middle
        else most = middle - 1
      }
      if (fit === rest.length) break
      endLine(line + first(fit))
      rest = rest.slice(fit)
    }
    add(rest.join(''))
  }
  return [...lines, line.slice(0, -1)]
}
