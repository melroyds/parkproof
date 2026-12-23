import type { Font, jsPDF } from 'jspdf'
import { openFont, shapeWord, type Glyph, type Script } from './harfbuzz'

export { loadHarfBuzz } from './harfbuzz'

/**
 * Hindi and Punjabi spelling in the PDFs.
 *
 * jsPDF draws one glyph per character, in the order they were typed. These
 * two scripts need more: the short i is typed after its letter but drawn
 * before it, and letters join into new shapes. Drawn jsPDF's way, every
 * such word is misspelt. This module has HarfBuzz work out each word's
 * glyphs and writes those into the page instead.
 *
 * pdf-fonts.ts loads it for hi and pa only, and installs it on a document
 * when it registers the font. The PDF code calls doc.text, splitTextToSize
 * and getTextWidth as it does for every language. Everything in another
 * font still goes through jsPDF untouched: the signature blocks and
 * commands, for one, are in courier.
 */

/**
 * Hindi and Punjabi letters, and the two invisible characters that steer how
 * they join (some keyboards type them, and so do emoji). jsPDF would print
 * those two as marks. HarfBuzz hides them.
 */
const NEEDS_SHAPING = /[\u0900-\u097F\u0A00-\u0A7F\u200C\u200D]/
const NO_BREAK_SPACE = 0xa0

/** What jsPDF keeps about an embedded font (its types say any). */
type FontData = {
  characterToGlyph: (code: number) => number
  widthOfGlyph: (glyph: number) => number
  cmap: { unicode: { codeMap: Record<string, number> } }
  /** The glyphs to embed, their widths, and the character each one reads as. */
  glyIdsUsed: number[]
  Unicode: { widths: Array<number | number[]> }
  toUnicode: Record<number, number>
}

/** What jsPDF hands round while it draws text. preProcessText has the lines, postProcessText has them as hex glyph ids. */
type TextEvent = {
  text: Array<string | [string] | [string, number, number]>
  mutex: { activeFontKey: string; activeFontSize: number; fonts: Record<string, Font> }
}

type Word = {
  /** The word and the spaces after it, less any character the font doesn't have (an emoji, say). */
  text: string
  /** `reads` is the one character a glyph reads as on its own. */
  glyphs: Array<Glyph & { reads?: number }>
  width: number
}

/** A line's words, each with the spaces after it. Other white space (a pasted tab) counts as a space. */
const wordsOf = (line: string): string[] => line.replace(/[^\S ]/g, ' ').match(/^ +|[^ ]+ */g) ?? []

const hex = (n: number) => n.toString(16).padStart(4, '0')

/** HarfBuzz's fonts by family, open for the next PDF. */
const openFonts = new Map<string, number>()

/** Makes a document spell its text in this font. The font must be registered on it already, and HarfBuzz loaded. */
export function installShaping(doc: jsPDF, config: { family: string; script: Script; base64: string }): void {
  const { family, script } = config
  const font = openFonts.get(family) ?? openFont(Uint8Array.from(atob(config.base64), (c) => c.charCodeAt(0)))
  openFonts.set(family, font)
  const isShaped = (active: Font) => active.fontName === family

  const known = new Map<string, Word>()
  let ownCharacters: Map<number, number> | undefined
  /** A word's glyphs. Every style of the family is the same file, so one style's data does for all. */
  const read = (source: string, data: FontData): Word => {
    let word = known.get(source)
    if (!word) {
      const text = Array.from(source).filter((ch) => data.characterToGlyph(ch.charCodeAt(0))).join('')
      const shaped = NEEDS_SHAPING.test(text) ? text.trimEnd() : ''
      ownCharacters ??= new Map(Object.entries(data.cmap.unicode.codeMap).map(([code, id]) => [id, Number(code)]))
      const glyphs = shaped ? label(shapeWord(font, script, shaped), shaped, ownCharacters) : []
      for (let at = shaped.length; at < text.length; at++) {
        // The spaces after a shaped word are no-break spaces: see `draw`.
        glyphs.push(plainGlyph(shaped ? NO_BREAK_SPACE : text.charCodeAt(at), at, data))
      }
      word = { text, glyphs, width: glyphs.reduce((sum, g) => sum + g.advance, 0) }
      known.set(source, word)
    }
    return word
  }
  const widthOf = (text: string, data: FontData) => wordsOf(text).reduce((sum, word) => sum + read(word, data).width, 0)

  /**
   * A line as PDF operators. jsPDF writes `<` before it and `> Tj` after
   * it, so it starts and ends inside a hex string.
   *
   * Glyphs in drawing order don't read back as the word, so each word
   * carries its own text (ActualText) for search and copy. Its spaces go in
   * there with it, because Chrome's reader drops a piece of text that is
   * only a space. A shaped word always ends in a no-break space, which
   * prints nothing: MuPDF (SumatraPDF) reads the last letters twice when
   * the last glyph reads the same as the end of the ActualText.
   */
  const draw = (line: string, data: FontData, size: number): string =>
    wordsOf(line)
      .map((source) => {
        const { text, glyphs } = read(source, data)
        if (!NEEDS_SHAPING.test(text)) return glyphs.map((g) => embed(g, data)).join('')
        const ended = text.endsWith(' ') ? glyphs : [...glyphs, plainGlyph(NO_BREAK_SPACE, text.length, data)]
        const actual = Array.from({ length: text.length }, (_, i) => hex(text.charCodeAt(i))).join('')
        return `> Tj\n/Span <</ActualText <FEFF${actual}> >> BDC\n${place(ended, data, size)}\nEMC\n<`
      })
      .join('')

  let lines: string[] = []
  doc.internal.events.subscribe('preProcessText', ({ text, mutex }: TextEvent) => {
    lines = isShaped(mutex.fonts[mutex.activeFontKey]) ? text.map((line) => (typeof line === 'string' ? line : line[0])) : []
  })
  doc.internal.events.subscribe('postProcessText', (event: TextEvent) => {
    // Justified text comes back in more pieces than it went in. No PDF here uses it.
    if (lines.length !== event.text.length) return
    const { activeFontKey, activeFontSize, fonts } = event.mutex
    event.text = event.text.map((drawn, i) => {
      const line = draw(lines[i], fonts[activeFontKey].metadata, activeFontSize)
      return Array.isArray(drawn) && drawn.length === 3 ? [line, drawn[1], drawn[2]] : line
    })
  })

  const unitWidth = doc.getStringUnitWidth.bind(doc)
  doc.getStringUnitWidth = (text: string, options?: { font?: Font }) => {
    const active = options?.font ?? doc.getFont()
    return isShaped(active) ? widthOf(text, active.metadata) / 1000 : unitWidth(text, options)
  }

  const splitToSize = doc.splitTextToSize.bind(doc) as (text: string | string[], width: number, options?: object) => string[]
  doc.splitTextToSize = (text: string | string[], width: number, options?: { fontSize?: number }) => {
    const active = doc.getFont()
    if (!isShaped(active)) return splitToSize(text, width, options)
    const room = (width * doc.internal.scaleFactor * 1000) / (options?.fontSize ?? doc.getFontSize())
    const paragraphs = Array.isArray(text) ? text : String(text).split(/\r?\n/)
    return paragraphs.flatMap((paragraph) => wrap(paragraph, room, (part) => widthOf(part, active.metadata)))
  }
}

