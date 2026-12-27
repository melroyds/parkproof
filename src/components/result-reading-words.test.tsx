// @vitest-environment happy-dom
//
// The sign reader's own words on the result screen, in an app set to Hindi
// (design audit F4). The reader writes each group's scope in English from a
// fixed list, and the screen shows the arrow (hidden from screen readers)
// and the words in the app's language; a scope off the list stays as
// written, marked as English. A lone "Whole sign" group has no heading.
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ObservationGroup, ParkingRules } from '../types'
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

function show(result: ParkingRules) {
  render(
    <ParkingResult
      result={result}
      signPhoto={PHOTO}
      coords={{ lat: -37.8136, lng: 144.9631 }}
      onScanAnother={vi.fn()}
      onLogSession={vi.fn()}
      onRetake={vi.fn()}
    />,
  )
}

/** The "On the sign" card's group headings. */
const headings = () => screen.queryAllByRole('heading', { level: 4 })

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
