// Test-only: PDFs that load their fonts from disk, and what a finished PDF
// draws. jsPDF keeps each page as a list of PDF operators. drawnText walks
// the text ones and says which glyphs went where, and what a reader's
// search and copy find there. embeddedFont and outlinedGlyphs say which
// glyphs the finished file can draw at all.
import { vi } from 'vitest'
import type { Font, jsPDF } from 'jspdf'

const nodeProcess = (globalThis as unknown as { process: { cwd: () => string } }).process

/** Answers fetch with the files a PDF downloads: the fonts in public/fonts, and HarfBuzz. Returns the mock. */
export async function stubPdfDownloads() {
  const fs = (await import('node:fs' as string)) as { readFileSync: (path: string) => Uint8Array<ArrayBuffer> }
  const fetch = vi.fn(async (url: string) => {
    const file = url.endsWith('.wasm') ? 'node_modules/harfbuzzjs/dist/harfbuzz.wasm' : `public/fonts/${url.split('/').pop()}`
    return new Response(fs.readFileSync(`${nodeProcess.cwd()}/${file}`))
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** One stretch of text: a marked word (with the spaces after it), or the plain text between two. */
export interface DrawnText {
  page: number
  /** The font's family, and the name this PDF gives it (bold and regular have one each). */
  font: string
  fontId: string
  size: number
  /** Where the pen starts and ends, and the baseline, in points. y counts up from the bottom of the page. */
  x: number
  end: number
  y: number
  /** What search and copy find. */
  text: string
  /** Each glyph: its place from x in 1/1000 of the size, and the character it reads as on its own. */
  glyphs: Array<{ id: number; x: number; y: number; reads: string }>
}

type FontData = { widthOfGlyph: (id: number) => number; toUnicode: Record<number, number> }

const TOKENS = /\[[^\]]*\]|<<.*?>>|<[0-9a-f]*>|\((?:\\.|[^\\()])*\)|\/[^\s/<[(]+|[^\s<[(]+/gis

export function drawnText(doc: jsPDF): DrawnText[] {
  const internal = doc.internal as unknown as { pages: string[][]; getFont: (family: string, style: string) => Font }
  const fonts = new Map(
    Object.entries(doc.getFontList())
      .flatMap(([family, styles]) => styles.map((style) => internal.getFont(family, style)))
      .map((font) => [`/${font.id}`, font]),
  )
  const out: DrawnText[] = []
  internal.pages.slice(1).forEach((page, index) => {
    let font: Font | undefined
    let [size, x, lineX, y, leading, rise] = [0, 0, 0, 0, 0, 0]
    const moveLine = (right: number, up: number) => {
      lineX += right
      x = lineX
      y += up
    }
    let marked: DrawnText | null = null
    let stack: string[] = []
    const open = (text = ''): DrawnText => ({ page: index + 1, font: font!.fontName, fontId: String(font!.id), size, x, end: x, y, text, glyphs: [] })
    const show = (operand: string) => {
      const piece = marked ?? open()
      const data = font!.metadata as FontData
      if (operand.startsWith('(')) piece.text += operand.slice(1, -1).replace(/\\(.)/g, '$1')
      for (const [, codes, move] of operand.startsWith('(') ? [] : operand.matchAll(/<([0-9a-f]*)>|([-\d.]+)/gi)) {
        if (move) x -= (Number(move) * size) / 1000
        for (const code of codes?.match(/.{4}/g) ?? []) {
          const id = parseInt(code, 16)
          const reads = String.fromCharCode(data.toUnicode[id] ?? 0)
          piece.glyphs.push({ id, x: ((x - piece.x) * 1000) / size, y: (rise * 1000) / size, reads })
          if (!marked) piece.text += reads
          x += (Math.trunc(data.widthOfGlyph(id)) * size) / 1000
        }
      }
      piece.end = x
      if (!marked && piece.text) out.push(piece)
    }
    for (const token of page.join('\n').match(TOKENS) ?? []) {
      if (token === 'Tf') [font, size] = [fonts.get(stack.at(-2)!), Number(stack.at(-1))]
      else if (token === 'TL') leading = Number(stack.at(-1))
      else if (token === 'Ts') rise = Number(stack.at(-1))
      else if (token === 'BT') [lineX, x, y] = [0, 0, 0]
      else if (token === 'Td') moveLine(Number(stack.at(-2)), Number(stack.at(-1)))
      else if (token === 'T*') moveLine(0, -leading)
      else if (token === 'BDC') {
        const codes = /ActualText <FEFF([0-9a-f]*)>/i.exec(stack.at(-1)!)![1].match(/.{4}/g) ?? []
        marked = open(String.fromCharCode(...codes.map((code) => parseInt(code, 16))))
      } else if (token === 'EMC') {
        out.push(marked!)
        marked = null
      } else if (token === 'Tj' || token === 'TJ') show(stack.at(-1)!)
      stack = /^[a-z*]+$/i.test(token) ? [] : [...stack, token]
    }
  })
  return out
}

/** The TrueType font a finished PDF holds under one of its names for a font. */
export function embeddedFont(file: string, fontId: string): Uint8Array<ArrayBuffer> {
  // The font, its descendant, that one's descriptor, and the font file.
  let at = 0
  for (const key of [`/${fontId} `, '/DescendantFonts \\[', '/FontDescriptor ', '/FontFile2 ']) {
    at = file.indexOf(`\n${new RegExp(`${key}(\\d+) 0 R`).exec(file.slice(at))![1]} 0 obj`)
  }
  const start = file.indexOf('stream\n', at) + 7
  return Uint8Array.from(Array.from(file.slice(start, file.indexOf('endstream', start)), (c) => c.charCodeAt(0)))
}

/** The glyphs a TrueType font has an outline for. Any other prints as a blank. */
export function outlinedGlyphs(font: Uint8Array): Set<number> {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength)
  const tables = new Map<string, number>()
  for (let at = 12; at < 12 + 16 * view.getUint16(4); at += 16) {
    tables.set(String.fromCharCode(...font.subarray(at, at + 4)), view.getUint32(at + 8))
  }
  const loca = tables.get('loca')!
  const long = view.getInt16(tables.get('head')! + 50) === 1
  const offset = (id: number) => (long ? view.getUint32(loca + 4 * id) : 2 * view.getUint16(loca + 2 * id))
  const ids = Array.from({ length: view.getUint16(tables.get('maxp')! + 4) }, (_, id) => id)
  return new Set(ids.filter((id) => offset(id + 1) > offset(id)))
}

/** A file in public/fonts. */
export async function readPdfFont(name: string): Promise<Uint8Array<ArrayBuffer>> {
  const fs = (await import('node:fs' as string)) as { readFileSync: (path: string) => Uint8Array<ArrayBuffer> }
  return fs.readFileSync(`${nodeProcess.cwd()}/public/fonts/${name}`)
}

/** A word's glyphs as HarfBuzz's own JavaScript wrapper gives them, placed the way drawnText places them. */
export async function harfbuzzShaper(fontFile: string, script: string, language: string) {
  const hb = await import('harfbuzzjs')
  const font = new hb.Font(new hb.Face(new hb.Blob(await readPdfFont(fontFile)), 0))
  return (word: string): Array<{ id: number; x: number; y: number }> => {
    const buffer = new hb.Buffer()
    buffer.addText(word)
    buffer.setDirection(hb.Direction.LTR)
    buffer.setScript(script)
    buffer.setLanguage(language)
    hb.shape(font, buffer)
    let pen = 0
    return buffer.getGlyphInfosAndPositions().map((g) => {
      const place = { id: g.codepoint, x: pen + (g.xOffset ?? 0), y: g.yOffset ?? 0 }
      pen += g.xAdvance ?? 0
      return place
    })
  }
}
