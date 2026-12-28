// @vitest-environment happy-dom
//
// An icon keeps the size its w- and h- classes give it. A flex item shrinks
// by default, so an icon beside text that wraps gave way: on the record
// screen the address link's map pin (w-4 h-4, 16 px, in an inline-flex
// link) was narrower than 16 px whenever the address wrapped, down to
// 6.2 px at 320 px wide and 7.6 px at 375 px beside three lines of it.
// 62 of the 96 Icon uses in src, tests aside, had no shrink-0 of their own.
// Icon now puts shrink-0 on whatever classes a caller passes. happy-dom
// does no layout, so these tests check the class; the sizes were measured
// in Chromium.
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { saveSession } from '../lib/storage'
import type { ParkingSession } from '../types'
import Icon, { type IconName } from './Icon'
import SessionDetail from './SessionDetail'

// The record screen warms the PDF chunk on mount; keep jsPDF out of the test.
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  downloadPdf: () => {},
}))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

// Every icon: a name added to Icon fails the type check here until it's listed.
const EVERY_ICON: Record<IconName, true> = {
  camera: true,
  gallery: true,
  calendar: true,
  bell: true,
  list: true,
  pin: true,
  check: true,
  warning: true,
  chevron: true,
  repeat: true,
  settings: true,
  share: true,
  key: true,
  briefcase: true,
  accessible: true,
}
const NAMES = Object.keys(EVERY_ICON) as IconName[]

const tokens = (s: string) => s.split(/\s+/).filter(Boolean)
const classesOf = (el: Element) => tokens(el.getAttribute('class') ?? '')
const pathsOf = (el: Element) => Array.from(el.querySelectorAll('path'), (p) => p.getAttribute('d'))

function svgOf(element: ReactNode): SVGSVGElement {
  const { container } = render(<>{element}</>)
  const svg = container.querySelector('svg')
  expect(svg).not.toBeNull()
  return svg!
}

afterEach(() => {
  cleanup()
})

describe('Icon never shrinks', () => {
  it('puts shrink-0 on its default size when a caller passes no classes, for every icon', () => {
    for (const name of NAMES) {
      expect(classesOf(svgOf(<Icon name={name} />)), name).toEqual(['w-6', 'h-6', 'shrink-0'])
      cleanup()
    }
  })

  it.each([
    ['a size', 'w-4 h-4'],
    ['a size and a colour', 'w-5 h-5 text-amber-700'],
    ['a size and a margin', 'w-10 h-10 mb-2'],
    ['a turn that waits for its group', 'w-4 h-4 transition-transform group-open:rotate-180'],
    ['an arbitrary colour', 'w-4 h-4 text-[#7BE3A4]'],
    ['a shrink-0 of its own', 'w-5 h-5 shrink-0 text-[#A9CFBE]'],
    ['no classes at all', ''],
  ])("keeps the caller's classes, in their order, and adds shrink-0: %s", (_, className) => {
    const given = tokens(className)
    for (const name of NAMES) {
      const classes = classesOf(svgOf(<Icon name={name} className={className} />))
      expect(classes.slice(0, given.length), name).toEqual(given)
      expect(new Set(classes), name).toEqual(new Set([...given, 'shrink-0']))
      cleanup()
    }
  })

  it('still draws what it drew, hidden from screen readers', () => {
    const svg = svgOf(<Icon name="pin" className="w-4 h-4" />)
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(pathsOf(svg)).toEqual(['M19 10.2c0 5.2-7 10.3-7 10.3s-7-5.1-7-10.3A7 7 0 0 1 19 10.2Z'])
  })
})

const AUTH: AuthContextValue = {
  user: null,
  loading: false,
  configured: false,
  refresh: async () => {},
  signOut: () => {},
}

// Long enough to wrap to three lines on a 320 or 375 px phone.
const LONG_ADDRESS = '1180 Example Mountain Road Service Lane, Testville North Exampleton Victoria'

function makeSession(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-pin',
    arrived_at: new Date(Date.now() - 3600_000).toISOString(),
    location: { lat: -37.8183, lng: 144.9671, address: LONG_ADDRESS },
    sign_photo: null,
    car_photo: null,
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    confidence: 'high',
    ...overrides,
  }
}

function renderRecord(session: ParkingSession) {
  saveSession(session)
  return render(
    <AuthContext.Provider value={AUTH}>
      <SessionDetail session={session} onBack={() => {}} onDelete={() => {}} onDraftAppeal={() => {}} onEndSession={() => {}} />
    </AuthContext.Provider>,
  )
}

/** Icon's own svgs on a screen: its viewBox, no fill and a currentColor stroke. */
const iconsIn = (root: Element) =>
  Array.from(root.querySelectorAll('svg[viewBox="0 0 24 24"]')).filter(
    (svg) => svg.getAttribute('fill') === 'none' && svg.getAttribute('stroke') === 'currentColor',
  )

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  localStorage.clear()
})

describe("the record screen's address link", () => {
  it.each([
    ['an active record', {}],
    ['an ended record', { ended_at: new Date(Date.now() - 600_000).toISOString() }],
  ])('keeps its map pin at 16 px beside a long address, on %s', (_, overrides) => {
    renderRecord(makeSession(overrides))
    const link = screen.getByRole('link', { name: LONG_ADDRESS })
    // The link is a flex row: the pin, then the address.
    expect(classesOf(link)).toContain('inline-flex')
    const pin = link.querySelector('svg')
    expect(pin).not.toBeNull()
    expect(link.firstElementChild).toBe(pin)
    expect(pathsOf(pin!)).toEqual(pathsOf(svgOf(<Icon name="pin" />)))
    expect(classesOf(pin!)).toEqual(expect.arrayContaining(['w-4', 'h-4', 'shrink-0']))
  })

  it('and every other icon on the record screen has shrink-0 too', () => {
    const { container } = renderRecord(makeSession())
    const icons = iconsIn(container)
    expect(icons.length).toBeGreaterThan(2)
    for (const svg of icons) expect(classesOf(svg), svg.outerHTML.slice(0, 120)).toContain('shrink-0')
  })
})
