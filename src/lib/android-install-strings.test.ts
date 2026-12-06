// @vitest-environment node
//
// The Android install hint's strings, written by
// scripts/_i18n_inject_android_install.mjs (the last script in the i18n
// inject order). Every locale carries the script's text, so running it
// again changes nothing and a hand edit shows up here. And each locale's
// hint names the browser's two menu items as its
// backupPrompt.homeScreenOther does, so the hint and the backup prompt
// never send a driver looking for different words.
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
  ADDITIONS: Record<string, Record<string, string>>
  MENU_ITEMS: Record<string, string[]>
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_android_install.mjs' as string)) as InjectScript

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

describe('the Android install hint strings', () => {
  it('the script writes all 9 locales, and the three keys the hint reads', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual([
      'installPrompt.androidBody',
      'installPrompt.androidDismiss',
      'installPrompt.androidTitle',
    ])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(script.ADDITIONS)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s names the same two menu items in the hint and the backup prompt', (locale) => {
    const items = script.MENU_ITEMS[locale]
    expect(items).toHaveLength(2)
    for (const item of items) {
      expect(at(LOCALES[locale], 'installPrompt.androidBody')).toContain(item)
      expect(at(LOCALES[locale], 'backupPrompt.homeScreenOther')).toContain(item)
    }
  })
})
