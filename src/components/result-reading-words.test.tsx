// @vitest-environment happy-dom
//
// The sign reader's own words on the result screen, in an app set to Hindi
// (design audit F4, F23 and A11Y-06). The reader writes each group's scope
// in English from a fixed list, and the screen shows the arrow (hidden from
// screen readers) and the words in the app's language; a scope off the list
// stays as written, marked as English. A lone "Whole sign" group has no
// heading. The chips and the permit card's quote are the sign's words,
// marked as English, with the accessible parking symbol as an icon whose
// name a screen reader hears in Hindi. The reader's own sentences (the side
// question and its options, the notes and the heads-up), which now come in
// the app's language, show with the app's punctuation: no em-dashes (F24),
// and no lang of their own.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ObservationGroup, ParkingRules, RuleVariant, SavedPermit } from '../types'
import Clarify from './Clarify'
import Icon from './Icon'
import NoReadableSign from './NoReadableSign'
import ParkingResult from './ParkingResult'

vi.mock('../lib/feedback', () => ({ submitFeedback: vi.fn() }))

const PHOTO = 'data:image/jpeg;base64,' + btoa('scan-photo')

function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P Mon-Fri 8am-6pm',
    observations: [{ scope: 'Whole sign', items: ['2P'] }],
    can_park_now: true,
    until: new Date(Date.now() + 90 * 60_000).toISOString(),
    duration_minutes: 90,
    confidence: 'high',
    requires_ticket: false,
    payment_methods: null,
    requires_disabled_permit: false,
    is_permit_zone: false,
    permit_area: null,
    is_area_sign: false,
    permit_exception: [],
    recurring_restrictions: [],
    next_transition: null,
    clarification: null,
    ...over,
  }
}

function show(result: ParkingRules, permits: SavedPermit[] = []) {
  return render(
    <ParkingResult
      result={result}
      signPhoto={PHOTO}
      coords={{ lat: -37.8136, lng: 144.9631 }}
      onScanAnother={vi.fn()}
      onLogSession={vi.fn()}
      onRetake={vi.fn()}
      permits={permits}
    />,
  )
}

/** The "On the sign" card's group headings. */
const headings = () => screen.queryAllByRole('heading', { level: 4 })
/** The "On the sign" card's chips. */
const chips = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>('ul.flex-wrap > li'))
/** The path data of Icon's accessible parking symbol. */
const symbolPaths = () => {
  const { container } = render(<Icon name="accessible" />)
  const paths = Array.from(container.querySelectorAll('path'), (p) => p.getAttribute('d'))
  cleanup()
  return paths
}
const pathsIn = (el: Element) => Array.from(el.querySelectorAll('path'), (p) => p.getAttribute('d'))

const ACCESSIBLE: SavedPermit = { id: 'p-acc', type: 'accessible', state: 'VIC', area: null, expires_on: null }

/** A recorded accessible bay reading (e2e ef-accessible-bay-permits), parking allowed for permit holders. */
function accessibleBay(): ParkingRules {
  return answer({
    rules: 'Accessible parking only at all times',
    observations: [{ scope: '\u2194 Both directions', items: ['[accessible parking symbol] ONLY', 'AT ALL TIMES'] }],
    until: null,
    duration_minutes: null,
    requires_disabled_permit: true,
    permit_exception: [{ applies: true, permit_type: 'accessible', text: '[accessible parking symbol] ONLY AT ALL TIMES' }],
  })
}

beforeAll(async () => {
  await i18n.changeLanguage('hi')
})
afterEach(() => cleanup())
afterAll(async () => {
  await i18n.changeLanguage('en')
})

