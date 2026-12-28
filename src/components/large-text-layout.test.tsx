// @vitest-environment happy-dom
//
// 200% text or zoom: the max-[18.75em] query, which a phone's largest text
// meets, and so does a 390 px phone zoomed to a 195 px layout (review of 28
// Dec 2026).
//
// R3-01: Home's rows kept 45% of the row for the right-hand label and left
// the title 38 px, so RESP-08's narrow-screen word breaking split "History"
// over four lines ("Hi / st / or / y"), the labels were cut ("2 s…") and the
// header read "ParkPro / of". Each row now wraps, the title keeps at least
// 8rem, its side padding is smaller there, a label wraps instead of being
// cut ("2 αποθηκευμένες"), and the name drops under its mark a size smaller.
//
// V-M1: History's rows cut each record's date and address to a few letters
// beside a thumbnail twice the size. The thumbnail now goes above them and
// they wrap.
//
// R3-02: the answer card's p-8 left 166 px at 390 px, so its headline broke
// inside words and Italian "parcheggiar[e]" ran past the card's cut corner;
// the welcome title read "Parkin / g made". The card's padding halves (its
// condition blocks' margins with it, so they still meet its edges), a word
// too long for a line breaks inside the card (the blocks keep their own
// wrapping, since they never ran past it), and the headline (1.375rem,
// so "Accessible", Korean "가능합니다" and Indonesian "pemegang" fit a line)
// and the welcome title are a size smaller.
//
// Only a browser lays these out: e2e/specs/layout.android.spec.ts measures
// Home and History at 200%. These pin the classes that do it.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { saveSession } from '../lib/storage'
import type { ParkingRules, ParkingSession } from '../types'
import appSource from '../App.tsx?raw'
import HomeMenu from './HomeMenu'
import LandingFeatures from './LandingFeatures'
import ParkingResult from './ParkingResult'
import SessionHistory from './SessionHistory'

vi.mock('../lib/feedback', () => ({ submitFeedback: vi.fn() }))
vi.mock('../lib/use-session-photo', () => ({ useSessionPhoto: () => ({ status: 'missing' }) }))

const LARGE = 'max-[18.75em]:'
const classesOf = (el: Element | null | undefined) => (el?.getAttribute('class') ?? '').split(/\s+/)

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe("Home's rows (R3-01)", () => {
  it('wrap, keep the title at least 8rem, put a label that does not fit under it, and at 200% lose some side padding and wrap a label instead of cutting it', () => {
    render(
      <HomeMenu
        showHistory
        recordCount={2}
        onOpenHistory={vi.fn()}
        onOpenWeeklyReminders={vi.fn()}
        weeklyRemindersDetail="1 set"
        onOpenSettings={vi.fn()}
        syncAvailable
        accountEmail="driver@example.com"
      />,
    )
    const rows = [...document.querySelectorAll('nav > button')]
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(classesOf(row)).toEqual(
        expect.arrayContaining(['flex', 'flex-wrap', 'items-start', 'justify-between', 'gap-x-3', 'gap-y-1', 'px-5', `${LARGE}px-3`]),
      )
      const [column, label] = [...row.querySelectorAll(':scope > span')]
      expect(classesOf(column)).toEqual(expect.arrayContaining(['min-w-0', 'flex-[1_1_8rem]']))
      expect(classesOf(column)).not.toContain('flex-1')
      expect(classesOf(label)).toEqual(
        expect.arrayContaining(['shrink-0', 'ml-auto', 'max-w-full', 'truncate', `${LARGE}whitespace-normal`, `${LARGE}pr-0`]),
      )
      expect(classesOf(label).filter((c) => c.startsWith('max-w-'))).toEqual(['max-w-full'])
    }
  })

  it('the header puts "ParkProof" under its mark, a size smaller, with a live card and without', () => {
    const headers = [...appSource.matchAll(/<div className="([^"]*)">\s*<BrandMark[^>]*\/>\s*<h1 className="([^"]*)">\s*ParkProof/g)]
    expect(headers).toHaveLength(2)
    for (const [, row, title] of headers) {
      expect(row.split(' ')).toContain('flex-wrap')
      expect(title.split(' ')).toContain(`${LARGE}text-2xl`)
    }
  })
})

