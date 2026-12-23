// @vitest-environment happy-dom
//
// The last controls under the 44 px touch target (CLAUDE.md, Conventions),
// measured on the dev server on 14 Dec 2026. None of them changes size or
// moves its text:
// - a control with a fill or a border keeps its box and gets HIT_AREA_44
//   (ui/hit-area.ts), an invisible ::after at least 44 by 44 px, centred:
//   the record screen's "Walk back to the car" pill (30 px), the Home card's
//   I've left (32 px), Walk back and Re-check now (40 px), the logger's
//   address editor Cancel and Update (36 px) and both "Enter the address
//   manually" (40 px), About's coffee link (36 px), Enable notifications
//   (28 px) and its retry (30 px), the reuse card's two buttons (42 px),
//   and the sign-in screens' and Account's small secondary buttons (40 px);
// - a text-only control grows its box with padding that negative margins
//   take back: the record screen's address link (20 px tall), and the narrow
//   words (the note's Edit, the reminder picker's Cancel, the logger's GPS
//   Retry and car photo Retry, the photo tiles' Retake and Retry), and the
//   result screen's three tick-box labels (35 px).
// happy-dom has no layout, so these read the classes that make the box.
// lib/touch-targets-static.test.ts holds the places that use HIT_AREA_44.
// The Home footer's links are in app-footer-touch-targets.test.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { createMemoryPhotoBackend, putPhoto, setPhotoBackendForTests, type PhotoBackend } from '../lib/photo-store'
import type { PhotoSlot, PhotoSlots } from '../lib/use-photo-slots'
import type { ParkingRules, ParkingSession, PhotoRef } from '../types'
import { HIT_AREA_44 } from './ui/hit-area'
import AboutFeatures from './AboutFeatures'
import ActiveSessionCard from './ActiveSessionCard'
import AuthFlow from './AuthFlow'
import AuthSettings from './AuthSettings'
import ParkingResult from './ParkingResult'
import PhotoAngleGrid from './PhotoAngleGrid'
import ProofPhotoSection from './ProofPhotoSection'
import ReuseCard from './ReuseCard'
import ScheduledRemindersSection from './ScheduledRemindersSection'
import SessionDetail from './SessionDetail'
import SessionLogger from './SessionLogger'

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(async (): Promise<void> => {}),
  forgotPassword: vi.fn(async (): Promise<void> => {}),
  subscribeToPush: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
}))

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
// The record screen warms the PDF chunk on mount.
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: async (s: ParkingSession) => s,
  downloadPdf: () => {},
}))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
// About's push block: a browser that can do push and hasn't been asked.
// Enable fails, which shows its retry.
vi.mock('../lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/push')>()),
  getPushPermissionState: () => 'default',
  hasActiveSubscription: async () => false,
  subscribeToPush: mocks.subscribeToPush,
}))
// The sign-in screens, without Cognito.
vi.mock('../lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/auth')>()),
  signIn: mocks.signIn,
  forgotPassword: mocks.forgotPassword,
}))

const ANON: AuthContextValue = { user: null, loading: false, configured: true, refresh: async () => {}, signOut: () => {} }
const SIGNED_IN: AuthContextValue = {
  ...ANON,
  user: { userId: 'u-1', email: 'sam@example.com' } as AuthContextValue['user'],
}
const withAuth = (children: ReactNode, auth: AuthContextValue = ANON) => (
  <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
)

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
/** The classes in `wanted` that `el` doesn't have. */
const missing = (el: Element, wanted: readonly string[]) => wanted.filter((c) => !classesOf(el).includes(c))
const HIT_AREA = HIT_AREA_44.split(/\s+/)
/** The text-only pattern's base: a 44 px min height, the text centred in it. */
const TEXT_BOX = ['min-h-[44px]', 'inline-flex', 'items-center']

const jpeg = (text: string) => 'data:image/jpeg;base64,' + btoa(text)

