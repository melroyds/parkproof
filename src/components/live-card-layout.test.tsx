// @vitest-environment happy-dom
//
// Home's live card (design audit, December 2026).
//
// A11Y-17: the live dot pinged for as long as the car was parked.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ParkingSession } from '../types'
import ActiveSessionCard from './ActiveSessionCard'
import workdayCardSource from './WorkdayCard.tsx?raw'

vi.mock('../lib/use-session-photo', () => ({ useSessionPhoto: () => ({ status: 'missing' }) }))

const record: ParkingSession = {
  id: 'rec-layout',
  arrived_at: new Date(Date.now() - 600_000).toISOString(),
  location: { lat: -37.8136, lng: 144.9631, address: '123 Example Street, Melbourne VIC 3000' },
  sign_photo: null,
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  confidence: 'high',
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
afterEach(() => cleanup())

function renderCard() {
  const handlers = { onOpen: vi.fn(), onShowMore: vi.fn(), onShare: vi.fn(), onEndSession: vi.fn() }
  render(<ActiveSessionCard session={record} extraCount={1} {...handlers} />)
  const cardAriaStart = i18n.t('active.cardAria').split('{{')[0]
  return {
    ...handlers,
    open: screen.getByRole('button', { name: new RegExp(`^${cardAriaStart}`) }),
    share: screen.getByRole('button', { name: i18n.t('share.action') }),
    more: screen.getByRole('button', { name: i18n.t('active.morePillAria', { count: 1 }) }),
  }
}

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

/** The ping animation of a class list: its duration in seconds, its iteration count, and whether it waits for motion-safe. */
function pingOf(classes: string[]): { seconds: number; count: number; motionSafe: boolean; others: string[] } {
  const ping = classes.filter((c) => c.includes('animate-[ping'))
  expect(ping, 'one ping animation').toHaveLength(1)
  const m = ping[0].match(/^((?:[\w-]+:)*)animate-\[ping_([\d.]+)s_[^\]]*?_([^_\]]+)\]$/)
  expect(m, `a ping class this test reads: ${ping[0]}`).not.toBeNull()
  return { seconds: Number(m![2]), count: Number(m![3]), motionSafe: m![1] === 'motion-safe:', others: classes.filter((c) => /^(?:[\w-]+:)*animate-/.test(c) && c !== ping[0]) }
}

describe("the live dot (audit A11Y-17)", () => {
  it('pings three times as the card appears, under five seconds in all, then stays still, and never with reduced motion', () => {
    renderCard()
    const label = screen.getByText(i18n.t('active.currentlyParked'))
    const animated = [...label.querySelectorAll('span')].filter((s) => (s.getAttribute('class') ?? '').includes('animate-'))
    expect(animated).toHaveLength(1)
    const ping = pingOf(classesOf(animated[0]))
    // A finite count: "infinite" reads as NaN.
    expect(ping.count).toBe(3)
    // WCAG 2.2.2: motion that starts by itself and lasts over five seconds needs a way to stop it.
    expect(ping.seconds * ping.count).toBeLessThanOrEqual(5)
    expect(ping.motionSafe).toBe(true)
    expect(ping.others).toEqual([])
  })

  it("does the same on the workday card's dot", () => {
    const classes = [...workdayCardSource.matchAll(/className=\{?`([^`]*animate-\[ping[^`]*)`/g)].map((m) => m[1].split(/\s+/).filter(Boolean))
    expect(classes).toHaveLength(1)
    const ping = pingOf(classes[0])
    expect(ping.count).toBe(3)
    expect(ping.seconds * ping.count).toBeLessThanOrEqual(5)
    expect(ping.motionSafe).toBe(true)
  })
})
