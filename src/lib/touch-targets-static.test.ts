// @vitest-environment node
//
// Text buttons reach the 44 px touch target (CLAUDE.md, Conventions). A
// button that is only text has no box of its own: it is as tall as its
// line, 20 px at text-sm. The Android emulator run of 13 Dec 2026 measured
// the scanner's "No sign here? Just log my park →", the only way into the
// no-sign flow, at 223 x 20 px, and the no-sign panel's Back and Resend
// code had the same classes. These checks read every component's class
// lists. components/text-button-touch-targets.test.tsx renders the scanner,
// and the controls fixed with it that these checks can't see.
//
// A small control with a fill or a border reaches 44 px through
// HIT_AREA_44 (components/ui/hit-area.ts) instead: an invisible ::after,
// so nothing on screen changes. An underlined control is text only, so
// HIT_AREA_44 doesn't count for it here: it grows its own box. The checks
// below hold every place that uses HIT_AREA_44, keep it off controls that
// would clip it, restyle its ::after or move the box it is placed from
// (Button's own classes included), refuse what they can't read, and keep
// it off elements that can't show it.
// components/small-control-touch-targets.test.tsx renders those controls.
import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import { HIT_AREA_44 } from '../components/ui/hit-area'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)

/** Every non-test file under src/ (or src/`dir`/) whose name ends in `ext`, as [path from src, source]. */
function sourcesEndingIn(ext: string, dir = ''): [string, string][] {
  const out: [string, string][] = []
  const walk = (url: URL, rel: string) => {
    for (const e of fs.readdirSync(url, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, url), `${rel}${e.name}/`)
      else if (e.name.endsWith(ext) && !e.name.includes('.test.')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, url), 'utf8')])
      }
    }
  }
  walk(dir ? new URL(`${dir}/`, SRC) : SRC, dir ? `${dir}/` : '')
  return out
}

/** Every non-test .tsx file under src/ (or src/`dir`/), as [path from src, source]. */
const tsxSources = (dir = '') => sourcesEndingIn('.tsx', dir)

const lineOf = (src: string, index: number) => src.slice(0, index).split('\n').length

// A comment, or a string literal of any of the three kinds.
const COMMENT_OR_STRING = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g

/** `src` with its comments blanked out (same length, newlines kept) and its strings left alone. */
function withoutComments(src: string): string {
  return src.replace(COMMENT_OR_STRING, (m) => (m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m))
}

/** A template's text with ${HIT_AREA_44} written out and every other ${...} part dropped. */
const expand = (template: string) =>
  template.replace(/\$\{([^}]*)\}/g, (_, expr: string) => (expr.trim() === 'HIT_AREA_44' ? ` ${HIT_AREA_44} ` : ' '))

/**
 * The words of every string literal outside comments, with its line, a
 * template's ${...} parts dropped (but ${HIT_AREA_44}, written out). A class
 * list can sit in className or in a constant such as HomeMenu's LINK, so
 * every literal counts.
 */
function stringLiterals(src: string): { line: number; classes: string[] }[] {
  const out: { line: number; classes: string[] }[] = []
  for (const m of src.matchAll(COMMENT_OR_STRING)) {
    if (m[0][0] === '/') continue
    const body = expand(m[0].slice(1, -1))
    out.push({ line: lineOf(src, m.index), classes: body.split(/\s+/).filter(Boolean) })
  }
  return out
}

/** The attribute text of each opening tag of an element, nested {...} kept intact. */
function openingTags(src: string, name: string): { line: number; attrs: string }[] {
  const out: { line: number; attrs: string }[] = []
  for (const m of src.matchAll(new RegExp(`<${name}\\b`, 'g'))) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    out.push({ line: lineOf(src, m.index), attrs: src.slice(m.index, i) })
  }
  return out
}

// className="...", className={`...`} (the template may be followed by
// .trim()) or className={HIT_AREA_44}.
const CLASS_ATTR = /className=(?:"([^"]*)"|\{`([^`]*)`|\{\s*(HIT_AREA_44)\s*\})/

/** The classes of a CLASS_ATTR match, ${HIT_AREA_44} written out. */
const classesOfAttr = (cls: RegExpMatchArray) =>
  (cls[1] ?? (cls[2] !== undefined ? expand(cls[2]) : HIT_AREA_44)).split(/\s+/).filter(Boolean)

/**
 * Whether a class list has the utility itself, with no variant: `underline`
 * is always underlined, `hover:underline` only under a pointer, which a
 * button with a box of its own may well have.
 */
const has = (classes: string[], utility: string) => classes.includes(utility)

