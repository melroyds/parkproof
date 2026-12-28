// @vitest-environment node
//
// The keyboard focus ring (audit A11Y-01 and A11Y-02, Dec 2026). It was a
// 2 px pine (brand-500) outline on every control: 1.57:1 on the vault, and
// drawn outside the box, so a chamfered button (.gf-card) clipped its own
// ring away. Home's rows, every History row, the record's add rows, the
// logger's sections and the Clarify choices showed no focus at all.
//
// index.css now draws it in mint on the vault, brand-800 inside a light
// surface, and inside the box on a chamfered one. Those rules are unlayered
// (they beat Tailwind's utilities) and most share one specificity, so their
// order decides which wins. This reads them from index.css and checks their
// shape and order, that every clipped shape draws its ring inside, and that
// every focusable chamfered element in the app gets a ring that shows on it.
// The colours are checked in focus-ring-contrast.test.ts.
import { describe, expect, it } from 'vitest'
import { INDEX_CSS, VAULT, STRIPE, colour, contrast, over, type Rgb } from './test-support/css-colors'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)

interface Rule {
  selector: string
  decls: Map<string, string>
  /** Its place among the stylesheet's top-level rules. */
  order: number
}

/** The top-level style rules of a stylesheet (at-rules and what they hold left out), comments removed. */
function topLevelRules(css: string): Rule[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  let depth = 0
  let start = 0
  let prelude = ''
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === '{') {
      if (depth === 0) {
        prelude = code.slice(start, i).trim()
        start = i + 1
      }
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) {
        if (!prelude.startsWith('@')) {
          const decls = new Map<string, string>()
          for (const part of code.slice(start, i).split(';')) {
            const colon = part.indexOf(':')
            if (colon < 0) continue
            decls.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, ' '))
          }
          rules.push({ selector: prelude.replace(/\s+/g, ' '), decls, order: rules.length })
        }
        start = i + 1
      }
    } else if (c === ';' && depth === 0) {
      // A statement at the top (@import "tailwindcss";).
      start = i + 1
    }
  }
  return rules
}

const RULES = topLevelRules(INDEX_CSS)
const FOCUS_RULES = RULES.filter((r) => r.selector.includes(':focus-visible'))

/** The comma-separated list inside the first `name(...)` in a selector. */
function listIn(selector: string, name: ':is' | ':where', from = 0): string[] {
  const at = selector.indexOf(`${name}(`, from)
  if (at < 0) return []
  const end = selector.indexOf(')', at)
  return selector
    .slice(at + name.length + 1, end)
    .split(',')
    .map((s) => s.trim())
}

/** The rule with exactly this selector (whitespace collapsed). */
function rule(selector: string): Rule {
  const found = FOCUS_RULES.find((r) => r.selector === selector)
  if (!found) throw new Error(`no rule "${selector}" in index.css; focus rules there: ${FOCUS_RULES.map((r) => r.selector).join(' | ')}`)
  return found
}

const CONTROLS = ['a', 'button', 'input', 'textarea', 'select', 'summary', '[tabindex]', '[role="button"]']
const CONTROLS_IS = `:is(${CONTROLS.join(', ')})`

const GLOBAL = rule(`${CONTROLS_IS}:focus-visible`)
const LIGHT_RULE = FOCUS_RULES.find((r) => r.selector.startsWith(':where(') && r.selector.endsWith(`${CONTROLS_IS}:focus-visible`))
const LIGHT = LIGHT_RULE ? listIn(LIGHT_RULE.selector, ':where') : []
const CHAMFER = rule(':is(.gf-card, .gf-card-lg):focus-visible')
const CHAMFER_LIGHT = rule(`:is(.gf-card, .gf-card-lg):is(${LIGHT.join(', ')}):focus-visible`)
const SUMMARY = rule('details.overflow-hidden > summary:focus-visible')
const LIST_BUTTON = rule('ul.overflow-y-auto > li > button:focus-visible')
const GF_BTN = rule('.gf-btn:focus-visible')
const PROGRAMMATIC = rule("[tabindex='-1']:focus-visible")

