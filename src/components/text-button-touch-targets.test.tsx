// @vitest-environment happy-dom
//
// Text buttons reach the 44 px touch target (CLAUDE.md, Conventions). The
// Android emulator run of 13 Dec 2026 measured the scanner's "No sign
// here? Just log my park →", the only way into the no-sign flow, at
// 223 x 20 px, and the no-sign panel's Back had the same classes.
// lib/touch-targets-static.test.ts reads every component's class lists.
// This file renders the scanner, and the controls fixed with it that those
// source checks can't see: not underlined, a link, or a filled button.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import type { ParkingRules } from '../types'
import FeedbackModal from './FeedbackModal'
import PrivacyPolicy from './PrivacyPolicy'
import SessionLogger from './SessionLogger'
import SignScanner from './SignScanner'

// The logger: no canvas to resize with, and no address lookups.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({
    dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()),
    mediaType: 'image/jpeg',
  }),
}))
vi.mock('../lib/geocode', () => ({
  reverseGeocode: async () => null,
  reverseGeocodeDetails: async () => null,
  forwardGeocode: async () => null,
}))

/**
 * Whether a class list sets a min height of at least 44 px on every screen:
 * min-h-[44px] or more, or Tailwind's min-h-11 (2.75rem, 44 px) or more.
 * Its twin is in lib/touch-targets-static.test.ts.
 */
const reaches44 = (classes: string[]) =>
  classes.some((c) => {
    const px = c.match(/^min-h-\[(\d+(?:\.\d+)?)px\]$/)
    if (px) return Number(px[1]) >= 44
    const scale = c.match(/^min-h-(\d+(?:\.\d+)?)$/)
    return scale !== null && Number(scale[1]) * 4 >= 44
  })

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

describe("the scanner's text buttons", () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })
  beforeEach(() => {
    localStorage.clear()
    setPhotoBackendForTests(createMemoryPhotoBackend())
    // No location: the scan choices show with nothing above them.
    Object.defineProperty(navigator, 'permissions', {
      value: { query: vi.fn(async () => ({ state: 'denied' })) },
      configurable: true,
    })
  })
  afterEach(() => {
    cleanup()
    setPhotoBackendForTests(null)
  })

  it('"No sign here" has a 44 px min height, and so does the Back on the panel it opens', async () => {
    await act(async () => {
      render(<SignScanner onCapture={vi.fn()} onReuseSession={vi.fn()} onNoSignScan={vi.fn()} onCancel={vi.fn()} />)
    })
    const noSign = screen.getByRole('button', { name: i18n.t('scanner.noSignHere') })
    expect(reaches44(classesOf(noSign))).toBe(true)

    fireEvent.click(noSign)
    expect(screen.getByText(i18n.t('scanner.noSignChooseHeader'))).toBeTruthy()
    // The screen's own Back (BackButton, at the top) and the panel's, last.
    const backs = screen.getAllByRole('button', { name: i18n.t('common.back') })
    expect(backs).toHaveLength(2)
    const panelBack = backs[1]
    expect(reaches44(classesOf(panelBack))).toBe(true)

    // It is the panel's Back: it closes the panel and brings "No sign here" back.
    fireEvent.click(panelBack)
    expect(screen.queryByText(i18n.t('scanner.noSignChooseHeader'))).toBeNull()
    expect(screen.getByRole('button', { name: i18n.t('scanner.noSignHere') })).toBeTruthy()
  })
})

describe('the controls fixed with them that the source checks miss', () => {
  const RULES: ParkingRules = {
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    can_park_now: true,
    until: '2026-10-20T03:00:00.000Z',
    duration_minutes: 120,
    confidence: 'high',
    clarification: null,
  }

  beforeAll(async () => {
    await i18n.changeLanguage('en')
  })
  beforeEach(() => {
    localStorage.clear()
    setPhotoBackendForTests(createMemoryPhotoBackend())
    // GPS never answers: the logger stays "acquiring".
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: vi.fn() },
      configurable: true,
    })
  })
  afterEach(() => {
    cleanup()
    setPhotoBackendForTests(null)
  })

  it("the feedback form's Cancel (not underlined) and Send (filled) have a 44 px min height", () => {
    render(<FeedbackModal open onClose={vi.fn()} />)
    const cancel = screen.getByRole('button', { name: i18n.t('common.cancel') })
    const send = screen.getByRole('button', { name: i18n.t('feedback.send') })
    expect(reaches44(classesOf(cancel))).toBe(true)
    expect(reaches44(classesOf(send))).toBe(true)
  })

  it("the logger's Cancel under Save (not underlined) has a 44 px min height", async () => {
    await act(async () => {
      render(
        <SessionLogger
          rules={RULES}
          signPhoto={'data:image/jpeg;base64,' + btoa('scan-sign-bytes')}
          signPhotoMeta={{ captured_at: '2026-10-20T00:58:30.000Z', source: 'camera_input' }}
          onComplete={vi.fn()}
          onCancel={vi.fn()}
        />,
      )
    })
    const cancel = screen.getByRole('button', { name: i18n.t('common.cancel') })
    expect(reaches44(classesOf(cancel))).toBe(true)
  })

  it("the privacy policy's link to the verify page (a link on its own line) has a 44 px min height", () => {
    render(<PrivacyPolicy onBack={vi.fn()} />)
    const link = screen.getByRole('link', { name: i18n.t('privacy.verifyLinkLabel') })
    expect(reaches44(classesOf(link))).toBe(true)
  })
})
