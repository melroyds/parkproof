import type { jsPDF } from 'jspdf'
import type { Script } from './harfbuzz'
import { installPdfText, isSymbolText, isWinAnsiText, type PdfFont } from './pdf-text'

/**
 * The fonts the PDFs are drawn with.
 *
 * jsPDF's built-in fonts have the WinAnsi (cp1252) characters only. That is
 * enough for our own words in English, Italian and Indonesian, so those
 * pages use Helvetica. The other languages' pages use a Noto Sans font. A
 * driver can type anything, so any PDF also gets the fonts its record's own
 * text needs, and pdf-text.ts draws each word in the right one.
 *
 * Architecture notes:
 *  - **Self-hosted**, from `public/fonts/`, so an export never depends on
 *    someone else's server. scripts/_subset_pdf_fonts.py cuts the files.
 *    They aren't in the service worker's precache: a font is downloaded for
 *    the first PDF that needs it, and kept until the app reloads.
 *  - **Chinese and Korean come in pieces.** Their whole fonts are 10 MB and
 *    6 MB. The file their pages use has our own strings' characters, and a
 *    PDF downloads the few small files with the others it needs
 *    (`loadPieces`).
 *  - **Synchronous registration** at PDF-generation time. Callers MUST
 *    `await prefetchPdfFont(locale, record)` before invoking the synchronous
 *    `downloadPdf` family. Safari's user-gesture rules forbid awaiting
 *    inside the click handler that triggers `doc.save()`, so the screens
 *    prefetch when they open.
 *  - **A failed download doesn't stop the PDF.** What the missing font would
 *    have drawn prints as boxes, and the next export tries again.
 *  - **Faux-bold via the same regular file** registered under both 'normal'
 *    and 'bold' styles. Pure Noto Sans Bold variants would double the
 *    bandwidth. Instead we lean on font-size hierarchy (22pt title vs 10pt
 *    body) to carry visual structure.
 *  - **Hindi and Punjabi need spelling as well as glyphs.** jsPDF draws a
 *    glyph per character, which misspells both, so a PDF with either also
 *    loads HarfBuzz (pdf-shaping.ts, harfbuzz.ts).
 */

type FontSource = {
  /** Its name in jsPDF (`setFont(family, ...)`), and its file's name in public/fonts. */
  family: string
  /** The characters to download it for, when the page's own font lacks them. */
  covers: RegExp
  /** Set when HarfBuzz has to spell its script (pdf-shaping.ts). */
  script?: Script
  /** Set when its file has our own strings' characters only, and the whole font is in pieces. */
  inPieces?: true
}

/** Latin, Greek and Cyrillic, with accents, punctuation, currency signs and fractions: WHOLE_SCRIPT in the font script. */
const LATIN: FontSource = {
  family: 'NotoSans',
  covers: /[\u00A1-\u052F\u1E00-\u1FFF\u2010-\u2027\u2030-\u205E\u2070-\u20CF\u2100-\u215F\u2180-\u218F\u2212\uFB00-\uFB06]/,
}
const DEVANAGARI: FontSource = { family: 'NotoSansDevanagari', covers: /[\u0900-\u097F]/, script: 'Deva' }
const GURMUKHI: FontSource = { family: 'NotoSansGurmukhi', covers: /[\u0A00-\u0A7F]/, script: 'Guru' }
const KOREAN: FontSource = { family: 'NotoSansKR', covers: /[\u3131-\u318E\uAC00-\uD7A3]/, inPieces: true }
/** Every Chinese character, Japanese too, and symbols the others lack: ①, ♥, ☎, Ⅷ. */
const CHINESE: FontSource = {
  family: 'NotoSansSC',
  covers: /[\u20D0-\u20FF\u2160-\u217F\u2190-\u2BFF\u2E80-\u312F\u3190-\u9FFF\uF900-\uFAFF\uFE10-\uFE6F\uFF01-\uFFEF\u{1F100}-\u{1F2FF}\u{20000}-\u{3FFFF}]/u,
  inPieces: true,
}

/** In the order they are tried, for a word the page's own font can't draw. */
const FONTS = [LATIN, DEVANAGARI, GURMUKHI, KOREAN, CHINESE]

/** The font each language's pages use. null is Helvetica. */
const PAGE_FONTS: Record<string, FontSource | null> = {
  en: null,
  it: null,
  id: null,
  'zh-CN': CHINESE,
  ko: KOREAN,
  vi: LATIN,
  el: LATIN,
  hi: DEVANAGARI,
  pa: GURMUKHI,
}

/** The downloaded fonts by family, and the downloaded pieces. */
const loaded = new Map<string, PdfFont>()
const pieces = new Map<string, PdfFont>()