const px = (value: string | undefined) => {
  const m = value?.match(/^(-?\d+(?:\.\d+)?)px$/)
  if (!m) throw new Error(`not a px length: ${value}`)
  return Number(m[1])
}

describe('the focus rules in index.css', () => {
  it('are these eight, in this order', () => {
    expect(LIGHT_RULE, 'the rule for controls inside a light surface').toBeDefined()
    expect(FOCUS_RULES.map((r) => r.selector)).toEqual(
      [GLOBAL, LIGHT_RULE!, CHAMFER, CHAMFER_LIGHT, SUMMARY, LIST_BUTTON, GF_BTN, PROGRAMMATIC].map((r) => r.selector),
    )
  })

  it('draw a 2 px mint ring, 2 px out, on every kind of control', () => {
    expect([...GLOBAL.decls]).toEqual([
      ['outline', '2px solid var(--color-mint)'],
      ['outline-offset', '2px'],
    ])
  })

  it('set no border-radius, so a ring follows its control (a pill stays a pill)', () => {
    for (const r of FOCUS_RULES) expect([...r.decls.keys()], r.selector).not.toContain('border-radius')
  })

  it('turn it brand-800 inside a light surface, with the same surfaces in both lists', () => {
    expect(LIGHT.length).toBeGreaterThan(0)
    for (const c of LIGHT) expect(c, 'a background class').toMatch(/^\.bg-[a-z]+(?:-\d{2,3})?$/)
    // :where adds nothing to the specificity, so it ties with the ring
    // itself and wins by coming later.
    expect(listIn(LIGHT_RULE!.selector, ':is')).toEqual(CONTROLS)
    expect(listIn(CHAMFER_LIGHT.selector, ':is', CHAMFER_LIGHT.selector.indexOf(':is(', 1))).toEqual(LIGHT)
    for (const r of [LIGHT_RULE!, CHAMFER_LIGHT]) expect([...r.decls]).toEqual([['outline-color', 'var(--color-brand-800)']])
  })

  it('override only the colour or the offset, never through the outline shorthand', () => {
    // The shorthand would reset the colour or the style a rule before it set.
    for (const r of [LIGHT_RULE!, CHAMFER, CHAMFER_LIGHT, SUMMARY, LIST_BUTTON]) {
      for (const prop of r.decls.keys()) expect(['outline-color', 'outline-offset'], `${r.selector}: ${prop}`).toContain(prop)
      expect(r.order, `${r.selector} comes after the ring it changes`).toBeGreaterThan(GLOBAL.order)
    }
  })

  it('draw the ring inside a box that clips it: wholly inside, for a 2 px ring', () => {
    const width = px(GLOBAL.decls.get('outline')!.split(' ')[0])
    for (const r of [CHAMFER, SUMMARY, LIST_BUTTON]) {
      const offset = px(r.decls.get('outline-offset'))
      expect(-offset, `${r.selector}: the ring's outer edge stays inside the box`).toBeGreaterThanOrEqual(width)
    }
  })

  it("keep .gf-btn's inset double ring, after the ring it replaces", () => {
    expect(GF_BTN.order).toBeGreaterThan(GLOBAL.order)
    expect(GF_BTN.decls.get('outline')).toBe('none')
    // Not named after the property: Tailwind reads tests too, and a lone word
    // that is a utility's name adds that utility to the app's stylesheet.
    const insetRing = GF_BTN.decls.get('box-shadow') ?? ''
    expect(insetRing.split(',').map((s) => s.trim())).toEqual(['inset 0 0 0 2px #fff', 'inset 0 0 0 4px var(--color-brand-800)'])
  })

  it('leave the tabindex -1 rule last, so nothing the app focuses itself shows a ring', () => {
    expect(PROGRAMMATIC.order).toBe(Math.max(...FOCUS_RULES.map((r) => r.order)))
    expect([...PROGRAMMATIC.decls]).toEqual([['outline', 'none']])
  })

  // The code review of the audit fixes: the open language list's buttons fill a list that clips its
  // overflow, which cut the left and right of their ring away. Their ring is drawn inside them. The list
  // scrolls inside itself where its rows don't all fit (the fourth review), which clips as much.
  it('draw the ring inside the buttons of a list that clips: the language list', () => {
    const src = fs.readFileSync(new URL('components/LanguageSelector.tsx', SRC), 'utf8')
    const list = src.match(/<ul\b[\s\S]*?className=\{?["`]([^"`]*)["`]/)?.[1] ?? ''
    expect(list.split(/\s+/), 'the list clips its overflow, and scrolls').toContain('overflow-y-auto')
    expect(src, 'its items are buttons').toMatch(/<li\b[^>]*>\s*<button\b/)
    expect(LIST_BUTTON.decls.get('outline-offset')).toBe('-4px')
  })

  it('cover every clipped shape: each clip-path class draws its ring inside the clip', () => {
    const clipped = RULES.filter((r) => r.decls.has('clip-path')).map((r) => r.selector)
    expect(clipped.length, 'the chamfers are still in index.css').toBeGreaterThanOrEqual(3)
    const inside = new Set(listIn(CHAMFER.selector, ':is'))
    for (const selector of clipped) {
      expect(selector, 'a clip-path on a single class').toMatch(/^\.[a-z-]+$/)
      if (selector === '.gf-btn') continue // its inset box-shadow, checked above
      expect(inside, `${selector} has a clip-path but no ring drawn inside it`).toContain(selector)
    }
  })
})

// ─── The app's focusable chamfered elements ─────────────────────────────────

/** Every non-test .tsx file under src/, as [path relative to src, source]. */
function componentSources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      else if (e.name.endsWith('.tsx') && !e.name.includes('.test.')) out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
    }
  }
  walk(SRC, '')
  return out
}

