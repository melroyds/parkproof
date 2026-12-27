// @vitest-environment node
//
// The storage notice's strings on History (audit A11Y-09), written by
// scripts/_i18n_inject_audit_a11y.mjs (last in the i18n inject order).
// Every locale carries the script's text, so running it again changes
// nothing and a hand edit shows up here. Every form says when and how many,
// the _one forms too (hi and pa use them for 0 as well), and nothing in them
// is for a lawyer.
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
const script = (await import('../../scripts/_i18n_inject_audit_a11y.mjs' as string)) as InjectScript

const LOCALES: Record<string, unknown> = { en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa }

const KEYS = [
  'history.storageEvicted_one',
  'history.storageEvicted_other',
  'history.storagePhotos_one',
  'history.storagePhotos_other',
]

/** The string at a dotted path, or undefined. */
function at(root: unknown, path: string): unknown {
  let node = root
  for (const p of path.split('.')) {
    if (node && typeof node === 'object' && Object.hasOwn(node, p)) node = (node as Record<string, unknown>)[p]
    else return undefined
  }
  return node
}

describe('the storage notice strings on History', () => {
  it('the script writes all 9 locales, and only the four keys History reads', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual(KEYS)
    expect(script.REWRITES).toEqual({})
    expect(script.REMOVED).toEqual([])
  })

  it('nothing here is for a lawyer: none goes in docs/legal-review-queue.md', () => {
    expect([...script.LEGAL]).toEqual([])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(script.ADDITIONS)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: every form says when and how many', (locale) => {
    for (const key of KEYS) {
      const s = at(LOCALES[locale], key)
      expect(typeof s, key).toBe('string')
      expect(s, key).toContain('{{when}}')
      expect(s, key).toContain('{{count}}')
      expect(s, key).not.toContain(String.fromCharCode(0x2014))
    }
  })

  it('the en lines say what went and when, and leave signing in to the toast', () => {
    expect(at(en, 'history.storageEvicted_other')).toBe(
      'On {{when}}, your device storage was full, so {{count}} older parking records were deleted to make space.',
    )
    expect(at(en, 'history.storagePhotos_other')).toBe(
      'On {{when}}, your device storage was full, so photos from {{count}} older parking records were removed to make space.',
    )
    for (const key of KEYS) expect(String(at(en, key))).not.toMatch(/sign in/i)
  })
})
