// Test-only: the colours ParkProof's CSS paints, for contrast tests. A name
// is a token from index.css's @theme (brand-800, ink-400, mint...), else a
// colour from Tailwind's own theme (amber-50, red-700...). Tailwind writes
// those in OKLCH: they come out as Chromium paints them on an sRGB screen,
// each channel clipped to the gamut (sampled on 27 Dec 2026: red-700 paints
// 193, 0, 7 and amber-700 187, 77, 0, as here). Also white and black.

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../../', import.meta.url)

/** src/index.css as written. */
export const INDEX_CSS = fs.readFileSync(new URL('index.css', SRC), 'utf8')
const TAILWIND_THEME = fs.readFileSync(new URL('../node_modules/tailwindcss/theme.css', SRC), 'utf8')

export type Rgb = [number, number, number]

export const hexRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb

/** An OKLCH colour in sRGB, each channel clipped. */
function oklchRgb(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ]
  return linear.map((v) => {
    const encoded = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
    return Math.round(Math.min(1, Math.max(0, encoded)) * 255)
  }) as Rgb
}

/** The colour a token paints: bg-amber-50 paints colour('amber-50'). */
export function colour(name: string): Rgb {
  if (name === 'white') return [255, 255, 255]
  if (name === 'black') return [0, 0, 0]
  const own = INDEX_CSS.match(new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})\\s*;`))
  if (own) return hexRgb(own[1])
  const theirs = TAILWIND_THEME.match(new RegExp(`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`))
  if (theirs) return oklchRgb(Number(theirs[1]) / 100, Number(theirs[2]), Number(theirs[3]))
  throw new Error(`no colour "${name}" in index.css or in Tailwind's theme`)
}

/** `fg` at `alpha` over the opaque `bg`, as the browser composites it. */
export const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb =>
  fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha))) as Rgb

/** WCAG 2 contrast ratio. */
export function contrast(a: Rgb, b: Rgb): number {
  const lum = ([r, g, bl]: Rgb) => {
    const ch = (v: number) => {
      const x = v / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl)
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** The vault: the body's background, brand-800. */
export const VAULT = colour('brand-800')

/** The vault under one line of the body's guilloché stripe (a 1 px mint line at 5%, every 8 px). */
export const STRIPE: Rgb = (() => {
  const body = INDEX_CSS.match(/\nbody\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
  const line = body.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*(0?\.\d+)\)\s*0 1px/)
  if (!line) throw new Error("the body's guilloché stripe moved: update css-colors.ts")
  return over([Number(line[1]), Number(line[2]), Number(line[3])], Number(line[4]), VAULT)
})()
