// @vitest-environment node
//
// The answer card's strings (design audit F1, F2 and F6), written by
// scripts/_i18n_inject_audit_answers.mjs (the last script in the i18n
// inject order). Every locale carries the script's text, so running it
// again changes nothing and a hand edit shows up here. The label that
// replaces "Standard answer" is a label (no full stop); the accessible
// headline uses each locale's own accessible permit term, and the area
// headline says "Permit Area 25" the way the permit zone's own heading does.
// The line after No to a permit's question no longer points at a "standard
// answer" the screen doesn't show.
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
  ACCESSIBLE_TERM: Record<string, string>
  PERMIT_AREA_TERM: Record<string, string>
  ENDS_IN_FULL_STOP: RegExp
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_audit_answers.mjs' as string)) as InjectScript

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

const ANSWER_KEYS = [
  'result.answer.accessibleOnly',
  'result.answer.checkEndTime',
  'result.answer.checkSign',
  'result.answer.noPermitDontPark',
  'result.answer.payToPark',
  'result.answer.permitAreaOnly',
  'result.answer.permitHoldersOnly',
  'result.answer.probably',
  'result.answer.probablyUntil',
  'result.answer.reasonLowConfidence',
  'result.answer.withoutPermit',
]

describe('the answer card strings', () => {
  it('the script writes all 9 locales, the 11 answer keys and the one rewrite, and removes nothing', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS).sort()).toEqual(ANSWER_KEYS)
    expect(Object.keys(script.REWRITES)).toEqual(['result.permit.noStandardApplies'])
    expect(script.REMOVED).toEqual([])
  })

  it('marks the lines that say who may park as legal (docs/legal-review-queue.md)', () => {
    expect([...script.LEGAL].sort()).toEqual([
      'result.answer.accessibleOnly',
      'result.answer.noPermitDontPark',
      'result.answer.permitAreaOnly',
      'result.answer.permitHoldersOnly',
      'result.answer.withoutPermit',
      'result.permit.noStandardApplies',
    ])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries({ ...script.ADDITIONS, ...script.REWRITES })) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: the label has no full stop, and the headlines use the screen\'s own terms', (locale) => {
    const label = at(LOCALES[locale], 'result.answer.withoutPermit') as string
    expect(label).not.toMatch(script.ENDS_IN_FULL_STOP)
    const accessible = (at(LOCALES[locale], 'result.answer.accessibleOnly') as string).toLowerCase()
    expect(accessible).toContain(script.ACCESSIBLE_TERM[locale].toLowerCase())
    const area = script.PERMIT_AREA_TERM[locale]
    expect(at(LOCALES[locale], 'result.answer.permitAreaOnly')).toContain(area)
    expect(at(LOCALES[locale], 'result.permitZone.headerWithArea')).toContain(area)
  })

  it.each(Object.keys(LOCALES))('%s: the time and the area stay as variables', (locale) => {
    expect(at(LOCALES[locale], 'result.answer.probablyUntil')).toContain('{{when}}')
    expect(at(LOCALES[locale], 'result.answer.permitAreaOnly')).toContain('{{area}}')
  })

  it('the en text', () => {
    expect(at(en, 'result.answer')).toEqual({
      accessibleOnly: 'Accessible permit holders only',
      permitHoldersOnly: 'Permit holders only',
      permitAreaOnly: 'Permit Area {{area}} holders only',
      noPermitDontPark: "Don't park here without a permit.",
      withoutPermit: 'Without a permit',
      payToPark: 'You can park if you pay',
      probably: 'You can probably park here',
      probablyUntil: 'Probably until {{when}}',
      checkEndTime: 'Check the end time on the sign before you leave the car.',
      checkSign: 'Check the sign before you leave the car.',
      reasonLowConfidence: "ParkProof isn't sure it read this sign right.",
    })
    // No "standard answer" left for the screen to point at.
    expect(at(en, 'result.permit.noStandardApplies')).toBe(
      "Then the permit can't be used for this park. Only the answer without a permit applies.",
    )
  })
})
