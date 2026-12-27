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

describe('the footer', () => {
  it('links to the signature check, right after Accuracy', () => {
    const links = [...doc.querySelectorAll('footer .footer-meta a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')])
    const accuracy = links.findIndex(([, href]) => href === '/accuracy/')
    expect(accuracy).toBeGreaterThan(-1)
    expect(links[accuracy + 1]).toEqual(['Check a signature', '/verify/'])
  })
})