function record(overrides: Partial<ParkingSession> = {}): ParkingSession {
  return {
    id: 'rec-1',
    arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St, Melbourne VIC' },
    sign_photo: jpeg('sign'),
    car_photo: null,
    rules: '2P Mon-Fri 8am-6pm',
    observations: [],
    expires_at: new Date(Date.now() + 90 * 60_000).toISOString(),
    confidence: 'high',
    ...overrides,
  }
}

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
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe('HIT_AREA_44 on the filled and bordered controls', () => {
  it("the record screen's Walk back to the car pill", () => {
    render(
      withAuth(
        <SessionDetail session={record({ no_sign: true })} onBack={vi.fn()} onDelete={vi.fn()} onDraftAppeal={vi.fn()} onEndSession={vi.fn()} />,
      ),
    )
    const pill = screen.getByRole('link', { name: new RegExp(i18n.t('session.walkBackPill')) })
    expect(missing(pill, HIT_AREA)).toEqual([])
  })

  it("the Home card's Re-check now, Walk back and I've left", () => {
    render(<ActiveSessionCard session={record()} extraCount={0} onOpen={vi.fn()} onEndSession={vi.fn()} onRecheck={vi.fn()} />)
    const recheck = screen.getByRole('button', { name: i18n.t('active.recheckSub') })
    const walkBack = screen.getByRole('link', { name: i18n.t('active.walkBackAria') })
    const iveLeft = screen.getByRole('button', { name: i18n.t('active.iveLeftAria') })
    expect(missing(recheck, HIT_AREA)).toEqual([])
    expect(missing(walkBack, HIT_AREA)).toEqual([])
    expect(missing(iveLeft, HIT_AREA)).toEqual([])
  })

  describe('the logger', () => {
    function renderLogger() {
      return render(
        <SessionLogger
          rules={RULES}
          signPhoto={jpeg('scan-sign-bytes')}
          signPhotoMeta={{ captured_at: '2026-10-20T00:58:30.000Z', source: 'camera_input' }}
          onComplete={vi.fn()}
          onCancel={vi.fn()}
        />,
      )
    }
    const gps = (answer: (ok: PositionCallback, fail: PositionErrorCallback) => void) =>
      Object.defineProperty(navigator, 'geolocation', {
        value: { getCurrentPosition: answer },
        configurable: true,
      })
    const fix = (accuracy: number) =>
      gps((ok) => ok({ coords: { latitude: -37.8136, longitude: 144.9631, accuracy } } as GeolocationPosition))

    it("the address editor's Cancel and Update", async () => {
      fix(10)
      await act(async () => {
        renderLogger()
      })
      fireEvent.click(screen.getByRole('button', { name: i18n.t('common.edit') }))
      const row = screen.getByRole('textbox').parentElement!
      const cancel = within(row).getByRole('button', { name: i18n.t('common.cancel') })
      const update = within(row).getByRole('button', { name: i18n.t('logger.update') })
      expect(missing(cancel, HIT_AREA)).toEqual([])
      expect(missing(update, HIT_AREA)).toEqual([])
    })

    it('"Enter the address manually" under an imprecise fix', async () => {
      fix(500)
      await act(async () => {
        renderLogger()
      })
      const enter = screen.getByRole('button', { name: i18n.t('logger.enterAddress') })
      expect(screen.getByText(i18n.t('logger.gpsImprecise'))).toBeTruthy()
      expect(missing(enter, HIT_AREA)).toEqual([])
    })

    it('"Enter the address manually" after a location error, and its Retry (text only, widened to the left)', async () => {
      gps((_ok, fail) => fail({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError))
      await act(async () => {
        renderLogger()
      })
      const enter = screen.getByRole('button', { name: i18n.t('logger.enterAddress') })
      expect(missing(enter, HIT_AREA)).toEqual([])
      const retry = screen.getByRole('button', { name: i18n.t('common.retry') })
      expect(missing(retry, [...TEXT_BOX, 'relative', 'pl-5', '-ml-5'])).toEqual([])
    })

    it("the car photo's Retry after a failed save (text only)", async () => {
      gps(() => {})
      let failAdds = 0
      const memory = createMemoryPhotoBackend()
      const backend: PhotoBackend = {
        add: (r) => (failAdds-- > 0 ? Promise.reject(new Error('disk full')) : memory.add(r)),
        get: (k) => memory.get(k),
        listMeta: () => memory.listMeta(),
        delete: (k) => memory.delete(k),
      }
      setPhotoBackendForTests(backend)
      const { container } = renderLogger()
      await waitFor(() => expect(memory.records.size).toBe(1)) // the sign photo
      failAdds = 1
      const camera = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((i) => i.hasAttribute('capture'))!
      fireEvent.change(camera, { target: { files: [new File(['car'], 'car.jpg', { type: 'image/jpeg', lastModified: Date.now() })] } })
      const note = await screen.findByText(i18n.t('logger.photoSaveFailed'))
      const retry = within(note.parentElement!).getByRole('button', { name: i18n.t('common.retry') })
      expect(missing(retry, [...TEXT_BOX, 'px-3', '-mx-3'])).toEqual([])
    })
  })

  it("About's coffee link, Enable notifications and the retry after a failed enable", async () => {
    await act(async () => {
      render(<AboutFeatures onBack={vi.fn()} onTryIt={vi.fn()} />)
    })
    expect(missing(screen.getByRole('link', { name: i18n.t('about.support.button') }), HIT_AREA)).toEqual([])
    const enable = screen.getByRole('button', { name: i18n.t('about.push.enable') })
    expect(missing(enable, HIT_AREA)).toEqual([])
    await act(async () => {
      fireEvent.click(enable)
    })
    expect(mocks.subscribeToPush).toHaveBeenCalled()
    expect(missing(screen.getByRole('button', { name: i18n.t('about.push.errorRetry') }), HIT_AREA)).toEqual([])
  })

  it("the reuse card's Dismiss and Use this read again", async () => {
    const sha = await putPhoto('kept-1', jpeg('sign'))
    const photo: PhotoRef = { role: 'sign', sha256: sha, captured_at: '2026-10-25T00:58:00.000Z', source: 'camera_input' }
    render(
      <ReuseCard session={record({ id: 'kept-1', sign_photo: null, photos: [photo] })} distanceMeters={12} onReuse={vi.fn()} onDismiss={vi.fn()} />,
    )
    const use = await screen.findByRole('button', { name: i18n.t('reuse.useThisRead') })
    expect(missing(use, HIT_AREA)).toEqual([])
    expect(missing(screen.getByRole('button', { name: i18n.t('reuse.dismiss') }), HIT_AREA)).toEqual([])
  })

  it('the forgot-password, reset and verify forms\' buttons (Button sm, secondary)', async () => {
    mocks.forgotPassword.mockResolvedValue(undefined)
    render(withAuth(<AuthFlow onDone={vi.fn()} onCancel={vi.fn()} />))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.forgotPasswordLink') }))
    const send = screen.getByRole('button', { name: i18n.t('auth.sendResetCode') })
    expect(missing(send, HIT_AREA)).toEqual([])

    fireEvent.change(screen.getByLabelText(i18n.t('auth.email')), { target: { value: 'sam@example.com' } })
    await act(async () => {
      fireEvent.submit(send.closest('form')!)
    })
    expect(missing(screen.getByRole('button', { name: i18n.t('auth.resetPasswordBtn') }), HIT_AREA)).toEqual([])
    cleanup()

    // Signing in to an account that was never verified opens the verify form.
    mocks.signIn.mockRejectedValue(Object.assign(new Error('User is not confirmed.'), { name: 'UserNotConfirmedException' }))
    render(withAuth(<AuthFlow onDone={vi.fn()} onCancel={vi.fn()} />))
    fireEvent.change(screen.getByLabelText(i18n.t('auth.email')), { target: { value: 'sam@example.com' } })
    const form = screen.getByLabelText(i18n.t('auth.email')).closest('form')!
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(missing(screen.getByRole('button', { name: i18n.t('auth.verifyBtn') }), HIT_AREA)).toEqual([])
  })

  it("Account's Download as PDF (Button sm, secondary)", () => {
    render(withAuth(<AuthSettings onBack={vi.fn()} onOpenPrivacy={vi.fn()} onDeleted={vi.fn()} />, SIGNED_IN))
    expect(missing(screen.getByRole('button', { name: i18n.t('settings.exportCta') }), HIT_AREA)).toEqual([])
  })
})

describe('padding and negative margins on the text-only controls', () => {
  it("the record screen's address link: a 44 px box grown upwards only, over its label, so the box and its focus ring end where they did, above the coordinates", () => {
    render(
      withAuth(
        <SessionDetail session={record({ no_sign: true })} onBack={vi.fn()} onDelete={vi.fn()} onDraftAppeal={vi.fn()} onEndSession={vi.fn()} />,
      ),
    )
    const link = screen.getByText('12 King St, Melbourne VIC').closest('a')!
    expect(missing(link, [...TEXT_BOX, 'relative', 'pt-6', '-mt-6'])).toEqual([])
    // Nothing at the bottom: no bottom padding or margin, on its own or as part of py- or my-.
    expect(classesOf(link).filter((c) => /^-?[pm][by]-/.test(c))).toEqual([])
  })

  it("the note heading's Add note and Edit: widened to the left, 4 px to the right, clear of the card's cut corner", async () => {
    // The heading's button, not the one in the empty note's sentence.
    const headingButton = (name: string) =>
      within(document.getElementById('session-note-label')!.parentElement!).getByRole('button', { name })
    render(
      withAuth(
        <SessionDetail session={record({ no_sign: true })} onBack={vi.fn()} onDelete={vi.fn()} onDraftAppeal={vi.fn()} onEndSession={vi.fn()} />,
      ),
    )
    const want = [...TEXT_BOX, 'pl-5', '-ml-5', 'pr-1', '-mr-1']
    expect(missing(headingButton(i18n.t('session.addNote')), want)).toEqual([])
    cleanup()
    // Two screens in a row: the wait keeps the PDF mock for the second (settle-imports.ts).
    await vi.dynamicImportSettled()
    render(
      withAuth(
        <SessionDetail
          session={record({ no_sign: true, note: 'Visiting Mum' })}
          onBack={vi.fn()}
          onDelete={vi.fn()}
          onDraftAppeal={vi.fn()}
          onEndSession={vi.fn()}
        />,
      ),
    )
    expect(missing(headingButton(i18n.t('common.edit')), want)).toEqual([])
  })

  it("the reminder picker's Cancel", () => {
    render(withAuth(<ScheduledRemindersSection session={record({ no_sign: true, expires_at: null })} />))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('scheduledReminders.addAnother') }))
    const picker = screen.getByText(i18n.t('scheduledReminders.pickHeader')).parentElement!
    const cancel = within(picker).getByRole('button', { name: i18n.t('scheduledReminders.pickCancel') })
    expect(missing(cancel, [...TEXT_BOX, 'px-3', '-mx-3'])).toEqual([])
  })

  describe('the photo tiles', () => {
    const slot = (status: PhotoSlot['status']): PhotoSlot => ({
      status,
      dataUrl: jpeg('photo'),
      meta: { captured_at: '2026-10-20T01:00:00.000Z', source: 'camera_input' },
      input: 'camera',
      ref: null,
    })
    const slotsOf = (slots: PhotoSlots['slots']): PhotoSlots => ({
      slots,
      readError: null,
      capture: vi.fn(async () => null),
      retry: vi.fn(),
      remove: vi.fn(),
      close: vi.fn(),
      reopen: vi.fn(),
      settle: vi.fn(async () => []),
      captured: () => [],
      saving: false,
      savedCount: 0,
    })

    // Each tile clips its content (overflow-hidden), and the focus ring is
    // drawn 2 to 4 px outside a box, so a box widened to the left stops
    // 4 px inside the tile's edge: the tile pads 8 px, the proof photo 12.
    it("a condition tile's Retake and Retry: pl-1 stops 4 px inside the tile's edge, min-w-[44px] covers a short word", () => {
      render(<PhotoAngleGrid phase="condition" slots={slotsOf({ 'condition-front': slot('saved'), 'condition-rear': slot('failed') })} />)
      const want = [...TEXT_BOX, 'min-w-[44px]', 'pl-1', '-ml-1']
      const front = i18n.t('photoGrid.front')
      expect(missing(screen.getByRole('button', { name: i18n.t('photoGrid.retake', { angle: front }) }), want)).toEqual([])
      expect(missing(screen.getByRole('button', { name: i18n.t('common.retry') }), want)).toEqual([])
    })

    it("the proof photo's Retake and Retry: pl-2 stops 4 px inside the tile's edge, pr-3 and min-w-[44px] give the width", () => {
      render(
        <ProofPhotoSection slots={slotsOf({ compliance: slot('failed') })} type={null} onTypeChange={vi.fn()} addLabel="Add a photo" />,
      )
      const want = [...TEXT_BOX, 'min-w-[44px]', 'pl-2', '-ml-2', 'pr-3', '-mr-3']
      expect(missing(screen.getByRole('button', { name: i18n.t('logger.carRetake') }), want)).toEqual([])
      expect(missing(screen.getByRole('button', { name: i18n.t('common.retry') }), want)).toEqual([])
    })
  })

  it("the result screen's three tick-box labels: py-3 makes the box, mt-1 and -mb-3 keep everything where mt-4 put it", () => {
    render(
      <ParkingResult
        result={{ ...RULES, requires_ticket: true, requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }}
        signPhoto={jpeg('sign')}
        coords={{ lat: -37.8136, lng: 144.9631 }}
        onScanAnother={vi.fn()}
        onLogSession={vi.fn()}
        onRetake={vi.fn()}
      />,
    )
    for (const text of [
      i18n.t('result.permitRequired.ack'),
      i18n.t('result.permitZone.ackWithArea', { area: '25' }),
      i18n.t('result.payRequired.ack'),
    ]) {
      const label = screen.getByLabelText(text).closest('label')!
      expect(missing(label, ['mt-1', 'py-3', '-mb-3'])).toEqual([])
      expect(classesOf(label)).not.toContain('mt-4')
    }
  })
})
