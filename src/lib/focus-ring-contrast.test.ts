// @vitest-environment node
//
// The focus ring's colours (audit A11Y-02, Dec 2026). A keyboard user has to
// see the ring on whatever the control sits on: 3:1 against it (WCAG
// 1.4.11). Pine was 1.57:1 on the vault. index.css now paints it mint on the
// vault and the dark surfaces on it, and brand-800 inside the light surfaces
// listed in its focus rules. This reads the colours and the list from
// index.css (Tailwind's own amber and red from its theme), checks both rings
// on every surface they can sit on, checks that the list holds every light
// surface the app paints, and that the figures in index.css's comment are
// still true. The rules' shape and order: focus-ring-static.test.ts.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS, STRIPE, VAULT, colour, contrast, hexRgb, over, type Rgb } from './test-support/css-colors'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const read = (rel: string) => fs.readFileSync(new URL(rel, SRC), 'utf8')

/** Every non-test .ts and .tsx file under src/, as [path relative to src, source]. */
function appSources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (e.name !== 'test-support') walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      } else if (/\.tsx?$/.test(e.name) && !e.name.includes('.test.') && !e.name.endsWith('.d.ts')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
      }
    }
  }
  walk(SRC, '')
  return out
}

const css = INDEX_CSS.replace(/\/\*[\s\S]*?\*\//g, '')
const ringRule = css.match(/\n:is\([^)]*\):focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-([a-z]+(?:-\d{2,3})?)\)/)
const lightRule = css.match(/:where\(([^)]*)\)\s*:is\([^)]*\):focus-visible\s*\{[^}]*outline-color:\s*var\(--color-([a-z]+(?:-\d{2,3})?)\)/)
if (!ringRule || !lightRule) throw new Error("index.css's focus ring rules moved: update this test")
/** The light surfaces of the focus rules, as colour names (.bg-paper-50 gives paper-50). */
const LIGHT = lightRule[1].split(',').map((s) => s.trim().replace(/^\.bg-/, ''))

/** The ring's colour on the vault, from the rule itself (mint). */
const MINT = colour(ringRule[1])
/** The ring's colour inside a light surface, from its rule (brand-800). */
const BRAND_800 = colour(lightRule[2])

