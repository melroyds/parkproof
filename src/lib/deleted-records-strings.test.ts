// @vitest-environment node
//
// The privacy policy's sentence on what a deleted record leaves behind
// (XDEL-1), written by scripts/_i18n_inject_deleted_records.mjs (last in the
// i18n inject order). Every locale carries the script's text, so running it
// again changes nothing and a hand edit shows up here. The sentence is for a
// lawyer to read, and its en text says what is kept, why and until when,
// and claims no more than the app does: "can remove", because a device
// signed out or on an older app version keeps its copy.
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
const script = (await import('../../scripts/_i18n_inject_deleted_records.mjs' as string)) as InjectScript

const LOCALES: Record<string, unknown> = { en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa }
const KEY = 'privacy.rightsDeletedRecords'

/** The string at a dotted path, or undefined. */
function at(root: unknown, path: string): unknown {
  let node = root
  for (const p of path.split('.')) {
    if (node && typeof node === 'object' && Object.hasOwn(node, p)) node = (node as Record<string, unknown>)[p]
    else return undefined
  }
  return node
}

describe("the privacy policy's sentence on deleted records", () => {
  it('the script writes all 9 locales, and only the one key the policy reads', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS)).toEqual([KEY])
    expect(script.REWRITES).toEqual({})
    expect(script.REMOVED).toEqual([])
  })

  it('is for a lawyer: it goes in docs/legal-review-queue.md', () => {
    expect([...script.LEGAL]).toEqual([KEY])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    expect(at(LOCALES[locale], KEY)).toBe(script.ADDITIONS[KEY][locale])
  })

  it.each(Object.keys(LOCALES))('%s: plain text, no em-dash, no number', (locale) => {
    const s = String(at(LOCALES[locale], KEY))
    expect(s).not.toContain(String.fromCharCode(0x2014))
    expect(s).not.toMatch(/\{\{|<[a-zA-Z/]/)
    expect(s).not.toMatch(/[0-9०-९੦-੯０-９]/)
    if (locale !== 'en') expect(s).not.toBe(at(en, KEY))
  })

  it('the en sentence says what is kept, why and until when, and promises no more than the app does', () => {
    expect(at(en, KEY)).toBe(
      'When you delete a record, we keep its random ID and when you deleted it, so your other devices signed in to your account can remove it as well. Deleting your account removes these.',
    )
  })
})