/** What each piece of a font has, by family (`loadPieces`). */
const pieceLists = new Map<string, RegExp[]>()

/** Every download, done or under way. */
const downloads = new Map<string, Promise<void>>()

/** pdf-shaping.ts, once it and HarfBuzz are loaded. */
let shaping: typeof import('./pdf-shaping') | null = null

/**
 * Normalize a raw i18next language code to one of our canonical 9 codes.
 * `i18n.resolvedLanguage` normally returns canonical thanks to the
 * `supportedLngs` setting, but defensive in case a future caller passes a
 * region code like 'zh-Hans-CN' or 'pt-BR'.
 */
function normalize(lng: string | undefined): string {
  if (!lng) return 'en'
  // Exact match on canonical codes first.
  if (lng in PAGE_FONTS) return lng
  // Try a stripped base, e.g. 'zh' → 'zh-CN' (the only zh variant we
  // ship). Not generally correct (could resolve to zh-TW in another app)
  // but fine for ParkProof's locale set.
  const base = lng.split('-')[0].toLowerCase()
  if (base === 'zh') return 'zh-CN'
  if (base in PAGE_FONTS) return base
  return 'en'
}

/**
 * Convert ArrayBuffer to base64. Avoids `String.fromCharCode(...)` apply
 * blow-up on large fonts by chunking in 8KB blocks. CJK fonts can be
 * 2-5MB; the naive single-call approach blows the JS stack on Safari.
 */
function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + CHUNK) as unknown as number[],
    )
  }
  return btoa(binary)
}

/**
 * The glyph a TrueType font has for each character, from its cmap table. A
 * font with characters above U+FFFF has them all in a format 12 part. The
 * others only have a format 4 part.
 */
export function characterGlyphs(file: ArrayBuffer): Map<number, number> {
  const view = new DataView(file)
  const u16 = (at: number) => view.getUint16(at)
  const u32 = (at: number) => view.getUint32(at)
  const tables = Array.from({ length: u16(4) }, (_, i) => 12 + 16 * i)
  const cmap = u32(tables.find((at) => u32(at) === 0x636d6170 /* cmap */)! + 8)
  const parts = Array.from({ length: u16(cmap + 2) }, (_, i) => cmap + u32(cmap + 8 + 8 * i))
  const glyphs = new Map<number, number>()
  const wide = parts.find((at) => u16(at) === 12)
  if (wide) {
    // Three numbers per run of characters: first, last, and the first one's glyph.
    for (let run = wide + 16; run < wide + 16 + 12 * u32(wide + 12); run += 12) {
      const first = u32(run)
      for (let code = first; code <= u32(run + 4); code++) glyphs.set(code, u32(run + 8) + code - first)
    }
    return glyphs
  }
  const part = parts.find((at) => u16(at) === 4)!
  // Four lists, one number each per run of characters: last, first, what to add for the glyph, and where to look it up instead.
  const size = u16(part + 6)
  const [lasts, firsts, adds, lookups] = [14, 16 + size, 16 + 2 * size, 16 + 3 * size].map((at) => part + at)
  for (let run = 0; run < size; run += 2) {
    const first = u16(firsts + run)
    const lookup = u16(lookups + run)
    for (let code = first; code <= u16(lasts + run); code++) {
      const found = lookup ? u16(lookups + run + lookup + 2 * (code - first)) : code
      const glyph = found && (found + u16(adds + run)) & 0xffff
      if (glyph) glyphs.set(code, glyph)
    }
  }
  return glyphs
}

/**
 * Prefetch the fonts for a PDF in the given locale: the one its pages use,
 * and any other that `typed` needs. `typed` is what the PDF will print
 * besides our own words: the record, an edited letter. Every string in it
 * counts.
 *
 * The export screens call this when they open (alongside the dynamic import
 * of pdf.ts), so by the time the user taps "Export PDF" the fonts are warm
 * and `registerPdfFonts` can work synchronously. Safe to call again: a font
 * is only downloaded once.
 */
export async function prefetchPdfFont(locale: string | undefined, ...typed: unknown[]): Promise<void> {
  const own = PAGE_FONTS[normalize(locale)]
  if (own) await load(own)
  const draws = own ? loaded.get(own.family)?.codes : undefined
  // Every font has the ASCII characters.
  const characters = new Set(JSON.stringify(typed).normalize('NFC').match(/[^\0-\x7f]/gu))
  const missing = [...characters].filter((ch) => !isSymbolText(ch) && !(own ? draws?.has(ch.codePointAt(0)!) : isWinAnsiText(ch)))
  await Promise.all(
    FONTS.map((font) => {
      const wanted = missing.filter((ch) => font.covers.test(ch))
      return wanted.length > 0 && (font.inPieces ? loadPieces(font, wanted) : load(font))
    }),
  )
}