describe('the scope headings, in Hindi (audit F4)', () => {
  it("show the list's arrow, hidden from screen readers, then the words in Hindi", () => {
    const groups: ObservationGroup[] = [
      { scope: '\u2194 Both directions', items: ['PERMIT ZONE', 'Sat\u2013Sun 8am\u201311pm'] },
      { scope: '\u2190 Left arrow', items: ['1/4P'] },
      { scope: '\u2192 Right arrow', items: ['2P'] },
      { scope: 'Whole sign', items: ['No stopping'] },
      { scope: 'Bay 12', items: ['Loading zone'] },
    ]
    show(answer({ observations: groups }))
    const shown = headings()
    expect(shown.map((h) => h.textContent)).toEqual([
      `\u2194 ${i18n.t('result.scope.both')}`,
      `\u2190 ${i18n.t('result.scope.left')}`,
      `\u2192 ${i18n.t('result.scope.right')}`,
      i18n.t('result.scope.wholeSign'),
      i18n.t('result.scope.bay', { number: '12' }),
    ])
    // Hindi words, not the reader's English.
    expect(i18n.t('result.scope.left')).toBe('\u092C\u093E\u092F\u093E\u0901 \u0924\u0940\u0930')
    expect(shown[1].textContent).not.toMatch(/Left arrow/)
    // The arrow is drawn but not read out: a screen reader hears only the words.
    const arrow = shown[1].querySelector('[aria-hidden="true"]')
    expect(arrow?.textContent?.trim()).toBe('\u2190')
    expect(shown[1].querySelector('[lang]')).toBeNull()
    // The heading for a bay names its number.
    expect(shown[4].textContent).toContain('12')
  })

  it('a lone "Whole sign" group has no heading, whatever its case', () => {
    show(answer({ observations: [{ scope: 'Whole sign', items: ['2P'] }] }))
    expect(headings()).toEqual([])
    cleanup()
    show(answer({ observations: [{ scope: 'WHOLE SIGN', items: ['2P'] }] }))
    expect(headings()).toEqual([])
  })

  it('a scope off the list is shown as the reader wrote it, marked as English', () => {
    show(answer({ observations: [{ scope: 'Top plate', items: ['2P'] }] }))
    const [heading] = headings()
    expect(heading.textContent).toBe('Top plate')
    expect(within(heading).getByText('Top plate').getAttribute('lang')).toBe('en')
  })
})