/**
 * Whether a class list sets a min height of at least 44 px on every screen:
 * min-h-[44px] or more, or Tailwind's min-h-11 (2.75rem, 44 px) or more.
 * Its twin is in components/text-button-touch-targets.test.tsx.
 */
const reaches44 = (classes: string[]) =>
  classes.some((c) => {
    const px = c.match(/^min-h-\[(\d+(?:\.\d+)?)px\]$/)
    if (px) return Number(px[1]) >= 44
    const scale = c.match(/^min-h-(\d+(?:\.\d+)?)$/)
    return scale !== null && Number(scale[1]) * 4 >= 44
  })

const HIT_AREA_CLASSES = HIT_AREA_44.split(/\s+/)

/** Whether a class list carries HIT_AREA_44, every class of it. */
const hasHitArea = (classes: string[]) => HIT_AREA_CLASSES.every((c) => classes.includes(c))

/**
 * An underlined control that doesn't reach 44 px, as `file:line`. It is
 * text only, so it grows its own box (CLAUDE.md, Conventions): a min
 * height of 44 px or more. HIT_AREA_44 is for a control with a fill or a
 * border and doesn't count here.
 */
const textOffender = (file: string, line: number, classes: string[]) =>
  reaches44(classes) ? null : `${file}:${line}${hasHitArea(classes) ? ' (HIT_AREA_44 is not for text only)' : ''}`

describe('text buttons in the source reach the 44 px touch target', () => {
  it('every underlined, self-centred class list in src/components (a standalone text button) has a 44 px min height', () => {
    const offenders: string[] = []
    let lists = 0
    for (const [file, src] of tsxSources('components')) {
      for (const { line, classes } of stringLiterals(src)) {
        if (!has(classes, 'underline') || !has(classes, 'self-center')) continue
        lists++
        const bad = textOffender(file, line, classes)
        if (bad) offenders.push(bad)
      }
    }
    expect(offenders).toEqual([])
    // The scanner's "No sign here" and its panel's Back, Resend code and
    // HomeMenu's LINK, among others. A drop below 4 means the scan stopped
    // finding them.
    expect(lists).toBeGreaterThanOrEqual(4)
  })

  it('every underlined <button> in src (text with no box of its own) has a 44 px min height', () => {
    // Reads className="...", className={`...`} and className={HIT_AREA_44}.
    // A class list built any other way (another constant, a ternary) isn't
    // read here. The test above reads every string literal, so a
    // self-centred constant such as HomeMenu's LINK is checked there.
    const offenders: string[] = []
    let buttons = 0
    for (const [file, src] of tsxSources()) {
      for (const { line, attrs } of openingTags(withoutComments(src), 'button')) {
        const cls = attrs.match(CLASS_ATTR)
        if (!cls) continue
        const classes = classesOfAttr(cls)
        if (!has(classes, 'underline')) continue
        buttons++
        const bad = textOffender(file, line, classes)
        if (bad) offenders.push(bad)
      }
    }
    expect(offenders).toEqual([])
    // Home's footer links, the install hints, the record screen's and the
    // logger's small links, among others. A drop below 20 means the scan
    // stopped finding them.
    expect(buttons).toBeGreaterThanOrEqual(20)
  })
})

/**
 * Every control that reaches 44 px through HIT_AREA_44, by file. One that
 * drops it is back under 44 px; a new one goes on this list.
 */
const HIT_AREA_SITES: Record<string, { count: number; controls: string }> = {
  'components/AboutFeatures.tsx': { count: 3, controls: 'Buy me a coffee, Enable notifications and its retry' },
  'components/ActiveSessionCard.tsx': { count: 3, controls: "Re-check now, Walk back and I've left" },
  'components/AuthFlow.tsx': { count: 3, controls: 'Verify and sign in, Send reset code and Reset password' },
  'components/AuthSettings.tsx': { count: 1, controls: 'Download as PDF' },
  'components/ReuseCard.tsx': { count: 2, controls: 'Dismiss and Use this read again' },
  'components/SessionDetail.tsx': { count: 1, controls: 'the Walk back to the car pill' },
  'components/SessionLogger.tsx': { count: 4, controls: "both Enter the address manually, and the address editor's Cancel and Update" },
}

/**
 * The elements a hit area may sit on (anywhere else, the count of
 * references below won't match). Never a replaced element, which shows no
 * ::after: see REPLACED.
 */
const HIT_AREA_TAGS = ['a', 'button', 'Button', 'label', 'div', 'span', 'li', 'p', 'summary']

/** Replaced elements, and Input and Textarea, which render one: an ::after never shows on them, so HIT_AREA_44 would add nothing. */
const REPLACED = ['input', 'Input', 'textarea', 'Textarea', 'select', 'img']