function load({ family, script }: FontSource): Promise<unknown> {
  return Promise.all([loadFont(family, `${family}.ttf`, loaded), script && loadShaping()])
}

/**
 * Load the pieces of a font that have these characters.
 *
 * public/fonts/<family>/pieces.txt says what each piece has. Line 12 is for
 * 12.ttf, written the way a regular expression takes it in [...], and a
 * character is in the first line that has it. scripts/_subset_pdf_fonts.py
 * cuts the files.
 */
async function loadPieces({ family }: FontSource, characters: string[]): Promise<void> {
  const list = `${family}/pieces.txt`
  await once(list, async () => {
    const lines = (await (await fetchFile(list)).text()).trim().split('\n')
    pieceLists.set(family, lines.map((line) => new RegExp(`[${line}]`, 'gu')))
  })
  let left = characters.join('')
  const needed = (pieceLists.get(family) ?? []).flatMap((has, i) => {
    const before = left
    left = before.replace(has, '')
    return left === before ? [] : [i + 1]
  })
  await Promise.all(needed.map((n) => loadFont(`${family}-${n}`, `${family}/${n}.ttf`, pieces)))
}

/**
 * Load HarfBuzz for Hindi or Punjabi. When it can't be loaded the PDF still
 * comes out, misspelt as jsPDF draws it, and the next export tries again.
 */
async function loadShaping(): Promise<void> {
  if (shaping) return
  try {
    const module = await import('./pdf-shaping')
    await module.loadHarfBuzz()
    shaping = module
  } catch (err) {
    console.warn('[pdf-fonts] could not load the Hindi and Punjabi text shaper:', err)
  }
}

function loadFont(family: string, path: string, into: Map<string, PdfFont>): Promise<void> {
  return once(path, async () => {
    const file = await (await fetchFile(path)).arrayBuffer()
    into.set(family, { family, base64: arrayBufferToBase64(file), codes: characterGlyphs(file) })
  })
}

/** Do a download once. One that fails is tried again the next time. */
function once(path: string, download: () => Promise<void>): Promise<void> {
  const started = downloads.get(path)
  if (started) return started
  const running = download().catch((err) => {
    console.warn(`[pdf-fonts] could not load ${path}:`, err)
    downloads.delete(path)
  })
  downloads.set(path, running)
  return running
}

/**
 * A file from public/fonts. It keeps its address when a deploy changes it,
 * so the browser asks the server whether the copy it has is still good.
 * Without a connection, any copy will do.
 */
async function fetchFile(path: string): Promise<Response> {
  const url = `${import.meta.env.BASE_URL}fonts/${path}`
  const res = await fetch(url, { cache: 'no-cache' }).catch(() => fetch(url, { cache: 'force-cache' }))
  // For a file that isn't there, the live site sends the app's own page, with a 200.
  if (!res.ok || res.headers.get('Content-Type')?.startsWith('text/html')) throw new Error(`HTTP ${res.status}, not a font file`)
  return res
}

/**
 * Register the locale's font with the given jsPDF document, have it draw
 * other scripts in the other fonts that are loaded, and return the font
 * family name the caller should pass to `setFont()`.
 *
 * Returns 'helvetica' (jsPDF's built-in default) when:
 *  - The locale doesn't need a custom font (en / it / id)
 *  - The font isn't there: prefetchPdfFont was never called (programmer
 *    error), or its download failed
 *
 * Safe to call without awaiting. Always synchronous. Call it once per
 * document, before drawing.
 */
export function registerPdfFonts(doc: jsPDF, locale: string | undefined): string {
  const source = PAGE_FONTS[normalize(locale)]
  const own = source && loaded.get(source.family)
  if (source && !own) console.warn(`[pdf-fonts] ${source.family} is not loaded. Call prefetchPdfFont() before downloadPdf()`)
  if (own) {
    const filename = `${own.family}.ttf`
    doc.addFileToVFS(filename, own.base64)
    // Register the same regular weight under every style, so callers can use
    // setFont(family, 'bold') without errors. A real bold would mean a second
    // download. Visual hierarchy comes from font-size deltas.
    doc.addFont(filename, own.family, 'normal')
    doc.addFont(filename, own.family, 'bold')
    doc.addFont(filename, own.family, 'italic')
  }
  const fonts = FONTS.flatMap(({ family, script, inPieces }) => {
    const font = loaded.get(family)
    // One with our own strings' characters only is for its own language's pages.
    // It can be left from a PDF made before this one.
    if (!font || (inPieces && font !== own)) return []
    return [script && shaping ? { ...font, spell: shaping.speller(font, script) } : font]
  })
  installPdfText(doc, [...fonts, ...pieces.values()])
  return own ? own.family : 'helvetica'
}
