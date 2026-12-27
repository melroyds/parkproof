// The pages outside the app (the landing, /accuracy and the 9 /verify pages)
// are plain HTML with their own stylesheets, not Tailwind, so their tests read
// the pages and the CSS themselves. This builds an inert copy of a page to
// query, turns a stylesheet into rules, finds what a selector declares,
// resolves var(--x) from :root, and measures WCAG 2 contrast, compositing a
// translucent colour over what is under it the way the browser does. It knows
// the shapes those stylesheets use: plain rules, @media blocks one level deep,
// other at-rules skipped.

export type Rgb = [number, number, number]

/**
 * A page's markup with nothing in it that loads or runs: no scripts,
 * stylesheet links, style blocks or image sources. happy-dom fetches a
 * stylesheet link as soon as it parses one, and a test must never reach
 * Google's fonts or the live site.
 */
export function inertMarkup(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/\s(src|srcset)=/gi, ' data-inert-$1=')
}

/** What a page has inside <body>, inert. */
export function inertBody(html: string): string {
  const body = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)
  if (!body) throw new Error('the page has no <body>')
  return inertMarkup(body[1])
}

/** A detached document holding the page's body, inert, with the page's <html lang>. */
export function inertDocument(html: string): Document {
  const doc = document.implementation.createHTMLDocument('')
  const lang = html.match(/<html\b[^>]*\blang="([^"]*)"/i)?.[1]
  if (lang) doc.documentElement.lang = lang
  doc.body.innerHTML = inertBody(html)
  return doc
}

/** The text of each inline <script> in a page, in order. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1])
}

export interface Rgba {
  rgb: Rgb
  alpha: number
}

export interface CssRule {
  /** Each selector of the rule's list, whitespace collapsed. */
  selectors: string[]
  /** The @media condition the rule sits in, or null at the top level. */
  media: string | null
  /** Property to value, the last one in the rule winning, !important dropped. */
  decls: Record<string, string>
}

/** Splits on `sep` where it isn't inside parentheses or quotes. */
function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === sep && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

/** The index of the `}` that closes the `{` at `open`. */
function closingBrace(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return i
  }
  throw new Error(`unclosed { at ${open}`)
}

function declarations(body: string): Record<string, string> {
  const decls: Record<string, string> = {}
  for (const part of splitTopLevel(body, ';')) {
    const colon = part.indexOf(':')
    if (colon === -1) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const value = part
      .slice(colon + 1)
      .replace(/!important\s*$/, '')
      .trim()
    if (prop) decls[prop] = value
  }
  return decls
}

/** A stylesheet's rules, in source order. */
export function cssRules(css: string): CssRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: CssRule[] = []
  const walk = (from: number, to: number, media: string | null) => {
    let i = from
    while (i < to) {
      const open = text.indexOf('{', i)
      if (open === -1 || open >= to) return
      const prelude = text.slice(i, open).trim()
      const close = closingBrace(text, open)
      if (prelude.startsWith('@media')) {
        walk(open + 1, close, prelude.slice('@media'.length).trim().replace(/\s+/g, ' '))
      } else if (!prelude.startsWith('@')) {
        out.push({
          selectors: splitTopLevel(prelude, ',').map((s) => s.trim().replace(/\s+/g, ' ')),
          media,
          decls: declarations(text.slice(open + 1, close)),
        })
      }
      i = close + 1
    }
  }
  walk(0, text.length, null)
  return out
}

/** The text of every <style> block in a page. */
export function pageCss(html: string): string {
  return [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n')
}

/** Every rule that lists exactly this selector, in the given @media condition (null: top level). */
export function rulesFor(rules: CssRule[], selector: string, media: string | null = null): CssRule[] {
  return rules.filter((r) => r.media === media && r.selectors.includes(selector))
}

/** What the rules for exactly this selector declare for a property, the last one winning. */
export function declared(rules: CssRule[], selector: string, property: string, media: string | null = null): string | undefined {
  let value: string | undefined
  for (const r of rulesFor(rules, selector, media)) if (property in r.decls) value = r.decls[property]
  return value
}

/** The custom properties declared on :root. */
export function rootVars(rules: CssRule[]): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const r of rulesFor(rules, ':root')) {
    for (const [k, v] of Object.entries(r.decls)) if (k.startsWith('--')) vars[k] = v
  }
  return vars
}

/** A value with every var(--x) replaced from `vars`, nested ones too. */
export function resolveVars(value: string, vars: Record<string, string>): string {
  let out = value
  for (let i = 0; i < 10 && out.includes('var('); i++) {
    out = out.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_, name: string) => {
      if (!(name in vars)) throw new Error(`${name} is not declared on :root`)
      return vars[name]
    })
  }
  return out
}

const NAMED: Record<string, Rgba> = {
  white: { rgb: [255, 255, 255], alpha: 1 },
  black: { rgb: [0, 0, 0], alpha: 1 },
  transparent: { rgb: [0, 0, 0], alpha: 0 },
}

/** A CSS colour: #rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or white, black, transparent. */
export function parseColour(value: string): Rgba {
  const v = value.trim().toLowerCase()
  if (v in NAMED) return NAMED[v]
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return { rgb: [n(0), n(2), n(4)], alpha: h.length === 8 ? n(6) / 255 : 1 }
  }
  const fn = v.match(/^rgba?\(([^)]*)\)$/)
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean)
    if (parts.length < 3) throw new Error(`not a colour: ${value}`)
    const channel = (p: string) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p))
    const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])
    return { rgb: [channel(parts[0]), channel(parts[1]), channel(parts[2])], alpha }
  }
  throw new Error(`not a colour: ${value}`)
}

/** Every colour written in a value, such as the stops of a gradient. */
export function coloursIn(value: string): Rgba[] {
  return (value.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []).map(parseColour)
}

/** `fg` at `alpha` over the opaque `bg`, as the browser composites it. */
export function over(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha))) as Rgb
}

/** A colour, translucent or not, painted over the opaque `bg`. */
export function paint(colour: Rgba, bg: Rgb): Rgb {
  return over(colour.rgb, colour.alpha, bg)
}

/** WCAG 2 contrast ratio. */
export function contrast(a: Rgb, b: Rgb): number {
  const lum = ([r, g, bl]: Rgb) => {
    const ch = (v: number) => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl)
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