/** Every opening tag whose className uses HIT_AREA_44. */
function hitAreaUses(src: string): { line: number; tag: string; attrs: string }[] {
  const code = withoutComments(src)
  const out: { line: number; tag: string; attrs: string }[] = []
  for (const tag of HIT_AREA_TAGS) {
    for (const { line, attrs } of openingTags(code, tag)) {
      const cls = attrs.match(CLASS_ATTR)
      if (cls && /\bHIT_AREA_44\b/.test(cls[0])) out.push({ line, tag, attrs })
    }
  }
  return out
}

/**
 * The attributes of an opening tag from openingTags, as the TypeScript
 * parser reads them. Null when the tag text has a syntax error, as when a
 * `>` in a quoted attribute ended it early: the parser would guess at the rest.
 */
function tagAttributes(attrs: string): ts.NodeArray<ts.JsxAttributeLike> | null {
  const text = `${attrs.replace(/\/\s*$/, '')} />`
  // transpileModule is the public way to get the parser's syntax errors.
  const { diagnostics } = ts.transpileModule(text, { fileName: 'tag.tsx', reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve } })
  const file = ts.createSourceFile('tag.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const [statement] = file.statements
  if (diagnostics?.length || file.statements.length !== 1 || !ts.isExpressionStatement(statement) || !ts.isJsxSelfClosingElement(statement.expression)) {
    return null
  }
  return statement.expression.attributes.properties
}

/** The attribute `name` among a tag's attributes, if it has one. */
const attributeNamed = (attributes: ts.NodeArray<ts.JsxAttributeLike>, name: string) =>
  attributes.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name)

/** What an attribute's value holds: `"..."` itself, or the expression in `{...}`. */
const attributeExpression = (attribute: ts.JsxAttribute | undefined) => {
  const value = attribute?.initializer
  return value && ts.isJsxExpression(value) ? value.expression : value
}

/**
 * What a call that keeps a class list readable reads from: .trim() on a
 * part gives the part, .join(' ') on an array its items. Null for any
 * other call.
 */
function readThrough(call: ts.CallExpression): readonly ts.Expression[] | null {
  if (!ts.isPropertyAccessExpression(call.expression)) return null
  const { name, expression } = call.expression
  const [arg] = call.arguments
  if (name.text === 'trim' && call.arguments.length === 0) return [expression]
  if (name.text === 'join' && call.arguments.length === 1 && ts.isStringLiteralLike(arg) && arg.text === ' ' && ts.isArrayLiteralExpression(expression)) {
    return expression.elements
  }
  return null
}

/** Whether a part adds no working class: null, false or undefined (a template prints them as words no utility has). */
const addsNoClass = (node: ts.Expression) =>
  node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(node) && node.text === 'undefined')

/** || and ??, whose value comes from either side. */
const EITHER_SIDE: ts.SyntaxKind[] = [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]

/**
 * The classes a HIT_AREA_44 control might have, from its className, and
 * each part of it this test can't read. It reads the words of every string
 * and HIT_AREA_44's own classes, through a conditional's branches, the
 * right side of && (a condition, and the left side of &&, add no class),
 * both sides of || and ??, each ${...} part of a template, and .trim() or
 * .join(' '). A class that might be there counts as there. Any other part,
 * such as a constant, a prop, a member or a call, could add classes this
 * test never sees, so it is unreadable.
 */
function possibleClasses(attributes: ts.NodeArray<ts.JsxAttributeLike>): { classes: string[]; unreadable: string[] } {
  const classes: string[] = []
  const unreadable: string[] = []
  const words = (text: string) => classes.push(...text.split(/\s+/).filter(Boolean))
  const read = (node: ts.Expression): void => {
    const through = ts.isCallExpression(node) ? readThrough(node) : null
    if (ts.isStringLiteralLike(node)) words(node.text)
    else if (ts.isTemplateExpression(node)) {
      words(node.head.text)
      for (const span of node.templateSpans) {
        read(span.expression)
        words(span.literal.text)
      }
    } else if (ts.isIdentifier(node) && node.text === 'HIT_AREA_44') classes.push(...HIT_AREA_CLASSES)
    else if (ts.isParenthesizedExpression(node)) read(node.expression)
    else if (ts.isConditionalExpression(node)) {
      read(node.whenTrue)
      read(node.whenFalse)
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) read(node.right)
    else if (ts.isBinaryExpression(node) && EITHER_SIDE.includes(node.operatorToken.kind)) {
      read(node.left)
      read(node.right)
    } else if (through) through.forEach(read)
    else if (!addsNoClass(node)) unreadable.push(ts.isTemplateSpan(node.parent) ? `\${${node.getText()}}` : node.getText())
  }
  const expression = attributeExpression(attributeNamed(attributes, 'className'))
  if (expression) read(expression)
  return { classes, unreadable }
}

