// @vitest-environment node
//
// The line under the language button when a language can't be downloaded
// (design audit PERF-02: only English is in the main chunk now), written by
// scripts/_i18n_inject_perf_language.mjs (last in the i18n inject order).
// Every locale carries the script's text, so running it again changes
// nothing and a hand edit shows up here. It takes no value: the language on
// screen says it, whichever one was picked. Nothing in it is for a lawyer.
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
const script = (await import('../../scripts/_i18n_inject_perf_language.mjs' as string)) as InjectScript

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

describe('the line when a language does not download', () => {
  it('the script writes all 9 locales, and only the one key the language list reads', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS)).toEqual(['language.loadFailed'])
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

  it.each(Object.keys(LOCALES))('%s: one sentence to say it, one to say what to do, no value and no em-dash', (locale) => {
    const s = at(LOCALES[locale], 'language.loadFailed')
    expect(typeof s).toBe('string')
    expect(s).not.toContain('{{')
    expect(s).not.toContain(String.fromCharCode(0x2014))
  })

  it('the en line follows the reconnect line it is modelled on', () => {
    expect(at(en, 'language.loadFailed')).toBe("Couldn't load this language. Check your connection and try again.")
    expect(String(at(en, 'reminders.reconnect.failed'))).toMatch(/Check your connection and try again\.$/)
  })
})
