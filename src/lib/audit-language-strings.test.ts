// @vitest-environment node
//
// The reading's own words in the app's language (design audit F4, F23 and
// A11Y-06), written by scripts/_i18n_inject_audit_language.mjs (the last
// script in the i18n inject order): the result screen's scope headings, the
// accessible parking symbol's name, and the privacy policy's line on the
// language a scan sends. Every locale carries the script's text, so running
// it again changes nothing and a hand edit shows up here. The headings carry
// no arrow (the app draws it), the bay heading keeps its number, the
// symbol's name says accessible parking the way the rest of the locale does,
// and the privacy line names ParkProof.
import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'
import zhCN from '../locales/zh-CN.json'
import vi from '../locales/vi.json'
import id from '../locales/id.json'
import ko from '../locales/ko.json'
import it_ from '../locales/it.json'
import el from '../locales/el.json'
import hi from '../locales/hi.json'
import pa from '../locales/pa.json'

interface InjectScript {
  LOCALES: string[]
  LEGAL: Set<string>
  ADDITIONS: Record<string, Record<string, string>>
  REWRITES: Record<string, Record<string, string>>
  REMOVED: string[]
  SCOPE_KEYS: string[]
  ACCESSIBLE_PARKING_TERM: Record<string, string>
  SYMBOL_RE: RegExp
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_audit_language.mjs' as string)) as InjectScript

const LOCALES: Record<string, unknown> = { en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa }

/** The string at a dotted path, or undefined. */
function at(root: unknown, path: string): unknown {
  let node = root
  for (const p of path.split('.')) {
    if (node && typeof node === 'object' && Object.hasOwn(node, p)) node = (node as Record<string, unknown>)[p]
    else return undefined
  }
  return node
}

const SCOPE_KEYS = [
  'result.scope.bay',
  'result.scope.both',
  'result.scope.down',
  'result.scope.left',
  'result.scope.right',
  'result.scope.up',
  'result.scope.wholeSign',
]

describe('the reading language strings', () => {
  it('the script writes all 9 locales and adds the 7 scope headings, the symbol and the privacy line, and nothing else', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual(
      [...SCOPE_KEYS, 'privacy.anonymousScanLanguage', 'result.symbol.accessible'].sort(),
    )
    expect([...script.SCOPE_KEYS].sort()).toEqual(SCOPE_KEYS)
    expect(script.REWRITES).toEqual({})
    expect(script.REMOVED).toEqual([])
  })

  it('marks the privacy line legal (docs/legal-review-queue.md, Privacy policy), and nothing else', () => {
    expect([...script.LEGAL]).toEqual(['privacy.anonymousScanLanguage'])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(script.ADDITIONS)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: no arrow or other symbol in the headings, the bay keeps its number', (locale) => {
    for (const path of SCOPE_KEYS) {
      const text = at(LOCALES[locale], path) as string
      expect(text, path).not.toMatch(script.SYMBOL_RE)
      expect(text.trim(), path).toBe(text)
    }
    expect(at(LOCALES[locale], 'result.scope.bay')).toContain('{{number}}')
  })

  it.each(Object.keys(LOCALES))("%s: the symbol's name uses the locale's words for accessible parking", (locale) => {
    const name = (at(LOCALES[locale], 'result.symbol.accessible') as string).toLowerCase()
    expect(name).toContain(script.ACCESSIBLE_PARKING_TERM[locale].toLowerCase())
  })

  it.each(Object.keys(LOCALES))('%s: the privacy line names ParkProof and has no em-dash', (locale) => {
    const line = at(LOCALES[locale], 'privacy.anonymousScanLanguage') as string
    expect(line).toContain('ParkProof')
    expect(line).not.toContain(String.fromCharCode(0x2014))
  })

  it('the en text', () => {
    expect(at(en, 'result.scope')).toEqual({
      left: 'Left arrow',
      right: 'Right arrow',
      up: 'Up arrow',
      down: 'Down arrow',
      both: 'Both directions',
      wholeSign: 'Whole sign',
      bay: 'Bay {{number}}',
    })
    expect(at(en, 'result.symbol.accessible')).toBe('Accessible parking symbol')
    expect(at(en, 'privacy.anonymousScanLanguage')).toBe(
      'Each scan and re-check also sends the language ParkProof is set to, so questions and notes about the sign can come back in that language.',
    )
  })
})
