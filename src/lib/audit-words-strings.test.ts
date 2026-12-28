// @vitest-environment node
//
// The words of the design audit's Tier 2 package "words", written by
// scripts/_i18n_inject_audit_words.mjs (after audit_a11y in the i18n inject
// order): Delete forever's word and warning (F42), the backup prompt for the
// driver's browser (F37), and a reading the server failed (F13). Every
// locale carries the script's text, so running it again changes nothing and
// a hand edit shows up here, and the statements for a lawyer are marked.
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
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_audit_words.mjs' as string)) as InjectScript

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

const OWNED = { ...script.ADDITIONS, ...script.REWRITES }

describe("the package's strings", () => {
  it('the script writes all 9 locales: these keys, and removes none', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual([
      'backupPrompt.addToHomeScreen',
      'backupPrompt.bodyOther',
      'backupPrompt.bodySafari',
      'errors.signOutage',
      'errors.tryAgainSamePhoto',
      'settings.deleteConfirmWord',
    ])
    expect(Object.keys(script.REWRITES).sort()).toEqual([
      'settings.deleteConfirmLabel',
      'settings.deleteCopy',
      'settings.deleteTypoError',
    ])
    expect(script.REMOVED).toEqual([])
  })

  it('the statements for a lawyer are marked, for docs/legal-review-queue.md', () => {
    expect([...script.LEGAL].sort()).toEqual(['backupPrompt.bodyOther', 'backupPrompt.bodySafari', 'settings.deleteCopy'])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(OWNED)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: the delete word is one word, named by the label and the typo line, and no S3', (locale) => {
    const word = at(LOCALES[locale], 'settings.deleteConfirmWord')
    expect(typeof word).toBe('string')
    expect(word).not.toMatch(/\s/)
    expect(at(LOCALES[locale], 'settings.deleteConfirmLabel')).toContain('{{word}}')
    expect(at(LOCALES[locale], 'settings.deleteTypoError')).toContain('{{word}}')
    expect(at(LOCALES[locale], 'settings.deleteCopy')).not.toMatch(/S3/)
    for (const path of Object.keys(OWNED)) expect(String(at(LOCALES[locale], path)), path).not.toContain(String.fromCharCode(0x2014))
  })

  it.each(Object.keys(LOCALES))("%s: only Safari's backup line names Safari, and neither gives a number of days", (locale) => {
    expect(at(LOCALES[locale], 'backupPrompt.bodySafari')).toMatch(/Safari/)
    expect(at(LOCALES[locale], 'backupPrompt.bodySafari')).not.toMatch(/\d/)
    expect(at(LOCALES[locale], 'backupPrompt.bodyOther')).not.toMatch(/Safari|\d/)
  })

  it('the en words', () => {
    expect(at(en, 'settings.deleteConfirmWord')).toBe('DELETE')
    expect(at(en, 'settings.deleteConfirmLabel')).toBe('Type {{word}} to confirm')
    expect(at(en, 'errors.signOutage')).toBe("ParkProof can't read signs right now. It isn't your photo. Try again in a few minutes.")
    expect(at(en, 'errors.tryAgainSamePhoto')).toBe('Try again with the same photo')
    expect(String(at(en, 'settings.deleteTypoError'))).not.toMatch(/capitals/i)
  })
})
