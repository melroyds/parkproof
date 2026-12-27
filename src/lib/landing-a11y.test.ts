// @vitest-environment happy-dom
//
// The landing page's colours and layout (migrations/two-app-architecture/
// landing-from-claude-design/, served at /). Its stylesheet is its own, and
// it reuses the app's token names with light and dark swapped (--ink-900 is
// near-white there, --paper-100 is the vault), so a colour copied from the
// app can vanish. These checks read landing-styles.css and the page itself,
// and measure each piece of text on the surface it sits on, translucent
// layers included.
import { describe, expect, it } from 'vitest'
import {
  coloursIn,
  contrast,
  cssRules,
  declared,
  inertDocument,
  paint,
  parseColour,
  resolveVars,
  rootVars,
  type Rgb,
  type Rgba,
} from './test-support/static-page'

const LANDING = 'migrations/two-app-architecture/landing-from-claude-design'

type Fs = { readFileSync: (p: string, enc: 'utf8') => string }
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs
const cwd = () => (globalThis as unknown as { process: { cwd: () => string } }).process.cwd()
const read = (rel: string) => fs.readFileSync(`${cwd()}/${LANDING}/${rel}`, 'utf8').replace(/\r\n/g, '\n')

const html = read('index.html')
const doc = inertDocument(html)
const rules = cssRules(read('landing-styles.css'))
const vars = rootVars(rules)

/** A colour a selector declares (`color` unless named), var(--x) resolved. */
function colourOf(selector: string, property = 'color'): Rgba {
  const value = declared(rules, selector, property)
  if (value === undefined) throw new Error(`${selector} declares no ${property}`)
  return parseColour(resolveVars(value, vars))
}

/** The colour a selector paints behind its content: its background's first colour. */
function backgroundOf(selector: string): Rgba {
  const value = declared(rules, selector, 'background-color') ?? declared(rules, selector, 'background')
  if (value === undefined) throw new Error(`${selector} declares no background`)
  const [first] = coloursIn(resolveVars(value, vars))
  if (!first) throw new Error(`${selector}'s background has no colour: ${value}`)
  return first
}

/** An opaque background, as the tests need something to paint on. */
function opaque(colour: Rgba): Rgb {
  expect(colour.alpha).toBe(1)
  return colour.rgb
}

/** Text in `text` on `bg`, a translucent text colour blended the way the browser does. */
const ratio = (text: Rgba, bg: Rgb) => contrast(paint(text, bg), bg)

/** Whether a colour reads as red: a saturated hue within 20 degrees of red. */
function isRed({ rgb: [r, g, b], alpha }: Rgba): boolean {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (alpha === 0 || max === min) return false
  const saturation = (max - min) / max
  const hue = max === r ? (60 * ((g - b) / (max - min)) + 360) % 360 : max === g ? 60 * ((b - r) / (max - min)) + 120 : 60 * ((r - g) / (max - min)) + 240
  return saturation > 0.4 && (hue < 20 || hue > 340)
}

/** Every colour the rules for exactly this selector paint, var(--x) resolved. */
function coloursOf(selector: string): Rgba[] {
  return ['color', 'background', 'background-color', 'border', 'border-color'].flatMap((property) => {
    const value = declared(rules, selector, property)
    return value === undefined ? [] : coloursIn(resolveVars(value, vars))
  })
}

describe('the link to the signature check, in the evidence section', () => {
  const link = doc.getElementById('landing-verify-link')
  const section = opaque(backgroundOf('.evidence'))
  // The section's two radial glows, both at full strength over each other:
  // lighter than anywhere the link can actually sit. The first background
  // listed is the top layer, so they're painted last one first.
  const glows = coloursIn(resolveVars(declared(rules, '.evidence::before', 'background') ?? '', vars)).filter((c) => c.alpha > 0)
  const brightest = glows.reduceRight((bg, glow) => paint(glow, bg), section)

  it('is in the evidence section and takes its colour from its class, not an inline style', () => {
    expect(link).not.toBeNull()
    expect(link!.closest('section')?.id).toBe('evidence')
    expect(link!.getAttribute('href')).toBe('/verify/')
    expect(link!.getAttribute('style')).toBeNull()
    expect(link!.classList.contains('evidence-link')).toBe(true)
  })

  it('clears 4.5:1 on the section, and where its glows are brightest', () => {
    expect(glows).toHaveLength(2)
    const text = colourOf('.evidence-link')
    expect(ratio(text, section)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(text, brightest)).toBeGreaterThanOrEqual(4.5)
    // The figures in the stylesheet's comment.
    expect(ratio(text, section).toFixed(2)).toBe('9.88')
    expect(ratio(text, brightest).toFixed(2)).toBe('6.51')
  })

  it('the inline colour it had really was close to invisible there (the bug this fixes)', () => {
    expect(ratio(parseColour(vars['--brand-700']), section)).toBeLessThan(1.3)
  })

  it('is underlined, at body size', () => {
    expect(declared(rules, '.evidence-link', 'text-decoration')).toMatch(/\bunderline\b/)
    expect(declared(rules, '.evidence-link', 'font-size')).toBe('1rem')
  })
})

