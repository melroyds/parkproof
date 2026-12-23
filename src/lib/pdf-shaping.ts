import { openFont, shapeWord, type Glyph, type Script } from './harfbuzz'
import type { PdfFont, PdfGlyph } from './pdf-text'

export { loadHarfBuzz } from './harfbuzz'

/**
 * Hindi and Punjabi spelling in the PDFs.
 *
 * jsPDF draws one glyph per character, in the order they were typed. These
 * two scripts need more: the short i is typed after its letter but drawn
 * before it, and letters join into new shapes. Drawn jsPDF's way, every
 * such word is misspelt. This module has HarfBuzz work out each word's
 * glyphs, and pdf-text.ts writes those into the page instead.
 *
 * pdf-fonts.ts loads it for a PDF with Hindi or Punjabi in it only.
 */

/** HarfBuzz's fonts by family, open for the next PDF. */
const openFonts = new Map<string, number>()

/** Returns the function that spells a word in this font. HarfBuzz must be loaded. */
export function speller({ family, base64, codes }: PdfFont, script: Script): (word: string) => PdfGlyph[] {
  const font = openFonts.get(family) ?? openFont(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
  openFonts.set(family, font)
  const characters = new Map(Array.from(codes, ([code, id]) => [id, code]))
  const known = new Map<string, PdfGlyph[]>()
  return (word) => {
    const glyphs = known.get(word) ?? label(shapeWord(font, script, word), word, characters)
    known.set(word, glyphs)
    return glyphs
  }
}

/** The signs that only join letters. A glyph that shows one has it as its own character. */
const JOINERS = /[\u094D\u0A4D\u200C\u200D]/g

/**
 * Says what each glyph reads as, for readers that ignore ActualText: its own
 * character if it has one, or else the first of its letters that no other
 * glyph shows. A PDF glyph reads as one character at most, so a joined shape
 * gives only its first.
 */
function label(glyphs: Glyph[], text: string, characters: Map<number, number>): PdfGlyph[] {
  const starts = [...new Set(glyphs.map((g) => g.at)), text.length].sort((a, b) => a - b)
  const lettersFrom = (i: number) => text.slice(starts[i], starts[i + 1]).replace(JOINERS, '')
  const unread = new Map(starts.map((start, i) => [start, Array.from(lettersFrom(i), (ch) => ch.charCodeAt(0))]))
  const labelled = glyphs.map((g) => ({ ...g, reads: characters.get(g.id) }))
  for (const { at, reads } of labelled) {
    const letters = unread.get(at)!
    if (reads && letters.includes(reads)) letters.splice(letters.indexOf(reads), 1)
  }
  return labelled.map((g) => ({ ...g, reads: g.reads ?? unread.get(g.at)!.shift() }))
}
