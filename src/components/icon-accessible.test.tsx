// @vitest-environment happy-dom
//
// The accessible parking symbol (Icon name="accessible"). Since design audit
// F23 it stands in for the words "[accessible parking symbol]" in a sign's
// words and heads the accessible bay's answer card, so sighted drivers have
// to recognise it. The UI review of the audit fixes found the first drawing
// had no wheel and read as a person on a chair: the International Symbol of
// Access is a person seated in a wheelchair with a large wheel under them.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import Icon from './Icon'

afterEach(cleanup)

/** The arcs in a path's data, as [rx, ry] in the icon's 24-unit grid. */
function arcRadii(d: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of d.matchAll(/[aA]\s*([\d.]+)[\s,]+([\d.]+)/g)) out.push([Number(m[1]), Number(m[2])])
  return out
}

describe('the accessible parking symbol', () => {
  it('has a wheel: an arc of radius 5 or more, most of a circle, under a head', () => {
    const { container } = render(<Icon name="accessible" />)
    const paths = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '')
    const wheel = paths.flatMap(arcRadii).filter(([rx, ry]) => rx >= 5 && ry >= 5)
    expect(wheel.length).toBe(1)
    // Large-arc flag set: the wheel is more than half a circle, open where the body meets it.
    expect(paths.some((d) => /[aA]\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+[\s,]+1[\s,]+[01]/.test(d))).toBe(true)
    // The head, filled.
    const head = container.querySelector('circle')
    expect(head?.getAttribute('fill')).toBe('currentColor')
  })

  it('keeps its own stroke whatever a caller passes, and stays hidden from screen readers', () => {
    const { container } = render(<Icon name="accessible" strokeWidth={1} />)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('g')?.getAttribute('stroke-width')).toBe('2.3')
  })
})