describe("History's rows (V-M1)", () => {
  it('put the thumbnail above the words, and the date and address wrap instead of being cut', () => {
    const record = (id: string, address: string): ParkingSession => ({
      id,
      arrived_at: '2026-12-28T03:04:00.000Z',
      location: { lat: -37.8136, lng: 144.9631, address },
      sign_photo: null,
      car_photo: null,
      rules: '2P',
      observations: [],
      expires_at: null,
      confidence: 'high',
    })
    saveSession(record('r1', '1 Example Street, Testville'))
    saveSession(record('r2', '2 Example Street, Testville'))
    render(<SessionHistory onBack={vi.fn()} onOpen={vi.fn()} />)
    for (const address of ['1 Example Street, Testville', '2 Example Street, Testville']) {
      const line = screen.getByText(address)
      expect(classesOf(line)).toEqual(expect.arrayContaining(['truncate', `${LARGE}whitespace-normal`]))
      const row = line.closest('button')!
      expect(classesOf(row.querySelector(':scope > div'))).toEqual(expect.arrayContaining(['flex', `${LARGE}flex-col`]))
      expect(classesOf(row.querySelector('p.font-medium'))).toEqual(expect.arrayContaining(['truncate', `${LARGE}whitespace-normal`]))
    }
  })
})

describe('the answer card and the welcome title (R3-02)', () => {
  it("halve the card's padding, its condition blocks' margins with it, break a long word inside it, and shrink the headline", () => {
    const reading: ParkingRules = {
      sign_status: 'readable',
      sign_issues: [],
      rules: 'Accessible permit holders only, 2P',
      observations: [{ scope: 'Whole sign', items: ['Accessible permit holders only'] }],
      can_park_now: true,
      until: new Date(Date.now() + 90 * 60_000).toISOString(),
      duration_minutes: 90,
      confidence: 'high',
      requires_ticket: false,
      payment_methods: null,
      requires_disabled_permit: true,
      is_permit_zone: false,
      permit_area: null,
      is_area_sign: false,
      permit_exception: [],
      recurring_restrictions: [],
      next_transition: null,
      clarification: null,
    }
    render(
      <ParkingResult
        result={reading}
        signPhoto={'data:image/jpeg;base64,' + btoa('scan-photo')}
        coords={{ lat: -37.8136, lng: 144.9631 }}
        onScanAnother={vi.fn()}
        onLogSession={vi.fn()}
        onRetake={vi.fn()}
        permits={[]}
        parkingState="VIC"
      />,
    )
    const headline = screen.getByRole('heading', { level: 1 })
    const card = headline.closest('section')!
    expect(classesOf(card)).toEqual(expect.arrayContaining(['gf-card-lg', 'p-8', `${LARGE}p-4`, `${LARGE}wrap-anywhere`]))
    expect(classesOf(headline)).toContain(`${LARGE}text-[length:1.375rem]`)
    // The condition blocks reach the card's edges at both paddings: -8 against p-8, -4 against p-4.
    const blocks = card.querySelector(':scope > div.-mx-8')
    expect(blocks).not.toBeNull()
    expect(classesOf(blocks)).toEqual(expect.arrayContaining(['-mx-8', '-mb-8', `${LARGE}-mx-4`, `${LARGE}-mb-4`]))
    // They never ran past the card, so they keep their own wrapping, not the card's breaking anywhere.
    expect(classesOf(blocks)).toContain(`${LARGE}wrap-normal`)
  })

  it('the welcome title is a size smaller', () => {
    render(<LandingFeatures onScanCta={vi.fn()} />)
    expect(classesOf(screen.getByRole('heading', { level: 1 }))).toEqual(expect.arrayContaining(['text-5xl', `${LARGE}text-4xl`]))
  })
})
