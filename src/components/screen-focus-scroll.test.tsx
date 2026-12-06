// @vitest-environment happy-dom
//
// Two screens move focus to their heading when they mount, for a screen
// reader (R2-A51). App's scroll memory (lib/use-screen-scroll.ts) sets where
// the page is first, in a layout effect, and these focus calls come after,
// in passive effects: without preventScroll a real browser would scroll the
// heading into view and undo it (Cancel from the logger back to a result
// scrolled to Log this park would land near the top). happy-dom's focus()
// never scrolls, so the test checks the call itself.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ParkingRules } from '../types'
import NoReadableSign from './NoReadableSign'
import ParkingResult from './ParkingResult'

const RESULT: ParkingRules = {
  rules: '2P Mon-Fri 8am-6pm',
  observations: [{ scope: 'Whole sign', items: ['2P'] }],
  can_park_now: true,
  until: null,
  duration_minutes: 120,
  confidence: 'high',
  clarification: null,
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Every focus() call on mount, with its options, by element. */
function spyFocus() {
  const calls: Array<{ el: HTMLElement; options: FocusOptions | undefined }> = []
  const real = HTMLElement.prototype.focus
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
    calls.push({ el: this, options })
    real.call(this, options)
  })
  return calls
}

describe('[R2-A51] mount-time focus leaves the scroll to App', () => {
  it('the result focuses its verdict without scrolling', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
    const calls = spyFocus()
    render(
      <ParkingResult
        result={RESULT}
        signPhoto="data:image/jpeg;base64,AAAA"
        coords={null}
        onScanAnother={vi.fn()}
        onLogSession={vi.fn()}
        onRetake={vi.fn()}
      />,
    )
    const verdict = document.activeElement as HTMLElement
    expect(verdict.tagName).toMatch(/^H[1-3]$/)
    const mine = calls.filter((c) => c.el === verdict)
    expect(mine.length).toBeGreaterThan(0)
    for (const call of mine) expect(call.options).toEqual({ preventScroll: true })
    vi.unstubAllGlobals()
  })

  it('"No readable parking sign" focuses its heading without scrolling', () => {
    const calls = spyFocus()
    render(
      <NoReadableSign
        result={{ ...RESULT, sign_status: 'missing', sign_issues: [], rules: '', can_park_now: false }}
        signPhoto="data:image/jpeg;base64,AAAA"
        onRetake={vi.fn()}
        onLogWithoutSign={vi.fn()}
        onBack={vi.fn()}
      />,
    )
    const heading = screen.getByRole('heading', { level: 2, name: 'No readable parking sign' })
    expect(document.activeElement).toBe(heading)
    const mine = calls.filter((c) => c.el === heading)
    expect(mine.length).toBeGreaterThan(0)
    for (const call of mine) expect(call.options).toEqual({ preventScroll: true })
  })
})