/**
 * A class split into its variants and its utility, the important mark
 * dropped: `md:hover:overflow-hidden!` gives ['md', 'hover'] and
 * 'overflow-hidden'. A colon in brackets or parentheses
 * (supports-[display:grid]:, [overflow:hidden]) doesn't split it.
 */
function parseClass(cls: string): { variants: string[]; utility: string } {
  const variants: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < cls.length; i++) {
    if ('[('.includes(cls[i])) depth++
    else if ('])'.includes(cls[i])) depth--
    else if (cls[i] === ':' && depth === 0) {
      variants.push(cls.slice(start, i))
      start = i + 1
    }
  }
  return { variants, utility: cls.slice(start).replace(/^!|!$/g, '') }
}

/** Variants that style a pseudo-element or a child, never the control itself. */
const NOT_THE_CONTROL = ['before', 'after', '*', '**', 'placeholder', 'file', 'marker', 'selection', 'first-letter', 'first-line', 'backdrop']

/**
 * Whether a variant still styles the control itself: a breakpoint or a
 * state (md:, hover:), or a bracketed one such as min-[400px]:,
 * data-[open]:, aria-[expanded=true]:, supports-[...]:, group-[.x]:,
 * peer-[...]:, has-[img]: or [&:hover]:. Not a pseudo-element or child
 * variant (NOT_THE_CONTROL), nor an arbitrary one that selects past the
 * control: a child, a descendant or a sibling ([&>svg]:, [&_p]:, [&+p]:,
 * [&~p]:) or a pseudo-element ([&::before]:).
 */
function onTheControl(variant: string): boolean {
  if (NOT_THE_CONTROL.includes(variant)) return false
  // Parentheses go first, from the innermost out: [&:has(>img)]: and
  // [&:has(>img:nth-child(2))]: still style the control.
  let outer = variant
  while (/\([^()]*\)/.test(outer)) outer = outer.replace(/\([^()]*\)/g, '')
  return !/^\[&[^\]]*?(?:>|_|\+|~|::)/.test(outer)
}

/** The utility a class sets on the control itself, or null when a variant points it at something else. */
function controlUtility(cls: string): string | null {
  const { variants, utility } = parseClass(cls)
  return variants.every(onTheControl) ? utility : null
}

/** Named utilities that clip the control's own box (sr-only with overflow hidden and a clip-path). */
const CLIPPING = ['gf-btn', 'gf-card', 'gf-card-lg', 'truncate', 'sr-only', 'contain-paint', 'contain-content', 'contain-strict']

/**
 * Whether a class clips the control's own box, which cuts the ::after off
 * at the control's edge so its taps never arrive: a gf-btn or gf-card
 * chamfer (clip-path), overflow other than visible (a scroll container
 * clips too), truncate, line-clamp and sr-only (overflow hidden), paint
 * containment (contain: paint, content or strict) and content-visibility
 * other than visible. Arbitrary values, variable values and arbitrary
 * properties count too (overflow-[hidden], contain-(--c), [overflow-x:clip],
 * [overflow-block:hidden], [clip-path:inset(0)], [-webkit-clip-path:...],
 * [contain:paint], [content-visibility:auto]), as does any variant that
 * styles the control itself, never one that styles a pseudo-element or a
 * child (see onTheControl).
 */
function clips(cls: string): boolean {
  const utility = controlUtility(cls)
  if (utility === null) return false
  if (CLIPPING.includes(utility) || /^overflow-(?:[xy]-)?(?:hidden|clip|auto|scroll)$/.test(utility) || /^line-clamp-(?!none$)./.test(utility)) {
    return true
  }
  // An arbitrary value, property-[value], a variable one, property-(--v),
  // or an arbitrary property, [property:value].
  const arbitrary = /^(?:([a-z-]+)-\[(.+)\]|([a-z-]+)-\((.+)\)|\[([a-z-]+):(.+)\])$/.exec(utility)
  if (!arbitrary) return false
  const property = arbitrary[1] ?? arbitrary[3] ?? arbitrary[5]
  const value = arbitrary[2] ?? arbitrary[4] ?? arbitrary[6]
  if (/^overflow(?:-(?:x|y|block|inline))?$/.test(property)) return value !== 'visible'
  if (/^(?:-webkit-)?clip-path$/.test(property)) return value !== 'none'
  if (property === 'content-visibility') return value !== 'visible'
  // contain clips with paint, content or strict, and maybe with anything else (a var()).
  if (property === 'contain') return !value.split('_').every((v) => ['none', 'layout', 'size', 'inline-size', 'style'].includes(v))
  return false
}

