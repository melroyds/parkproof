// @vitest-environment node
//
// The design audit's F28 strings on PR #18, written by
// scripts/_i18n_inject_audit_leftovers.mjs (the last script in the i18n
// inject order). Every locale carries the script's text, so running it
// again changes nothing and a hand edit shows up here.
// - The accessible permit's question, asked from the holder's side, keeps
//   every condition the carer's question checked.
// - The accessible bay's warning without Victoria's fine: the Victorian line
//   with its middle sentence swapped, so it opens and ends as that line
//   does, with no amount and no state in any locale.
// Both are legal strings (docs/legal-review-queue.md, Permits).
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
import parkingResultSource from '../components/ParkingResult.tsx?raw'

interface InjectScript {
  LOCALES: string[]
  LEGAL: Set<string>
  ADDITIONS: Record<string, Record<string, string>>
  REWRITES: Record<string, Record<string, string>>
  REMOVED: string[]
  VICTORIA: Record<string, string>
  EN_CONDITIONS: string[]
  firstSentence: (s: string) => string
  lastSentence: (s: string) => string
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_audit_leftovers.mjs' as string)) as InjectScript

const LOCALES: Record<string, unknown> = { en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa }
const QUESTION = 'result.permit.accessibleHolderQuestion'
const NO_AMOUNT = 'result.permitRequired.copyNoAmount'
const VICTORIAN = 'result.permitRequired.copy'

/** The string at a dotted path, or undefined. */
function at(root: unknown, path: string): unknown {
  let node = root
  for (const p of path.split('.')) {
    if (node && typeof node === 'object' && Object.hasOwn(node, p)) node = (node as Record<string, unknown>)[p]
    else return undefined
  }
  return node
}

describe('the accessible permit strings (audit F28)', () => {
  it('the script writes all 9 locales, adds the two keys, both legal, and rewrites or removes nothing', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual([QUESTION, NO_AMOUNT])
    expect(script.REWRITES).toEqual({})
    expect(script.REMOVED).toEqual([])
    expect([...script.LEGAL].sort()).toEqual([QUESTION, NO_AMOUNT])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(script.ADDITIONS)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: the line outside Victoria has no amount and no state, and opens and ends as the Victorian one', (locale) => {
    const noAmount = at(LOCALES[locale], NO_AMOUNT) as string
    const victorian = at(LOCALES[locale], VICTORIAN) as string
    expect(noAmount).not.toMatch(/[0-9$]/)
    expect(noAmount).not.toContain(script.VICTORIA[locale])
    expect(victorian).toContain(script.VICTORIA[locale])
    expect(victorian).toContain('$400')
    expect(script.firstSentence(noAmount)).toBe(script.firstSentence(victorian))
    expect(script.lastSentence(noAmount)).toBe(script.lastSentence(victorian))
    expect(noAmount).not.toBe(victorian)
  })

  it("the en question keeps the carer's question's conditions, from the holder's side", () => {
    const question = at(en, QUESTION) as string
    expect(question).toBe('The permit holder (me, or someone in the car with me) is getting out here, and the permit is displayed.')
    const old = at(en, 'result.permit.accessibleQuestion') as string
    // The conditions the script checks are the old question's own words.
    for (const words of script.EN_CONDITIONS) {
      expect(question, words).toContain(words)
      expect(old, words).toContain(words)
    }
    // A holder who drives can say Yes: the holder may be the one answering.
    expect(question).toMatch(/\(me, or /)
  })

  it('the en line outside Victoria', () => {
    expect(at(en, NO_AMOUNT)).toBe(
      "Parking here without a valid accessible parking permit clearly displayed is an offence. You can be fined, and the bay is reserved for people who need it. If you don't have one, scan a different spot.",
    )
  })

  it('the result screen asks the new question and picks the fine line by the parking state', () => {
    expect(parkingResultSource).toContain(`t('${QUESTION}')`)
    expect(parkingResultSource).not.toContain("t('result.permit.accessibleQuestion')")
    expect(parkingResultSource).toMatch(
      /parkingState === 'VIC' \? t\('result\.permitRequired\.copy'\) : t\('result\.permitRequired\.copyNoAmount'\)/,
    )
  })
})