describe('the problem section', () => {
  const section = opaque(backgroundOf('.problem'))

  it('"absurd." is mint and bold, not red', () => {
    const span = [...doc.querySelectorAll('.problem h2 span')].find((s) => s.textContent?.trim() === 'absurd.')
    expect(span).toBeDefined()
    const style = span!.getAttribute('style') ?? ''
    const colour = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/)?.[1]
    expect(colour).toBeDefined()
    expect(colour!.trim()).toBe('var(--mint)')
    expect(ratio(parseColour(resolveVars(colour!, vars)), section)).toBeGreaterThanOrEqual(4.5)
    expect(style).toMatch(/font-weight\s*:\s*700/)
  })

  it('its eyebrow is the colour of every other section eyebrow, not red', () => {
    const others = ['.reasoning-eyebrow', '.evidence-eyebrow', '.privacy-eyebrow'].map((s) => declared(rules, s, 'color'))
    expect(new Set(others).size).toBe(1)
    expect(declared(rules, '.problem-eyebrow', 'color')).toBe(others[0])
    expect(isRed(colourOf('.problem-eyebrow'))).toBe(false)
    expect(ratio(colourOf('.problem-eyebrow'), section)).toBeGreaterThanOrEqual(4.5)
  })

  it('its question marks are vault on mint, at 4.5:1 or more', () => {
    const badge = '.problem .question-list li::before'
    expect(coloursOf(badge).some(isRed)).toBe(false)
    expect(ratio(colourOf(badge), opaque(backgroundOf(badge))).toFixed(2)).toBe('8.05')
  })
})

describe('the comparison with OCR-only tools', () => {
  const section = opaque(backgroundOf('.reasoning'))
  // Each side is a glass card over the section.
  const card = paint(backgroundOf('.compare-side'), section)

  it('fades neither side, nor anything in it', () => {
    const faded = rules
      .filter((r) => r.selectors.some((s) => /compare-side|verdict-mini|vm-/.test(s)))
      .filter((r) => 'opacity' in r.decls && parseFloat(r.decls.opacity) < 1)
      .map((r) => r.selectors.join(', '))
    expect(faded).toEqual([])
  })

  it("the other tools' tag is a neutral glass one, at 4.5:1 or more", () => {
    const tag = '.compare-side.them .compare-tag'
    expect(declared(rules, tag, 'background')).toBe('var(--glass-bg)')
    expect(coloursOf(tag).some(isRed)).toBe(false)
    expect(ratio(colourOf(tag), paint(backgroundOf(tag), card))).toBeGreaterThanOrEqual(4.5)
  })

  it("the other tools' answer is white on a red deep enough for it, its second line too", () => {
    const answer = '.compare-side.them .verdict-mini'
    expect(ratio(colourOf(answer), opaque(backgroundOf(answer))).toFixed(2)).toBe('6.47')
    // The second line inherits the white, at full strength.
    expect(declared(rules, '.compare-side .verdict-mini .vm-sub', 'color')).toBeUndefined()
    expect(declared(rules, '.compare-side .verdict-mini .vm-sub', 'opacity')).toBeUndefined()
  })
})

describe('the closing call to action', () => {
  it('its last line is at 4.5:1 or more on the panel, as strong as the lede above it', () => {
    // The panel's glow is an ellipse centred high on the right, which ends
    // above this bottom line.
    const panel = opaque(backgroundOf('.cta-final-inner'))
    const meta = colourOf('.cta-final .meta')
    expect(meta.alpha).toBeGreaterThanOrEqual(0.85)
    expect(meta.alpha).toBe(colourOf('.cta-final .lede').alpha)
    expect(ratio(meta, panel).toFixed(2)).toBe('5.84')
  })
})

describe('the header on a narrow phone', () => {
  // At 320px (or 400% zoom) the wordmark and the call to action didn't fit
  // side by side, and the page scrolled sideways. The accuracy page shares
  // the stylesheet and the header.
  it('the brand link can shrink below its content', () => {
    expect(declared(rules, '.nav-brand', 'min-width')).toBe('0')
    const flex = declared(rules, '.nav-brand', 'flex')
    expect(flex).toBeDefined()
    // The second value is the shrink factor. (Tailwind scans test files too,
    // so this comment avoids naming the property: it would add a utility to
    // the app's stylesheet.)
    expect(flex!.split(/\s+/)[1]).toBe('1')
  })

  it('below 360px the wordmark goes, and only the wordmark', () => {
    const narrow = rules.filter((r) => r.media === '(max-width: 359px)')
    expect(narrow.map((r) => [r.selectors, r.decls])).toEqual([[['.nav-brand-text'], { display: 'none' }]])
  })

  for (const page of ['index.html', 'accuracy/index.html']) {
    it(`${page}: with the wordmark gone, the brand link keeps its name and its mark`, () => {
      const page_ = inertDocument(read(page))
      const brand = page_.querySelector('header.nav a.nav-brand')
      expect(brand).not.toBeNull()
      expect(brand!.getAttribute('aria-label')).toBe('ParkProof home')
      expect(brand!.querySelector('img')?.getAttribute('alt')).toBe('')
      expect(brand!.querySelector('.nav-brand-text')?.textContent).toBe('ParkProof')
    })
  }
})

describe('the footer', () => {
  it('links to the signature check, right after Accuracy', () => {
    const links = [...doc.querySelectorAll('footer .footer-meta a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')])
    const accuracy = links.findIndex(([, href]) => href === '/accuracy/')
    expect(accuracy).toBeGreaterThan(-1)
    expect(links[accuracy + 1]).toEqual(['Check a signature', '/verify/'])
  })
})
