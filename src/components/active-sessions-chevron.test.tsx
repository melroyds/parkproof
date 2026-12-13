// @vitest-environment happy-dom
//
// Every row of "Currently parked" (the active records list) opens its record,
// so it ends with Icon's chevron turned to point right, as a workday stop's
// row does. It used to end with the tick turned 45 degrees, which draws an
// L-shaped corner, not an arrow (Android emulator run, 13 Dec 2026).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import i18n from '../lib/i18n'
import type { ParkingSession } from '../types'
import ActiveSessionsList from './ActiveSessionsList'
import Icon, { type IconName } from './Icon'

const at = (minutesFromNow: number) => new Date(Date.now() + minutesFromNow * 60_000).toISOString()

function record(over: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-live',
    arrived_at: at(-30),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: at(90),
    confidence: 'high',
    ...over,
  }
}

/** One record for each kind of row: a live countdown, one past its time, and a no-sign record. */
const records = () => [
  record(),
  record({
    id: 'rec-expired',
    arrived_at: at(-150),
    expires_at: at(-30),
    location: { lat: -37.81, lng: 144.96, address: '9 Queen St, Melbourne VIC' },
  }),
  record({ id: 'rec-no-sign', rules: '', expires_at: null, confidence: 'low', no_sign: true, location: null }),
]

/** The `d` of every path an element draws, in order. */
const pathsOf = (el: Element) => Array.from(el.querySelectorAll('path'), (p) => p.getAttribute('d'))

/** What Icon draws for `name`, rendered off the page. */
function iconPaths(name: IconName) {
  const { container } = render(<Icon name={name} />, { container: document.createElement('div') })
  const paths = pathsOf(container)
  expect(paths.length).toBeGreaterThan(0)
  return paths
}

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/)

function renderRows() {
  render(<ActiveSessionsList sessions={records()} onBack={() => {}} onOpen={() => {}} />)
  const rows = screen.getAllByRole('listitem')
  expect(rows).toHaveLength(3)
  return rows
}

/** The icon a row ends with: its last svg, which is also the last thing in its line. */
function trailingIcon(row: HTMLElement) {
  const icons = row.querySelectorAll('svg')
  const icon = icons[icons.length - 1]
  expect(icon).toBeTruthy()
  expect(icon.parentElement?.lastElementChild).toBe(icon)
  return icon
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

afterEach(() => {
  cleanup()
})

describe('Currently parked: the icon each row ends with', () => {
  it("is Icon's chevron, at the old size and colour, hidden from screen readers", () => {
    const chevron = iconPaths('chevron')
    for (const row of renderRows()) {
      const icon = trailingIcon(row)
      expect(pathsOf(icon)).toEqual(chevron)
      expect(classesOf(icon)).toEqual(expect.arrayContaining(['w-4', 'h-4', 'text-ink-600', 'shrink-0']))
      expect(icon.getAttribute('aria-hidden')).toBe('true')
    }
  })

  it('is turned to point right: -rotate-90 and no other rotation', () => {
    // Icon's chevron points down; a quarter turn back points it right.
    expect(
      iconPaths('chevron'),
      "Icon's chevron is drawn pointing down, which -rotate-90 turns to the right. Redrawn? Check this row's rotation.",
    ).toEqual(['m6 9.5 6 6 6-6'])
    for (const row of renderRows()) {
      const rotations = classesOf(trailingIcon(row)).filter((c) => c.includes('rotate'))
      expect(rotations).toEqual(['-rotate-90'])
    }
  })
})