/** The figure index.css's focus comment gives before `text`, e.g. ratioBefore('on brand-800'). */
function ratioBefore(text: string): string {
  const comment = INDEX_CSS.match(/─── Focus ring ─+[\s\S]*?\*\//)?.[0].replace(/\s+/g, ' ') ?? ''
  const m = comment.match(new RegExp(`([\\d.]+):1 ${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  if (!m) throw new Error(`index.css's focus comment gives no ratio before "${text}"`)
  return m[1]
}

/** Every inline translucent white (glass) a component paints, by its alpha. */
function glassAlphas(): number[] {
  const alphas = new Set<number>()
  for (const [, src] of appSources()) {
    for (const m of src.matchAll(/background:\s*'rgba\(\s*255,\s*255,\s*255,\s*(0?\.\d+)\s*\)'/g)) alphas.add(Number(m[1]))
  }
  return [...alphas]
}

/** The surfaces the live and workday cards take as time runs out (bg classes on their `surface` lines). */
function cardSurfaces(): string[] {
  const names = new Set<string>()
  for (const file of ['components/ActiveSessionCard.tsx', 'components/WorkdayCard.tsx']) {
    for (const line of read(file).split('\n')) {
      if (!/\bsurface\b/.test(line)) continue
      for (const m of line.matchAll(/'bg-([a-z]+-\d{2,3})'/g)) names.add(m[1])
    }
  }
  return [...names]
}

describe('mint on the vault', () => {
  it('clears 3:1 on the vault, its stripe and every glass, over both', () => {
    expect(contrast(MINT, VAULT)).toBeGreaterThanOrEqual(3)
    expect(contrast(MINT, STRIPE)).toBeGreaterThanOrEqual(3)
    const alphas = glassAlphas()
    expect(alphas.length, 'the scan found the glass rows').toBeGreaterThan(0)
    for (const alpha of alphas) {
      for (const base of [VAULT, STRIPE]) {
        expect(contrast(MINT, over([255, 255, 255], alpha, base)), `glass at ${alpha}`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('clears 3:1 on every surface the live and workday cards take', () => {
    const surfaces = cardSurfaces()
    // Warning, urgent and expired.
    expect(surfaces).toEqual(expect.arrayContaining(['amber-700', 'red-700', 'ink-900']))
    for (const name of surfaces) expect(contrast(MINT, colour(name)), name).toBeGreaterThanOrEqual(3)
  })

  it("is what index.css's comment says, and the pine it replaced really was invisible", () => {
    const glass = over([255, 255, 255], 0.055, VAULT)
    const glassOnStripe = over([255, 255, 255], 0.055, STRIPE)
    expect(contrast(MINT, VAULT).toFixed(2)).toBe(ratioBefore('on brand-800'))
    expect(contrast(MINT, STRIPE).toFixed(2)).toBe(ratioBefore('on its guilloché stripe'))
    expect(contrast(MINT, glass).toFixed(2)).toBe(ratioBefore('on a glass row'))
    expect(contrast(MINT, glassOnStripe).toFixed(2)).toBe(ratioBefore('where a stripe shows through the glass'))
    expect(contrast(MINT, colour('amber-700')).toFixed(2)).toBe(ratioBefore("on the live card's amber-700"))
    expect(contrast(MINT, colour('red-700')).toFixed(2)).toBe(ratioBefore('on its red-700'))
    expect(contrast(colour('brand-500'), VAULT)).toBeLessThan(1.6)
  })
})

describe('brand-800 inside a light surface', () => {
  it('clears 3:1 inside every surface in the list, where mint could not', () => {
    expect(LIGHT.length).toBeGreaterThanOrEqual(8)
    for (const name of LIGHT) {
      expect(contrast(BRAND_800, colour(name)), name).toBeGreaterThanOrEqual(3)
      // Each belongs in the list: a mint ring would vanish there.
      expect(contrast(MINT, colour(name)), name).toBeLessThan(3)
    }
  })

  it("is at least what index.css's comment says", () => {
    const lowest = Math.min(...LIGHT.map((name) => contrast(BRAND_800, colour(name))))
    expect(lowest.toFixed(2)).toBe(ratioBefore('or more'))
  })
})

/**
 * Light fills that hold no control, so no ring is drawn on them. A new
 * container, card or sheet in one of these colours goes in index.css's light
 * lists instead.
 */
const HOLDS_NO_CONTROL: Record<string, string> = {
  'accent-100': 'the round icons on the error, appeal and notice screens',
  'brand-100': "the round tick in the feedback form's thank-you",
  'amber-400': "the result screen's confidence dot",
  'accent-400': "the result screen's confidence dot",
  'amber-500': "the result screen's round warning icons, and the active records list's warning stripe",
}

describe('the light list', () => {
  /** Every plain bg-<colour> class in the app's sources, with where it is. */
  function bgClasses(): Map<string, string[]> {
    const found = new Map<string, string[]>()
    for (const [file, src] of appSources()) {
      for (const m of src.matchAll(/(?<![\w:/-])bg-([a-z]+(?:-\d{2,3})?)(?![\w/-])/g)) {
        found.set(m[1], [...(found.get(m[1]) ?? []), file])
      }
    }
    return found
  }

  it('has every light fill the app paints, but the few that hold no control', () => {
    const missing: string[] = []
    let light = 0
    for (const [name, files] of bgClasses()) {
      let fill: Rgb
      try {
        fill = colour(name)
      } catch {
        continue // bg-transparent, bg-gradient...: no colour of its own
      }
      if (contrast(MINT, fill) >= 3) continue
      light++
      if (!LIGHT.includes(name) && !(name in HOLDS_NO_CONTROL)) missing.push(`bg-${name} (${[...new Set(files)].join(', ')})`)
    }
    expect(light, 'the scan found the light fills').toBeGreaterThanOrEqual(LIGHT.length)
    expect(missing).toEqual([])
  })

  it("names only fills the app still paints, and each that holds no control isn't in the list", () => {
    const used = bgClasses()
    for (const name of Object.keys(HOLDS_NO_CONTROL)) {
      expect(used.has(name), `bg-${name} is no longer used: take it off HOLDS_NO_CONTROL`).toBe(true)
      expect(LIGHT).not.toContain(name)
    }
    for (const name of LIGHT) expect(used.has(name), `bg-${name} is in the light list but no longer used`).toBe(true)
  })

  it('leaves no light fill to an inline style, where neither list can see it', () => {
    const light: string[] = []
    for (const [file, src] of appSources()) {
      for (const m of src.matchAll(/background(?:Color)?:\s*'(#[0-9A-Fa-f]{6})'/g)) {
        if (contrast(MINT, hexRgb(m[1])) < 3) light.push(`${file}: ${m[1]}`)
      }
    }
    expect(light).toEqual([])
  })
})