function plainGlyph(code: number, at: number, data: FontData) {
  const id = data.characterToGlyph(code)
  return { id, at, advance: data.widthOfGlyph(id), x: 0, y: 0, reads: code }
}

/** The signs that only join letters. A glyph that shows one has it as its own character. */
const JOINERS = /[\u094D\u0A4D\u200C\u200D]/g

/**
 * Says what each glyph reads as, for readers that ignore ActualText: its own
 * character if it has one, or else the first of its letters that no other
 * glyph shows. A PDF glyph reads as one character at most, so a joined shape
 * gives only its first.
 */
function label(glyphs: Glyph[], text: string, ownCharacters: Map<number, number>): Word['glyphs'] {
  const starts = [...new Set(glyphs.map((g) => g.at)), text.length].sort((a, b) => a - b)
  const lettersFrom = (i: number) => text.slice(starts[i], starts[i + 1]).replace(JOINERS, '')
  const unread = new Map(starts.map((start, i) => [start, Array.from(lettersFrom(i), (ch) => ch.charCodeAt(0))]))
  const labelled = glyphs.map((g) => ({ ...g, reads: ownCharacters.get(g.id) }))
  for (const { at, reads } of labelled) {
    const letters = unread.get(at)!
    if (reads && letters.includes(reads)) letters.splice(letters.indexOf(reads), 1)
  }
  return labelled.map((g) => ({ ...g, reads: g.reads ?? unread.get(g.at)!.shift() }))
}

/** The width jsPDF gives a glyph in the PDF. */
const pdfWidth = (id: number, data: FontData) => Math.trunc(data.widthOfGlyph(id))

/** Marks a glyph for embedding, as jsPDF does for the ones it draws. Returns it as hex. */
function embed({ id, reads }: Word['glyphs'][number], data: FontData): string {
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
function place(glyphs: Word['glyphs'], data: FontData, size: number): string {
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
  endRow()
  return out.join('\n')
}

/** jsPDF's line breaking (at spaces only), with HarfBuzz's widths. */
function wrap(paragraph: string, room: number, widthOf: (text: string) => number): string[] {
  const lines: string[][] = [[]]
  let used = 0
  const gap = () => (lines[lines.length - 1].length ? widthOf(' ') : 0)
  const add = (word: string) => {
    used += gap() + widthOf(word)
    lines[lines.length - 1].push(word)
  }
  const addLine = (word: string) => {
    lines.push([])
    used = 0
    add(word)
  }
  for (const word of paragraph.split(' ')) {
    const width = widthOf(word)
    const left = room - used - gap()
    if (width <= left) add(word)
    else if (width <= room) addLine(word)
    else {
      // Longer than a whole line: fill this one, then as many as it takes.
      const [first, ...rest] = chop(word, left, room, widthOf)
      add(first)
      rest.forEach(addLine)
    }
  }
  return lines.map((words) => words.join(' '))
}

/**
 * Letters that stay on one line: a letter with its vowel signs and marks,
 * and every letter joined to it. U+094D and U+0A4D join the next letter,
 * U+200C and U+200D steer how.
 */
const JOINED_LETTERS = /(?:.[\p{M}\u200C\u200D]*[\u094D\u0A4D][\u200C\u200D]?(?=\p{L}))*.[\p{M}\u200C\u200D]*/gsu

/** A word cut to fit what is left of a line, then whole lines. */
function chop(word: string, first: number, room: number, widthOf: (text: string) => number): string[] {
  const parts = ['']
  let left = first
  for (const letters of word.match(JOINED_LETTERS) ?? []) {
    const width = widthOf(letters)
    if (width > left && (parts.length === 1 || parts[parts.length - 1])) {
      parts.push('')
      left = room
    }
    parts[parts.length - 1] += letters
    left -= width
  }
  return parts
}
