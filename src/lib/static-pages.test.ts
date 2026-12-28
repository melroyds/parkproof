// @vitest-environment happy-dom
//
// The pages outside the app: the landing (/), /accuracy and the 9 /verify
// pages, as deploy.sh layers them into the site. Two things every one of
// them must do, from the design audit of 27 Dec 2026:
//
//   - PERF-01: wait for nothing from another site. A stylesheet link holds
//     up the whole page until it arrives, so on a network that blocks
//     Google's font host, the landing and /verify painted nothing for 12
//     seconds. The fonts load as print media that their onload puts on
//     screen, as the app's own index.html does (src/lib/app-shell.test.ts),
//     with a noscript copy for a browser that runs no scripts.
//   - A11Y-16: one main landmark, holding the page's content, with the header,
//     its navigation and the footer outside it.
//
// /verify also starts its fonts in metric-matched local fallbacks, so the
// swap barely moves the page (PERF-01's layout shift of 0.104).
import { describe, expect, it } from 'vitest'
import { inertDocument } from './test-support/static-page'

type Fs = { readFileSync: (p: string, enc: 'utf8') => string }
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs
const cwd = () => (globalThis as unknown as { process: { cwd: () => string } }).process.cwd()

const LANDING = 'migrations/two-app-architecture/landing-from-claude-design'
const VERIFY_LOCALES = ['zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa']
const PAGES = ['index.html', 'accuracy/index.html', 'verify/index.html', ...VERIFY_LOCALES.map((l) => `verify/${l}/index.html`)]

const read = (page: string) => fs.readFileSync(`${cwd()}/${LANDING}/${page}`, 'utf8').replace(/\r\n/g, '\n')

/** A page's markup without its comments. */
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '')

/** The <noscript> blocks of a page: what a browser with scripts off uses instead. */
const noscriptBlocks = (html: string) => [...withoutComments(html).matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)].map((m) => m[1])

/**
 * The stylesheets and scripts from another site that a page waits for, as
 * app-shell.test.ts reads the app's index.html. A noscript block applies only
 * with scripts off, when nothing could put a print stylesheet on screen, so
 * it doesn't count.
 */
