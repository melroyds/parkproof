// @vitest-environment node
//
// The guidance line on every PDF of a record ("You can park. Move by ..."),
// written by scripts/_i18n_inject_pdf_free_to_park.mjs (after pdf_windows
// in the i18n inject order). It means parking is allowed, never that it costs
// nothing: English said "Free to park", which reads both ways, and from 22
// May 2026 the Korean and Indonesian PDFs said "주차 무료" and "Bebas parkir",
// which read as free of charge, on a document meant for a dispute. Italian
// put "le" before {{when}}, which is a whole date and time. Every locale
// carries the script's text, so running it again changes nothing and a hand
// edit shows up here.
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
  REWRITES: Record<string, Record<string, string>>
  chargeProblems: (locale: string, text: string) => string[]
  whenProblems: (locale: string, text: string) => string[]
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_pdf_free_to_park.mjs' as string)) as InjectScript

const LOCALES: Record<string, { pdf: { evidence: { guidanceFree: string; guidanceFreeNoExpiry: string } } }> = {
  en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa,
}

describe('the guidance line on the evidence PDF ("You can park", once "Free to park")', () => {
  it('the script writes both keys in all 9 locales', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.REWRITES).sort()).toEqual(['pdf.evidence.guidanceFree', 'pdf.evidence.guidanceFreeNoExpiry'])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    const { guidanceFree, guidanceFreeNoExpiry } = LOCALES[locale].pdf.evidence
    expect(guidanceFree).toBe(script.REWRITES['pdf.evidence.guidanceFree'][locale])
    expect(guidanceFreeNoExpiry).toBe(script.REWRITES['pdf.evidence.guidanceFreeNoExpiry'][locale])
  })

  it.each(Object.keys(LOCALES))('%s says parking is allowed, not that it costs nothing', (locale) => {
    const { guidanceFree, guidanceFreeNoExpiry } = LOCALES[locale].pdf.evidence
    expect(script.chargeProblems(locale, guidanceFree)).toEqual([])
    expect(script.chargeProblems(locale, guidanceFreeNoExpiry)).toEqual([])
  })

  it('English says "You can park", the answer screen\'s own words, with no "free" in it', () => {
    expect(en.pdf.evidence.guidanceFree).toBe('You can park. Move by {{when}}.')
    expect(en.pdf.evidence.guidanceFreeNoExpiry).toBe('You can park. No expiry shown on the sign.')
    expect(en.result.canPark.startsWith('You can park')).toBe(true)
    expect(`${en.pdf.evidence.guidanceFree} ${en.pdf.evidence.guidanceFreeNoExpiry}`).not.toMatch(/free/i)
  })

  it('Italian puts no article before {{when}}, which is a whole date and time', () => {
    expect(it_.pdf.evidence.guidanceFree).toBe("Parcheggio consentito. Sposta l'auto entro {{when}}.")
    for (const locale of Object.keys(LOCALES)) {
      expect(script.whenProblems(locale, LOCALES[locale].pdf.evidence.guidanceFree), locale).toEqual([])
    }
    // The words it replaced, and the other articles that fit only an hour or a date.
    expect(script.whenProblems('it', "Parcheggio consentito. Sposta l'auto entro le {{when}}.")).toEqual([
      'puts an article before {{when}}, a whole date and time (le {{when}})',
    ])
    for (const text of ["Sposta l'auto alle {{when}}.", "Sposta l'auto entro il {{when}}.", "Entro l'{{when}}."]) {
      expect(script.whenProblems('it', text), text).toHaveLength(1)
    }
    // Greek puts τις before dates and hours alike, so its line keeps it.
    expect(el.pdf.evidence.guidanceFree).toContain('έως τις {{when}}')
    expect(script.whenProblems('el', el.pdf.evidence.guidanceFree)).toEqual([])
  })

  it('Korean uses its screen\'s own words for "you can park", and Indonesian says parking is allowed', () => {
    expect(ko.pdf.evidence.guidanceFree.startsWith('주차 가능.')).toBe(true)
    expect(ko.result.canPark).toContain('주차 가능')
    expect(id.pdf.evidence.guidanceFree.startsWith('Boleh parkir.')).toBe(true)
  })

  it('that check also catches the usual ways of saying free parking, in any Unicode form', () => {
    const probes: [string, string][] = [
      ['it', 'Parcheggio libero.'],
      ['el', 'Ελεύθερη στάθμευση.'],
      ['ko', '공짜 주차.'],
      ['ko', '주차 무료.'.normalize('NFD')],
      ['zh-CN', '停车不收费。'],
      ['id', 'Parkir tanpa biaya.'],
      ['vi', 'Miễn phí đỗ xe.'.normalize('NFD')],
      // The precomposed nukta letter, which NFC splits into the form the list uses.
      ['hi', 'मु\u095E\u094Dत पार्किंग।'],
      ['pa', 'ਪਾਰਕਿੰਗ ਫ੍ਰੀ ਹੈ।'],
      ['en', 'Free parking. Move by {{when}}.'],
      ['en', 'Parking here is complimentary.'],
      ['it', 'La sosta è libera.'],
      ['it', 'Puoi parcheggiare senza pagare.'.normalize('NFD')],
    ]
    for (const [locale, text] of probes) expect(script.chargeProblems(locale, text), `${locale}: ${text}`).toHaveLength(1)
  })

  it('that check catches the words these replaced', () => {
    expect(script.chargeProblems('en', 'Free to park. Move by {{when}}.')).toEqual(['reads as "free of charge" (Free)'])
    expect(script.chargeProblems('en', 'Free to park. No expiry shown on the sign.')).toEqual(['reads as "free of charge" (Free)'])
    expect(script.chargeProblems('ko', '주차 무료. {{when}}까지 이동.')).toEqual(['reads as "free of charge" (무료)'])
    expect(script.chargeProblems('id', 'Bebas parkir. Tidak ada waktu berakhir di rambu.')).toEqual([
      'reads as "free of charge" (Bebas)',
    ])
  })
})
