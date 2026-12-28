// @vitest-environment happy-dom
//
// Home's live card (design audit, December 2026).
//
// RESP-04: Share and "+N more" sat over the card's top right, absolutely
// placed, with a fixed padding on the heading for them. It was too little:
// with two records, the label ran under them (48 px at 320 px in English, 73
// in Italian) and a tap meant for the card could open Share. They now sit in
// the heading's own row, which wraps, and the button that opens the record
// is stretched under them, so a tap on the card's words still opens it.
//
// A11Y-17: the live dot pinged for as long as the car was parked.
//
// RESP-08: at 200% text the walk back link wouldn't wrap, the loading bar
// was a fixed 256 px, and the welcome screen's three tiles stayed side by
// side, 30 px wide, cutting their words off.
//
// Only a browser lays the card out: e2e/specs/layout.android.spec.ts
// measures it at 320 px, on a Pixel 7 and at 200%, in three languages.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ParkingSession } from '../types'
import ActiveSessionCard from './ActiveSessionCard'
import LoadingProgress from './LoadingProgress'
import LandingFeatures from './LandingFeatures'
import workdayCardSource from './WorkdayCard.tsx?raw'

vi.mock('../lib/use-session-photo', () => ({ useSessionPhoto: () => ({ status: 'missing' }) }))

const ADDRESS = '123 Example Street, Melbourne VIC 3000'
const record: ParkingSession = {
  id: 'rec-layout',
  arrived_at: new Date(Date.now() - 600_000).toISOString(),
  location: { lat: -37.8136, lng: 144.9631, address: ADDRESS },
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
const zOf = (el: Element) => Number(classesOf(el).find((c) => /^z-\d+$/.test(c))?.slice(2) ?? NaN)

describe('the live card with two records (audit RESP-04)', () => {
  it("puts Share and +N more in the heading's own row, which wraps, never over the heading", () => {
    const { share, more } = renderCard()
    const controls = share.parentElement!
    expect(more.parentElement).toBe(controls)
    // Not placed over the card any more, and nothing on the card is padded for them.
    expect(classesOf(controls)).not.toContain('absolute')
    const card = controls.closest('.gf-card-lg')!
    const padded = [card, ...card.querySelectorAll('*')].filter((el) => classesOf(el).some((c) => /^pr-\d+$/.test(c)))
    expect(padded.map((el) => el.outerHTML.slice(0, 80))).toEqual([])
    // The row holds the heading (the label and the address) and the two, and wraps them on a
    // narrow screen rather than squeezing the heading under them.
    const row = controls.parentElement!
    expect(classesOf(row)).toEqual(expect.arrayContaining(['flex', 'flex-wrap']))
    const heading = [...row.children].find((child) => child.contains(screen.getByText(ADDRESS)))
    expect(heading, 'the address is in a block of the same row').toBeDefined()
    expect(heading!.contains(screen.getByText(i18n.t('active.currentlyParked')))).toBe(true)
    // The heading block has a width it keeps before the two wrap under it, and the label wraps.
    expect(classesOf(heading!).some((c) => /^flex-\[1_1_[\d.]+rem\]$/.test(c))).toBe(true)
    const label = screen.getByText(i18n.t('active.currentlyParked'))
    expect(classesOf(label).filter((c) => /nowrap|truncate/.test(c))).toEqual([])
  })

  it('opens the record from a tap on its words, and Share and +N more keep their own taps', () => {
    const { open, share, more, onOpen, onShare, onShowMore } = renderCard()
    // No button inside a button: the open button holds neither.
    expect(open.contains(share) || open.contains(more)).toBe(false)
    fireEvent.click(share)
    expect(onShare).toHaveBeenCalledWith(record)
    fireEvent.click(more)
    expect(onShowMore).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(open)
    expect(onOpen).toHaveBeenCalledWith(record)
    // It is stretched over the heading and the countdown, under the two.
    expect(classesOf(open)).toContain('absolute')
    expect(classesOf(open).some((c) => /^-?inset-/.test(c))).toBe(true)
    expect(zOf(share.parentElement!)).toBeGreaterThan(zOf(open))
    expect(open.parentElement).toBe(share.parentElement!.parentElement)
  })

  it('reads as before: Share and +N more first, then the record, named by what its covered words say', () => {
    const { open, share, more } = renderCard()
    // Tab and a screen reader reach Share and +N more before the record, as before.
    expect(share.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(more.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The words under the button are read as its name, not again on their own.
    const name = open.getAttribute('aria-label') ?? ''
    expect(name).toContain(ADDRESS)
    for (const text of [ADDRESS, i18n.t('active.currentlyParked')]) {
      expect(screen.getByText(text).closest('[aria-hidden="true"]'), `"${text}" is hidden from screen readers`).not.toBeNull()
    }
    // Share and +N more are never hidden.
    expect(share.closest('[aria-hidden="true"]')).toBeNull()
    expect(more.closest('[aria-hidden="true"]')).toBeNull()
    // Each keeps a 44 px box of its own.
    for (const control of [share, more]) expect(classesOf(control)).toEqual(expect.arrayContaining(['min-h-[44px]', 'min-w-[44px]']))
  })

  it('lets the walk back row stack, and its link wrap, when the words beside it would get too narrow (RESP-08)', () => {
    renderCard()
    const link = screen.getByRole('link', { name: i18n.t('active.walkBackAria') })
    expect(classesOf(link).filter((c) => /nowrap/.test(c))).toEqual([])
    const row = link.parentElement!
    expect(classesOf(row)).toContain('flex-wrap')
    const words = [...row.children].find((child) => child !== link)!
    expect(classesOf(words).some((c) => /^flex-\[1_1_[\d.]+rem\]$/.test(c))).toBe(true)
  })
})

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

describe('the loading bar (audit RESP-08)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is as wide as the screen allows, up to 256 px, instead of a fixed 256 px', () => {
    render(<LoadingProgress />)
    const bar = screen.getByRole('progressbar')
    expect(classesOf(bar)).toEqual(expect.arrayContaining(['w-full', 'max-w-64']))
    expect(classesOf(bar).filter((c) => /^w-\d+$/.test(c))).toEqual([])
  })
})

describe('the welcome screen on a narrow screen (audit RESP-08)', () => {
  it('puts its three tiles one to a row, and the evidence callout\'s words under its seal, below 18.75em only', () => {
    render(<LandingFeatures onScanCta={() => {}} />)
    const tiles = screen.getByRole('heading', { name: i18n.t('landing.howItWorks.snapTitle') }).closest('.gf-card')!.parentElement!.parentElement!
    // One column, three from 18.75em (300 px at the usual text size, index.css's narrow screen) up.
    expect(classesOf(tiles)).toEqual(expect.arrayContaining(['grid', 'grid-cols-1', 'min-[18.75em]:grid-cols-3']))
    expect(classesOf(tiles).filter((c) => /^grid-cols-\d+$/.test(c))).toEqual(['grid-cols-1'])
    const words = screen.getByRole('heading', { name: i18n.t('landing.evidenceCallout.title') }).parentElement!
    expect(classesOf(words.parentElement!)).toContain('flex-wrap')
    expect(classesOf(words).some((c) => /^flex-\[1_1_[\d.]+rem\]$/.test(c))).toBe(true)
  })
})