function waitsFor(html: string): string[] {
  const markup = withoutComments(html).replace(/<noscript>[\s\S]*?<\/noscript>/g, '')
  const tags = markup.match(/<(?:link|script)\b[^>]*>/g) ?? []
  return tags.filter((tag) => {
    if (!/\s(?:href|src)="(?:https?:)?\/\//.test(tag)) return false
    if (tag.startsWith('<script')) return !/\sasync\b/.test(tag)
    if (!/\srel="stylesheet"/.test(tag)) return false
    return !(/\smedia="print"/.test(tag) && /\sonload="this\.media='all'"/.test(tag))
  })
}

/** The href of every stylesheet link from another site, in the page and in its noscript blocks. */
function outsideStylesheets(markup: string): string[] {
  return (markup.match(/<link\b[^>]*>/g) ?? [])
    .filter((tag) => /\srel="stylesheet"/.test(tag) && /\shref="https?:\/\//.test(tag))
    .map((tag) => tag.match(/\shref="([^"]*)"/)![1])
}

describe('the static pages wait for nothing from another site (PERF-01)', () => {
  it('found the landing, /accuracy and the 9 /verify pages', () => {
    expect(PAGES).toHaveLength(11)
    for (const page of PAGES) expect(read(page)).toContain('<html')
  })

  it.each(PAGES)('%s: no stylesheet or script from another site holds it up', (page) => {
    expect(waitsFor(read(page))).toEqual([])
  })

  it.each(PAGES)('%s: its fonts load for print, go on screen when they arrive, and load the old way with scripts off', (page) => {
    const html = read(page)
    const swapped = outsideStylesheets(withoutComments(html).replace(/<noscript>[\s\S]*?<\/noscript>/g, ''))
    expect(swapped).toHaveLength(1)
    expect(swapped[0]).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?/)
    expect(noscriptBlocks(html).flatMap(outsideStylesheets)).toEqual(swapped)
  })

  it('the check above finds a page that would wait (the bug this fixes)', () => {
    const before = '<link href="https://fonts.googleapis.com/css2?family=Inter&display=swap" rel="stylesheet">'
    expect(waitsFor(before)).toEqual([before])
    expect(waitsFor(`<noscript>${before}</noscript>`)).toEqual([])
    expect(waitsFor(`<!-- ${before} -->`)).toEqual([])
    const forPrint = '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet" media="print">'
    expect(waitsFor(forPrint)).toEqual([forPrint])
  })
})

describe('the static pages have one main landmark (A11Y-16)', () => {
  it.each(PAGES)('%s: one main, holding the title, with the header, navigation and footer outside it', (page) => {
    const doc = inertDocument(read(page))
    const mains = doc.querySelectorAll('main, [role="main"]')
    expect(mains).toHaveLength(1)
    const main = mains[0]
    expect(main.querySelector('h1')).not.toBeNull()
    expect(doc.querySelectorAll('h1')).toHaveLength(1)
    const footer = doc.querySelector('footer')
    expect(footer).not.toBeNull()
    expect(main.contains(footer)).toBe(false)
    // The site's header (the landing and /accuracy) or its top navigation (/verify).
    const header = doc.querySelector('header.nav, nav.top')
    expect(header).not.toBeNull()
    expect(main.contains(header)).toBe(false)
    // The /verify language list and chip are navigation too.
    for (const extra of doc.querySelectorAll('nav.locale-switcher, #pp-verify-chip')) expect(main.contains(extra)).toBe(false)
  })

  it("the landing's sections stay siblings inside it, so the spacing between them still applies", () => {
    const doc = inertDocument(read('index.html'))
    const main = doc.querySelector('main')!
    const sections = [...doc.querySelectorAll('section')].filter((s) => s.parentElement === main)
    expect(sections.length).toBe(doc.querySelectorAll('body > main > section').length)
    expect(sections.map((s) => s.id)).toEqual(['top', 'problem', 'how', 'reasoning', 'reminders', 'evidence', 'privacy', 'cta'])
    expect(doc.querySelectorAll('body > section')).toHaveLength(0)
  })
})

// The pages paint before Google's font stylesheet arrives, so the fonts land
// on a page already showing. Starting in plain fallbacks, the landing moved
// twice (0.043 on a phone when the stylesheet arrived and Chrome switched to
// its loading fallback, and again at the swap), and /verify moved 0.233 at
// the swap. Local fonts sized and spaced like each web font take both moves
// out (0 in Chromium at 390 x 844 and 1280 x 800 with the fonts 3 s late).
describe('the static pages start in local stand-ins sized like their web fonts (PERF-01)', () => {
  /** Each font variable's first two fonts, and every @font-face of the fallback, in a stylesheet. */
  function fallbacksIn(cssText: string, variables: Array<[string, string, string]>) {
    const css = cssText.replace(/\/\*[\s\S]*?\*\//g, '')
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1])
    for (const [variable, font, fallback] of variables) {
      const stack = css.match(new RegExp(`${variable}:\\s*([^;]+);`))![1]
      expect(stack.split(',').map((f) => f.trim().replace(/'/g, '')).slice(0, 2)).toEqual([font, fallback])
      const own = faces.filter((f) => f.includes(`font-family: '${fallback}'`))
      expect(own.length, fallback).toBeGreaterThan(0)
      for (const face of own) {
        expect(face).toMatch(/src:\s*local\('[^']+'\)/)
        for (const descriptor of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) {
          expect(face, `${fallback} ${descriptor}`).toMatch(new RegExp(`${descriptor}:\\s*\\d+(\\.\\d+)?%;`))
        }
      }
    }
  }

  it.each(['verify/index.html', ...VERIFY_LOCALES.map((l) => `verify/${l}/index.html`)])(
    '%s: each web font is followed by its fallback face, which is a sized local font',
    (page) => {
      fallbacksIn(withoutComments(read(page)).match(/<style>([\s\S]*?)<\/style>/)![1], [
        ['--font-display', 'Fraunces', 'Fraunces Fallback'],
        ['--font-sans', 'Inter', 'Inter Fallback'],
        ['--font-mono', 'JetBrains Mono', 'JetBrains Mono Fallback'],
      ])
    },
  )

  it("the landing's stylesheet, which /accuracy shares, does the same for its three fonts", () => {
    for (const page of ['index.html', 'accuracy/index.html']) expect(read(page)).toContain('landing-styles.css')
    fallbacksIn(read('landing-styles.css'), [
      ['--font-display', 'Space Grotesk', 'Space Grotesk Fallback'],
      ['--font-body', 'Inter', 'Inter Fallback'],
      ['--font-mono', 'JetBrains Mono', 'JetBrains Mono Fallback'],
    ])
  })
})