/** Position utilities other than HIT_AREA_44's own `relative`. */
const POSITIONS = ['static', 'absolute', 'fixed', 'sticky']

/**
 * Whether a class sets a position other than `relative`, by name or as an
 * arbitrary property ([position:static]), under any variant (md:static,
 * and before:absolute too, which keeps the rule simple), the constant's
 * own after:absolute aside. The ::after is placed from the control, which
 * needs `relative`.
 */
function setsPosition(cls: string): boolean {
  if (HIT_AREA_CLASSES.includes(cls)) return false
  const { utility } = parseClass(cls)
  const arbitrary = /^\[position:(.+)\]$/.exec(utility)
  return POSITIONS.includes(utility) || (arbitrary !== null && arbitrary[1] !== 'relative')
}

/**
 * Whether a class styles the ::after and isn't one of the constant's own:
 * an after: variant anywhere in it (after:bg-red-500, md:after:inset-0),
 * or a bracketed one that selects it ([&::after]:). It would paint the hit
 * area or change its size.
 */
const stylesAfter = (cls: string) =>
  !HIT_AREA_CLASSES.includes(cls) && parseClass(cls).variants.some((v) => v === 'after' || (v.startsWith('[') && v.includes(':after')))

/**
 * Style keys that clip the control (overflow on any axis, clip-path,
 * contain, content-visibility) or move the box the ::after is placed from
 * (position), in camelCase as React takes them. A quoted key is read in
 * camelCase too: 'overflow-x' as overflowX, '-webkit-clip-path' as
 * WebkitClipPath.
 */
const STYLE_KEYS = ['overflow', 'overflowX', 'overflowY', 'overflowBlock', 'overflowInline', 'clipPath', 'WebkitClipPath', 'contain', 'contentVisibility', 'position']

const camelCase = (key: string) => key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())

/**
 * What is wrong with a control's style: a key from STYLE_KEYS, whatever
 * its value, or a style that isn't an object literal of named keys (a
 * variable, a spread, a computed key), which could hold one. Empty when
 * the control has no style or all is well.
 */