describe('the sign\'s words, in Hindi (audit F23 and A11Y-06)', () => {
  it('every chip is marked as English, the words as the reader wrote them', () => {
    const { container } = show(answer({ observations: [{ scope: '\u2192 Right arrow', items: ['2P', 'Mon\u2013Fri 8am\u20136pm'] }] }))
    const shown = chips(container)
    expect(shown.map((li) => li.textContent)).toEqual(['2P', 'Mon\u2013Fri 8am\u20136pm'])
    for (const li of shown) expect(li.firstElementChild?.getAttribute('lang')).toBe('en')
  })

  it('the accessible parking symbol is an icon with its name in Hindi, in the chips and the permit card, never the bracketed words', () => {
    const symbol = symbolPaths()
    const { container } = show(accessibleBay(), [ACCESSIBLE])
    const name = i18n.t('result.symbol.accessible')
    expect(name).toBe('\u0938\u0941\u0932\u092D \u092A\u093E\u0930\u094D\u0915\u093F\u0902\u0917 \u0915\u093E \u091A\u093F\u0939\u094D\u0928')

    const [first, second] = chips(container)
    expect(first.firstElementChild?.getAttribute('lang')).toBe('en')
    expect(pathsIn(first)).toEqual(symbol)
    expect(first.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    // The name a screen reader hears, in the app's language inside the English words.
    const hidden = within(first).getByText(name)
    expect(hidden.className).toContain('sr-only')
    expect(hidden.getAttribute('lang')).toBe('hi')
    expect(first.textContent).toBe(`${name} ONLY`)
    expect(second.textContent).toBe('AT ALL TIMES')

    // The "With your permit" card quotes the sign the same way.
    const quote = container.querySelector('blockquote')!
    expect(quote.firstElementChild?.getAttribute('lang')).toBe('en')
    expect(pathsIn(quote)).toEqual(symbol)
    expect(quote.textContent).toBe(`${name} ONLY AT ALL TIMES`)

    expect(container.textContent).not.toMatch(/\[accessible parking symbol\]/i)
  })

  it('other bracketed words lose their brackets', () => {
    const { container } = show(answer({ observations: [{ scope: 'Whole sign', items: ['[tow truck symbol] TOW AWAY'] }] }))
    expect(chips(container).map((li) => li.textContent)).toEqual(['tow truck symbol TOW AWAY'])
  })

  it("the answer card's accessible bay headline draws the same symbol, from Icon, and nothing else draws it inline", () => {
    const symbol = symbolPaths()
    show(accessibleBay(), [ACCESSIBLE])
    const card = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
    const circle = card.querySelector('.w-20.h-20')!
    const svg = circle.querySelector('svg')!
    expect(pathsIn(svg)).toEqual(symbol)
    expect(svg.getAttribute('class')).toContain('w-12')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
  })
})

/** U+2014, built here so the strings read plainly. */
const EM = String.fromCharCode(0x2014)
/** Hindi words the reader might write: "bottom plate faded", "time not visible", "limit ends", "then free parking". */
const HI = {
  plateFaded: '\u0928\u0940\u091A\u0947 \u0915\u0940 \u092A\u094D\u0932\u0947\u091F \u092B\u0940\u0915\u0940 \u0939\u0948',
  timeHidden: '\u0938\u092E\u092F \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u093E',
  limitEnds: '2P \u0938\u0940\u092E\u093E \u0916\u093C\u0924\u094D\u092E',
  thenFree: '\u092B\u093F\u0930 \u092E\u0941\u092B\u093C\u094D\u0924 \u092A\u093E\u0930\u094D\u0915\u093F\u0902\u0917',
  left: '\u092C\u093E\u092F\u093E\u0901 \u0924\u0930\u092B\u093C',
  right: '\u0926\u093E\u092F\u093E\u0901 \u0924\u0930\u092B\u093C',
  where: '\u0906\u092A\u0928\u0947 \u0915\u093F\u0938 \u0924\u0930\u092B\u093C \u092A\u093E\u0930\u094D\u0915 \u0915\u093F\u092F\u093E \u0939\u0948',
}

function side(label: string): RuleVariant {
  return { label, rules: '2P', observations: [{ scope: '\u2192 Right arrow', items: ['2P'] }], can_park_now: true, until: null, duration_minutes: null }
}

describe("the reader's own sentences, in Hindi (audit F24)", () => {
  it('the unclear-sign notes, the heads-up and the side chip on the result screen have no em-dash', () => {
    const { container } = show(
      answer({
        sign_status: 'partially_obscured',
        sign_issues: [`${HI.plateFaded} ${EM} ${HI.timeHidden}`],
        next_transition: { when: new Date(Date.now() + 60 * 60_000).toISOString(), change: `${HI.limitEnds} ${EM} ${HI.thenFree}` },
        chosen_label: `${HI.right} ${EM} 2P`,
      }),
    )
    // The card says why the reading is unsure, so the banner's notes go under its hidden heading, not the title.
    const banner = screen.getByRole('region', { name: i18n.t('unclearSign.notesLabel') })
    expect(within(banner).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${HI.plateFaded}, ${HI.timeHidden}`])
    expect(screen.getByText(`${HI.limitEnds}, ${HI.thenFree}`)).toBeTruthy()
    expect(screen.getByText(`${HI.right}, 2P`)).toBeTruthy()
    expect(container.textContent).not.toContain(EM)
    // In the app's language now: they carry no lang of their own, only the page's.
    expect(screen.getByText(`${HI.limitEnds}, ${HI.thenFree}`).closest('[lang]')).toBe(document.documentElement)
    expect(document.documentElement.lang).toBe('hi')
  })

  it('the side question and its options have no em-dash, and the option picked is the reader\'s own', () => {
    const onPick = vi.fn()
    const options = [side(`${HI.left} ${EM} 1/4P`), side(HI.right)]
    const { container } = render(
      <Clarify signPhoto={PHOTO} clarification={{ question: `${HI.where} ${EM} ?`, options }} onPick={onPick} onCancel={vi.fn()} />,
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`${HI.where}?`)
    fireEvent.click(screen.getByRole('button', { name: `${HI.left}, 1/4P` }))
    expect(onPick).toHaveBeenCalledWith(options[0])
    expect(screen.getByRole('button', { name: HI.right })).toBeTruthy()
    expect(container.textContent).not.toContain(EM)
  })

  it('the no-readable-sign notes have no em-dash', () => {
    const { container } = render(
      <NoReadableSign
        result={answer({ sign_status: 'missing', sign_issues: [`${HI.plateFaded} ${EM} ${HI.timeHidden}`], can_park_now: false, rules: '', observations: [] })}
        signPhoto={PHOTO}
        onRetake={vi.fn()}
        onLogWithoutSign={vi.fn()}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([`${HI.plateFaded}, ${HI.timeHidden}`])
    expect(container.textContent).not.toContain(EM)
  })
})