/** `src` with comments blanked out (same length), so a commented-out tag doesn't count. */
const withoutComments = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}|\/\*[\s\S]*?\*\/|(?<![:"'`])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))

/** Every JSX opening tag: its name, line and attribute text, nested {...} kept intact. */
function openingTags(src: string): { name: string; line: number; attrs: string }[] {
  const out: { name: string; line: number; attrs: string }[] = []
  for (const m of src.matchAll(/<([a-zA-Z][\w.]*)\b/g)) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    out.push({ name: m[1], line: src.slice(0, m.index).split('\n').length, attrs: src.slice(m.index, i) })
  }
  return out
}

/** The text of an attribute's value, `name="..."` or `name={...}` (braces balanced). */
function attrValue(attrs: string, name: string): string | null {
  const m = new RegExp(`\\s${name}=`).exec(attrs)
  if (!m) return null
  let i = m.index + m[0].length
  if (attrs[i] === '"') return attrs.slice(i + 1, attrs.indexOf('"', i + 1))
  if (attrs[i] !== '{') return null
  let depth = 0
  const begin = i
  for (; i < attrs.length; i++) {
    if (attrs[i] === '{') depth++
    else if (attrs[i] === '}' && --depth === 0) break
  }
  return attrs.slice(begin + 1, i)
}

/**
 * Every class a className value can carry: a plain className="..." list, a
 * template's own text, every quoted literal inside it (both sides of a
 * ternary), and for a `${style.tint}` part, every value the file gives a
 * `tint:` key.
 */
function classesOf(value: string, file: string): string[] {
  const words: string[] = []
  const v = value.trim()
  if (!/[`'"{}]/.test(v)) words.push(...v.split(/\s+/))
  for (const m of v.matchAll(/`([^`]*)`/g)) words.push(...m[1].replace(/\$\{[^}]*\}/g, ' ').split(/\s+/))
  for (const m of v.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)) words.push(...(m[1] ?? m[2]).split(/\s+/))
  for (const m of v.matchAll(/\$\{\s*\w+\.(\w+)\s*\}/g)) {
    for (const t of file.matchAll(new RegExp(`\\b${m[1]}:\\s*'([^']*)'`, 'g'))) words.push(...t[1].split(/\s+/))
  }
  return words.filter((w) => /^[!a-z]/.test(w))
}

/** A style value, with a constant (style={GLASS}) looked up in its file. */
function styleOf(value: string | null, file: string): string | null {
  if (value === null || !/^\w+$/.test(value.trim())) return value
  return file.match(new RegExp(`const ${value.trim()}\\b[^=]*=\\s*(\\{[^}]*\\})`))?.[1] ?? value
}

/** Whether an element can take keyboard focus: a control, or role="button" or tabIndex 0. */
const focusable = (name: string, attrs: string) =>
  ['button', 'a', 'summary'].includes(name) || /\srole="button"/.test(attrs) || /\stabIndex=\{0\}/.test(attrs)

interface Site {
  where: string
  file: string
  classes: string[]
  style: string | null
}

const SITES: Site[] = componentSources().flatMap(([file, src]) =>
  openingTags(withoutComments(src))
    .filter(({ name, attrs }) => focusable(name, attrs))
    .map(({ name, line, attrs }) => ({
      where: `${file}:${line} <${name}>`,
      file,
      classes: classesOf(attrValue(attrs, 'className') ?? '', src),
      style: styleOf(attrValue(attrs, 'style'), src),
    }))
    .filter((s) => s.classes.some((c) => c === 'gf-card' || c === 'gf-card-lg')),
)

const MINT = colour('mint')
const LIGHT_NAMES = new Set(LIGHT.map((c) => c.slice('.bg-'.length)))

describe('every focusable chamfered element in the app', () => {
  it('is found: the ten places the audit named among them', () => {
    // HomeMenu's rows, History's rows, the record's four add rows, the
    // logger's sections, Clarify's choices, the active records list, the
    // recent scans picker (A11Y-01).
    const files = new Set(SITES.map((s) => s.file))
    for (const file of [
      'components/HomeMenu.tsx',
      'components/SessionHistory.tsx',
      'components/SessionDetail.tsx',
      'components/CollapsibleSection.tsx',
      'components/Clarify.tsx',
      'components/ActiveSessionsList.tsx',
      'components/RecentScansPicker.tsx',
    ]) {
      expect(files, `no focusable gf-card found in ${file}`).toContain(file)
    }
    expect(SITES.filter((s) => s.file === 'components/SessionDetail.tsx')).toHaveLength(4)
    expect(SITES.length).toBeGreaterThanOrEqual(10)
  })

  it('keeps the ring index.css draws inside it: no inline outline, no !important outline utility', () => {
    // An inline style and an !important utility are the two things that
    // beat the unlayered rule.
    const off = SITES.filter((s) => /outline/i.test(s.style ?? '') || s.classes.some((c) => /^(?:[\w-]+:)*!outline/.test(c)))
    expect(off.map((s) => s.where)).toEqual([])
  })

  it('gets a ring that shows on it: brand-800 on a light fill in the list, mint at 3:1 or more on anything else', () => {
    const problems: string[] = []
    for (const site of SITES) {
      for (const cls of site.classes) {
        const m = cls.match(/^bg-([a-z]+(?:-\d{2,3})?)$/)
        if (!m || LIGHT_NAMES.has(m[1])) continue
        let fill: Rgb
        try {
          fill = colour(m[1])
        } catch {
          problems.push(`${site.where}: can't tell what ${cls} paints`)
          continue
        }
        const ratio = contrast(MINT, fill)
        if (ratio < 3) problems.push(`${site.where}: mint is ${ratio.toFixed(2)}:1 on ${cls}; add .${cls} to both light lists in index.css`)
      }
      // A glass fill (an inline translucent white) over the vault and its stripe.
      for (const g of (site.style ?? '').matchAll(/rgba\(\s*255,\s*255,\s*255,\s*(0?\.\d+)\s*\)/g)) {
        for (const base of [VAULT, STRIPE]) {
          const ratio = contrast(MINT, over([255, 255, 255], Number(g[1]), base))
          if (ratio < 3) problems.push(`${site.where}: mint is ${ratio.toFixed(2)}:1 on its glass`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})