function styleProblems(attributes: ts.NodeArray<ts.JsxAttributeLike>): string[] {
  const attribute = attributeNamed(attributes, 'style')
  if (!attribute) return []
  const text = `style=${attribute.initializer?.getText() ?? ''}`
  const expression = attributeExpression(attribute)
  if (!expression || !ts.isObjectLiteralExpression(expression)) return [`${text}, which this test can't read`]
  const keys = expression.properties.map((p) =>
    (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? camelCase(p.name.text) : null,
  )
  if (keys.includes(null)) return [`${text}, which this test can't read`]
  return keys.some((k) => k !== null && STYLE_KEYS.includes(k)) ? [text] : []
}

/** Button's variants other than primary, its default, a gf-btn: the ones HIT_AREA_44 may sit on. */
const NOT_PRIMARY = ['secondary', 'outline', 'danger']

/**
 * What is wrong with one HIT_AREA_44 control, from its opening tag: each
 * class it might have that clips it, gives it another position or styles
 * its ::after, a style that does one of those (see styleProblems),
 * anything this test can't read (the tag itself, a className part, a
 * style, a spread on the tag, a Button's variant), and a Button in the
 * primary variant. Empty when all is well.
 */
function hitAreaProblems(tag: string, attrs: string): string[] {
  const attributes = tagAttributes(attrs)
  if (!attributes) return ["an opening tag this test can't read"]
  const { classes, unreadable } = possibleClasses(attributes)
  const problems = classes.filter((c) => clips(c) || setsPosition(c) || stylesAfter(c))
  problems.push(...unreadable.map((part) => `className part ${part}, which this test can't read`))
  problems.push(...styleProblems(attributes))
  // A spread on the tag can bring in a className or a style.
  for (const a of attributes) if (ts.isJsxSpreadAttribute(a)) problems.push(`${a.getText()}, which this test can't read`)
  if (tag === 'Button') {
    const variant = attributeNamed(attributes, 'variant')
    const value = attributeExpression(variant)
    const name = !variant ? 'primary' : value && ts.isStringLiteralLike(value) ? value.text : null
    if (name === null) problems.push(`variant=${variant?.initializer?.getText() ?? ''}, which this test can't read`)
    else if (!NOT_PRIMARY.includes(name)) problems.push('a Button in the primary variant')
  }
  return problems
}

describe('HIT_AREA_44, the 44 px hit area for a filled or bordered control', () => {
  it('is an invisible ::after, centred, at least 44 by 44 px, that takes no space', () => {
    expect(HIT_AREA_CLASSES).toContain('relative')
    expect(HIT_AREA_CLASSES).toContain('after:absolute')
    expect(HIT_AREA_CLASSES).toContain("after:content-['']")
    // Each side min(0px, 50% - half) from the control's: centred, and at
    // least twice `half` across.
    const inset = HIT_AREA_CLASSES.map((c) => c.match(/^after:inset-\[min\(0px,calc\(50%-(\d+(?:\.\d+)?)px\)\)\]$/)).find(Boolean)
    expect(inset).toBeTruthy()
    expect(Number(inset![1]) * 2).toBeGreaterThanOrEqual(44)
    // No fill, border, padding, margin or text on the ::after.
    const other = HIT_AREA_CLASSES.filter((c) => c.startsWith('after:') && !/^after:(?:absolute|inset-\[.*\]|content-\[''\])$/.test(c))
    expect(other).toEqual([])
  })

  it('every control on the list still uses it, and nothing off the list does', () => {
    const found: Record<string, number> = {}
    const stray: string[] = []
    for (const [file, src] of tsxSources()) {
      const uses = hitAreaUses(src)
      const code = withoutComments(src)
      const references = (code.match(/\bHIT_AREA_44\b/g) ?? []).length - (/^import \{ HIT_AREA_44 \} from /m.test(code) ? 1 : 0)
      if (uses.length) found[file] = uses.length
      if (references !== uses.length) stray.push(`${file}: ${references} references, ${uses.length} of them in a className`)
    }
    // A class constant in a .ts module would carry it past every check here.
    for (const [file, src] of sourcesEndingIn('.ts')) {
      const references = (withoutComments(src).match(/\bHIT_AREA_44\b/g) ?? []).length
      if (file !== 'components/ui/hit-area.ts' && references) stray.push(`${file}: ${references} references, in a .ts module`)
    }
    expect(stray).toEqual([])
    expect(found).toEqual(Object.fromEntries(Object.entries(HIT_AREA_SITES).map(([file, site]) => [file, site.count])))
  })

  it('knows a clip: under a variant that styles the control, not one that styles a pseudo-element or a child', () => {
    const clipping = [
      'gf-btn', 'gf-card', 'gf-card-lg', 'overflow-hidden', 'overflow-x-clip', 'overflow-auto', 'overflow-y-scroll',
      'truncate', 'line-clamp-2', 'line-clamp-[3]', 'sr-only', 'contain-paint', 'contain-strict',
      // Under a variant that styles the control, with or without the important mark.
      'md:overflow-hidden', 'hover:overflow-hidden', 'overflow-hidden!', '!overflow-hidden', 'md:!overflow-hidden',
      'min-[400px]:overflow-hidden', 'max-[600px]:overflow-hidden', 'data-[open]:overflow-hidden', 'aria-[expanded=true]:overflow-hidden',
      'supports-[display:grid]:overflow-hidden', 'group-[.x]:overflow-hidden', 'peer-[:checked]:overflow-hidden', 'has-[img]:overflow-hidden',
      '[&:hover]:overflow-hidden', '[&:has(>img)]:truncate', '[&:has(>img:nth-child(2))]:overflow-hidden', '[@media(min-width:400px)]:overflow-hidden',
      // Arbitrary values, variable values and arbitrary properties.
      'overflow-[hidden]', 'overflow-y-[auto]', '[overflow:hidden]', '[overflow-x:clip]', '[overflow-y:auto]', '[overflow-block:hidden]',
      '[clip-path:inset(0)]', '[-webkit-clip-path:inset(0)]', '[contain:paint]', 'contain-[paint]', 'contain-[layout_paint]', 'contain-(--c)',
      '[content-visibility:auto]',
    ]
    const notClipping = [
      ...HIT_AREA_CLASSES, 'overflow-visible', 'overflow-[visible]', '[overflow:visible]', 'line-clamp-none', 'hover:line-clamp-none', 'not-sr-only',
      'text-ellipsis', 'whitespace-nowrap', 'contain-layout', 'contain-[size]', '[clip-path:none]', '[content-visibility:visible]',
      // Pseudo-element and child variants style something else.
      'before:overflow-hidden', 'after:overflow-hidden', '*:overflow-hidden', '**:overflow-hidden', 'placeholder:truncate', 'file:overflow-hidden',
      'marker:overflow-hidden', 'selection:overflow-hidden', 'first-letter:overflow-hidden', 'first-line:overflow-hidden', 'backdrop:overflow-hidden',
      '[&>span]:truncate', '[&_p]:truncate', '[&+p]:overflow-hidden', '[&::before]:overflow-hidden', 'md:[&>svg]:overflow-hidden',
    ]
    expect(clipping.filter((c) => !clips(c))).toEqual([])
    expect(notClipping.filter(clips)).toEqual([])
  })

  it("reads the classes and style a control might have, and refuses what it can't read", () => {
    // Each snippet, and what hitAreaProblems finds on it.
    const cases: [jsx: string, problems: string[]][] = [
      ['<button className={HIT_AREA_44}>', []],
      ['<a className={`${HIT_AREA_44} rounded-full whitespace-nowrap md:relative before:overflow-hidden [&>span]:truncate`}>', []],
      // A class in a conditional or a nested template might be there, so it counts.
      ["<a className={`${HIT_AREA_44} rounded-xl ${open ? 'overflow-hidden' : ''}`}>", ['overflow-hidden']],
      ['<a className={`${HIT_AREA_44} ${open ? `px-3 ${wide ? `data-[open]:truncate` : ``}` : ``}`}>', ['data-[open]:truncate']],
      // So does one after &&, in .join(' ') or under .trim(). A condition, and the left side of &&, add none.
      ["<a className={`${HIT_AREA_44} ${open && 'truncate'} ${[wide ? 'w-full' : null, 'line-clamp-2'].join(' ')}`.trim()}>", ['truncate', 'line-clamp-2']],
      // A part it can't read could hold any class, so it is refused: a constant, a prop, a member, a call,
      // a constant in a branch or on either side of ?? and ||, and a call it doesn't read through.
      ['<a className={`${HIT_AREA_44} rounded-full ${PILL}`}>', ["className part ${PILL}, which this test can't read"]],
      ['<a className={`${HIT_AREA_44} ${className}`}>', ["className part ${className}, which this test can't read"]],
      ['<a className={`${HIT_AREA_44} ${TONE[tone]}`}>', ["className part ${TONE[tone]}, which this test can't read"]],
      ['<a className={`${HIT_AREA_44} ${pill(on)}`}>', ["className part ${pill(on)}, which this test can't read"]],
      ["<a className={`${HIT_AREA_44} ${open ? OPEN : ''}`}>", ["className part OPEN, which this test can't read"]],
      [
        "<a className={`${HIT_AREA_44} ${tone ?? null} ${size || 'truncate'}`}>",
        ['truncate', "className part tone, which this test can't read", "className part size, which this test can't read"],
      ],
      ['<a className={`${HIT_AREA_44} px-3`.concat(EXTRA)}>', ["className part `${HIT_AREA_44} px-3`.concat(EXTRA), which this test can't read"]],
      ["<span className={HIT_AREA_44} style={{ color: '#073B25' }}>", []],
      ["<span className={HIT_AREA_44} style={{ overflow: 'hidden' }}>", ["style={{ overflow: 'hidden' }}"]],
      ["<span className={HIT_AREA_44} style={{ color: '#073B25', clipPath: 'inset(0)' }}>", ["style={{ color: '#073B25', clipPath: 'inset(0)' }}"]],
      ["<span className={HIT_AREA_44} style={{ contain: 'paint' }}>", ["style={{ contain: 'paint' }}"]],
      // Any such key or a position, whatever its value, quoted or not, written out or short.
      ["<span className={HIT_AREA_44} style = {{ 'overflow-x': 'hidden' }}>", ["style={{ 'overflow-x': 'hidden' }}"]],
      ["<span className={HIT_AREA_44} style={{ WebkitClipPath: 'inset(0)' }}>", ["style={{ WebkitClipPath: 'inset(0)' }}"]],
      ['<span className={HIT_AREA_44} style={{ overflow }}>', ['style={{ overflow }}']],
      ["<span className={HIT_AREA_44} style={{ position: 'static' }}>", ["style={{ position: 'static' }}"]],
      ['<span className={HIT_AREA_44} style={hidden}>', ["style={hidden}, which this test can't read"]],
      // A spread or a computed key in a style object, or a spread on the tag, can bring in anything.
      ['<span className={HIT_AREA_44} style={{ ...S }}>', ["style={{ ...S }}, which this test can't read"]],
      ["<span className={HIT_AREA_44} style={{ [key]: 'hidden' }}>", ["style={{ [key]: 'hidden' }}, which this test can't read"]],
      ['<span className={HIT_AREA_44} {...rest}>', ["{...rest}, which this test can't read"]],
      // A > in a quoted attribute ends the tag early. A tag that doesn't parse is refused, not half read.
      ['<span className={HIT_AREA_44} title="Next > step" style={{ overflow: "hidden" }}>', ["an opening tag this test can't read"]],
      // Another ::after style, or a position other than relative under any variant.
      ['<button className={`${HIT_AREA_44} after:bg-red-500 md:after:inset-0 [&::after]:rounded`}>', ['after:bg-red-500', 'md:after:inset-0', '[&::after]:rounded']],
      [
        '<button className={`${HIT_AREA_44} md:static hover:absolute sticky before:absolute [position:static] md:[position:absolute] [position:relative]`}>',
        ['md:static', 'hover:absolute', 'sticky', 'before:absolute', '[position:static]', 'md:[position:absolute]'],
      ],
      // A Button only in a variant written out as one other than primary.
      ['<Button variant="outline" size="sm" className={HIT_AREA_44}>', []],
      ["<Button variant={'danger'} className={HIT_AREA_44}>", []],
      ['<Button size="sm" className={HIT_AREA_44}>', ['a Button in the primary variant']],
      ['<Button data-variant="outline" size="sm" className={HIT_AREA_44}>', ['a Button in the primary variant']],
      ['<Button variant={tone} className={HIT_AREA_44}>', ["variant={tone}, which this test can't read"]],
    ]
    for (const [jsx, problems] of cases) {
      const [use] = hitAreaUses(jsx)
      expect(use ? hitAreaProblems(use.tag, use.attrs) : 'not read as a use', jsx).toEqual(problems)
    }
  })

  it('is never on a control that clips it, styles its ::after or sets its own position', () => {
    // A clip (see clips), or a style that clips, cuts the ::after off at the
    // control's edge, so its taps never arrive. Another ::after style would
    // paint the hit area or change its size. The ::after is placed from the
    // control, which needs `relative`, the one position HIT_AREA_44 sets.
    // Button's primary variant, its default, is a gf-btn. Anything this test
    // can't read (the tag, a className part, a style, a spread) could hold
    // any of these, so it counts as one.
    const offenders: string[] = []
    let uses = 0
    for (const [file, src] of tsxSources()) {
      for (const { line, tag, attrs } of hitAreaUses(src)) {
        uses++
        const problems = hitAreaProblems(tag, attrs)
        if (problems.length) offenders.push(`${file}:${line} ${problems.join(', ')}`)
      }
    }
    expect(offenders).toEqual([])
    expect(uses).toBe(Object.values(HIT_AREA_SITES).reduce((n, site) => n + site.count, 0))
  })

  it("leaves the hit area alone in Button's own classes, all but the primary variant's", () => {
    // HIT_AREA_44 sits on Buttons in the other variants, so a clip, a
    // position or an ::after style in Button's base classes, a SIZE or a
    // VARIANT other than primary would undo every one of them at once.
    const src = fs.readFileSync(new URL('components/ui/Button.tsx', SRC), 'utf8')
    const file = ts.createSourceFile('Button.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const classes: string[] = []
    const words = (text: string) => classes.push(...text.split(/\s+/).filter(Boolean))
    const visit = (node: ts.Node): void => {
      const primary = ts.isPropertyAssignment(node.parent) && node.parent.name.getText() === 'primary'
      if (ts.isStringLiteralLike(node) && !primary) words(node.text)
      else if (ts.isTemplateExpression(node)) [node.head, ...node.templateSpans.map((s) => s.literal)].forEach((l) => words(l.text))
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(file, visit)
    expect(classes.filter((c) => clips(c) || setsPosition(c) || stylesAfter(c))).toEqual([])
    // It read the base classes, the sizes and the other variants, and gf-btn
    // is the primary variant's alone.
    expect(classes).toEqual(expect.arrayContaining(['inline-flex', 'py-2.5', 'bg-brand-50', 'border', 'min-h-[44px]']))
    expect(classes).not.toContain('gf-btn')
  })

  it('is never on a replaced element, which shows no ::after (a text field, a select, an image)', () => {
    // A text field can't reach 44 px this way, nor without a design change
    // (CLAUDE.md, Conventions). The check reads the whole opening tag. Such
    // a use is also a reference off the list, so the list check ("nothing
    // off the list does") fails with it too. This one says why.
    const offenders: string[] = []
    let read = 0
    for (const [file, src] of tsxSources()) {
      const code = withoutComments(src)
      for (const tag of REPLACED) {
        for (const { line, attrs } of openingTags(code, tag)) {
          read++
          if (/\bHIT_AREA_44\b/.test(attrs)) offenders.push(`${file}:${line} <${tag}>`)
        }
      }
    }
    expect(offenders).toEqual([])
    // It read the app's fields and images, so it can't pass by reading none.
    expect(read).toBeGreaterThan(0)
  })
})
