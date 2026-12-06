// @vitest-environment node
//
// The Android install hint's strings, written by
// scripts/_i18n_inject_android_install.mjs (the last script in the i18n
// inject order). Every locale carries the script's text, so running it
// again changes nothing and a hand edit shows up here. Each locale's body
// says what to install (ParkProof) and names no browser: it is the same for
// every Android browser that makes no offer, and Samsung Internet never
// shows it.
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
  BROWSER_NAME: RegExp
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

  it.each(Object.keys(LOCALES))('%s: the body says ParkProof and names no browser', (locale) => {
    const body = at(LOCALES[locale], 'installPrompt.androidBody')
    expect(typeof body).toBe('string')
    expect(body).toContain('ParkProof')
    expect(body).not.toMatch(script.BROWSER_NAME)
    expect(body).not.toMatch(/\b(Chrome|Firefox|Samsung|Edge|Opera)\b/)
  })

  it('the en body points at the menu and the option, not at an item name', () => {
    expect(at(en, 'installPrompt.androidBody')).toBe(
      "Open your browser's menu (usually the three dots), then tap the option to install ParkProof or add it to your home screen. In some browsers it's under More.",
    )
  })
})
