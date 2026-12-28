// @vitest-environment happy-dom
//
// App wiring for the result screen's permits and the home layout (build
// spec T4 items 4, 6 and 9):
// - a scan with a saved resident permit in a permit zone: the driver says
//   the permit is for this car, logs the park, and the saved record has the
//   gate answers, the permit context and a permit salt, while link 1 is
//   given only the commitment sha256(salt + canonicalize(permit_context));
//   a resident permit saved for another state than the car's is left out
//   of the result screen, so the zone's tick decides, as with none saved;
// - a reading whose side question offers one position: that position's
//   permit zone shows with its tick box, and the gate answer is saved
//   (audit F1: the whole sign's flags are false in such a reading);
// - the home screen: History and Settings as glass rows (the weekly
//   reminders row, the workday link and the fine link wait for their
//   branches), Settings open without an account, and the returning-user
//   3-step list gone.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { canonicalize } from '../lambda/addendum-schema.js'
import i18n from './lib/i18n'
import { AuthContext, type AuthContextValue } from './lib/auth-context-shape'
import { getSession, saveProfile, saveSession } from './lib/storage'
import { buildArrivalContext } from './lib/evidence-chain'
import { sha256HexUtf8 } from './lib/hash'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from './lib/photo-store'
import type { LogDraft, ParkingRules, ParkingSession } from './types'
import App from './App'
import { isWorkdayEnabled } from './lib/features'

const mocks = vi.hoisted(() => ({
  translateSign: vi.fn(async (): Promise<ParkingRules> => {
    throw new Error('set per test')
  }),
  signNewRecord: vi.fn<(id: string, draft: LogDraft, extras?: { permit_commitment?: string | null }) => void>(),
  /** The reading each render of the logger was given. */
  loggerRules: [] as unknown[],
}))

vi.mock('./lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/push')>()),
  cancelPushReminders: vi.fn(async () => ({ ok: true, deleted: 0 })),
  getPushPermissionState: () => 'unsupported',
  hasActiveSubscription: async () => false,
}))
vi.mock('./lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/sync')>()),
  mirrorSessionUpdateToCloud: vi.fn(),
  mirrorSessionToCloud: vi.fn(async () => ({ photoFailed: false })),
  performInitialSync: vi.fn(async () => ({ uploaded: 0, pulled: 0, alreadyInSync: 0, listFailed: false })),
}))
vi.mock('./lib/signing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/signing')>()),
  runSigningSweep: vi.fn(),
  installSigningTriggers: vi.fn(() => () => {}),
  setSignedRecordListener: vi.fn(),
  signNewRecord: mocks.signNewRecord,
}))
vi.mock('./lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/claude')>()),
  translateSign: mocks.translateSign,
}))
vi.mock('./lib/federated-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/federated-auth')>()),
  handleCallback: vi.fn(async () => false),
}))
vi.mock('./lib/feedback', () => ({ submitFeedback: vi.fn() }))
vi.mock('./lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('./components/LandingFeatures', () => ({
  default: ({ onScanCta }: { onScanCta: () => void }) => <button onClick={onScanCta}>Fake start scan</button>,
}))
vi.mock('./components/SignScanner', () => ({
  default: (p: { onCapture: (dataUrl: string, mediaType: string, coords: { lat: number; lng: number } | null, meta?: unknown) => void }) => (
    <button
      onClick={() =>
        p.onCapture('data:image/jpeg;base64,' + btoa('a-sign'), 'image/jpeg', { lat: -37.8136, lng: 144.9631 }, {
          captured_at: '2026-11-09T01:00:00.000Z',
          source: 'camera_input',
        })
      }
    >
      Fake capture
    </button>
  ),
}))
vi.mock('./components/SessionLogger', () => ({
  default: (p: { rules: unknown; onComplete: (s: ParkingSession) => void }) => {
    mocks.loggerRules.push(p.rules)
    return (
      <button
        onClick={() =>
          p.onComplete({
            id: 'rec-permit',
            arrived_at: new Date().toISOString(),
            location: { lat: -37.8136, lng: 144.9631, address: '1 Test St' },
            sign_photo: null,
            car_photo: null,
            rules: 'PERMIT ZONE AREA 25',
            observations: [],
            expires_at: null,
            confidence: 'high',
          })
        }
      >
        Fake save
      </button>
    )
  },
}))
vi.mock('./components/ReminderOptions', () => ({ default: () => <p>Fake reminders</p> }))

const ANON: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: () => {} }

function renderApp(auth: AuthContextValue = ANON) {
  return render(
    <AuthContext.Provider value={auth}>
      <App />
    </AuthContext.Provider>,
  )
}

const PERMIT_ZONE: ParkingRules = {
  sign_status: 'readable',
  sign_issues: [],
  rules: 'PERMIT ZONE AREA 25',
  observations: [{ scope: 'Whole sign', items: ['Permit zone', 'Area 25'] }],
  can_park_now: true,
  until: null,
  duration_minutes: null,
  confidence: 'high',
  requires_ticket: false,
  payment_methods: null,
  requires_disabled_permit: false,
  is_permit_zone: true,
  permit_area: '25',
  is_area_sign: false,
  permit_exception: [{ applies: true, permit_type: 'resident', text: 'PERMIT ZONE AREA 25' }],
  recurring_restrictions: [],
  next_transition: null,
  clarification: null,
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  mocks.translateSign.mockReset()
  mocks.signNewRecord.mockReset()
  mocks.loggerRules.length = 0
  setPhotoBackendForTests(createMemoryPhotoBackend())
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn() }, configurable: true })
})

afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
})

describe('a park in a permit zone with a saved resident permit', () => {
  it('saves the permit on the record and gives link 1 only its commitment', async () => {
    saveProfile({ driver_name: null, permits: [{ id: 'p1', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: null }] })
    mocks.translateSign.mockResolvedValueOnce(PERMIT_ZONE)
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake capture' }))

    expect(await screen.findByText('Your saved permit for Area 25 matches this zone.')).toBeTruthy()
    const question = screen.getByRole('group', { name: 'Is this permit for this car, and displayed or registered to it?' })
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('result.logCta') }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))

    const saved = getSession('rec-permit')!
    const context = {
      type: 'resident',
      area: 'Area 25',
      holder_present: null,
      sign_exception_applies: true,
      standard_until: null,
      permit_until: null,
      note: null,
    }
    expect(saved.permit_context).toEqual(context)
    expect(saved.permit_salt).toMatch(/^[0-9a-f]{64}$/)
    expect(saved.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })

    const [id, draft, extras] = mocks.signNewRecord.mock.calls[0]
    expect(id).toBe('rec-permit')
    expect(draft.permit_context).toEqual(context)
    expect(extras?.permit_commitment).toBe(await sha256HexUtf8(saved.permit_salt + canonicalize(context)))
    const link1 = buildArrivalContext(saved, draft, extras)
    expect(link1.permit_commitment).toBe(extras?.permit_commitment)
    expect(link1.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
    expect(JSON.stringify(link1)).not.toContain('Area 25')
  })

  // A zone whose sign excepts accessible permit holders: the accessible permit's Yes meets the zone's condition, so
  // the driver never ticks "I hold a valid permit for Permit Area 25", and link 1 signs no such claim.
  it('a zone that excepts accessible permits: the accessible Yes saves, and link 1 signs permit_zone false with the commitment', async () => {
    saveProfile({ driver_name: null, permits: [{ id: 'p-acc', type: 'accessible', state: 'VIC', area: null, expires_on: null }] })
    mocks.translateSign.mockResolvedValueOnce({
      ...PERMIT_ZONE,
      permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS EXCEPTED' }],
    })
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake capture' }))

    const accessibleCard = await screen.findByRole('region', { name: 'Accessible parking permit' })
    fireEvent.click(within(within(accessibleCard).getByRole('group')).getByRole('radio', { name: 'Yes' }))
    expect(screen.queryByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('result.logCta') }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))

    const saved = getSession('rec-permit')!
    expect(saved.gate_acks).toEqual({ meter_ticket: null, permit_zone: false, accessible_permit: null })
    expect(saved.permit_context).toMatchObject({ type: 'accessible', holder_present: true, sign_exception_applies: true })
    const [, draft, extras] = mocks.signNewRecord.mock.calls[0]
    const link1 = buildArrivalContext(saved, draft, extras)
    expect(link1.gate_acks).toEqual({ meter_ticket: null, permit_zone: false, accessible_permit: null })
    expect(link1.permit_commitment).toBe(await sha256HexUtf8(saved.permit_salt + canonicalize(saved.permit_context)))
  })

  // The review's R1-05: a resident permit saved for another state matched the sign's area by its label alone, and the
  // card said "Your saved permit for Area 25 matches this zone." and "With your permit: You can park here" before any
  // tick. The scan's coordinates put the car in Victoria, so a New South Wales "Area 25" permit is left out of the
  // result screen, and the zone's tick decides, as with no permit saved (the next test).
  it('leaves out a resident permit saved for another state: the zone tick decides, as with none saved', async () => {
    saveProfile({ driver_name: null, permits: [{ id: 'p-nsw', type: 'resident', state: 'NSW', area: 'Area 25', expires_on: null }] })
    mocks.translateSign.mockResolvedValueOnce(PERMIT_ZONE)
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake capture' }))

    const tick = await screen.findByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })
    const card = screen.getByRole('region', { name: 'Permit Area 25 holders only' })
    const namedPermit = `${i18n.t('prefs.permitType.resident')} · Area 25`
    expect(screen.queryByText('Your saved permit for Area 25 matches this zone.')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Is this permit for this car, and displayed or registered to it?' })).toBeNull()
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(card).queryByText(namedPermit)).toBeNull()
    // The sign's resident exception isn't quoted as this driver's permit either.
    expect(screen.queryByRole('region', { name: i18n.t('prefs.permitType.resident') })).toBeNull()
    // The tick makes a holder whose line names no permit, as with none saved.
    fireEvent.click(tick)
    expect(within(card).getByText(i18n.t('result.permit.kicker'))).toBeTruthy()
    expect(within(card).queryByText(namedPermit)).toBeNull()
    expect(within(card).queryByText(i18n.t('result.answer.noPermitDontPark'))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('result.logCta') }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const saved = getSession('rec-permit')!
    expect('permit_context' in saved).toBe(false)
    expect(saved.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
    expect(mocks.signNewRecord.mock.calls[0][2]).toEqual({ permit_commitment: null })
    // The sign reader was still told about the permit: its request doesn't change.
    expect((mocks.translateSign.mock.calls[0] as unknown[])[3]).toEqual({
      user_permits: [{ type: 'resident', area: 'Area 25' }],
      parking_state: 'VIC',
    })
  })

  it('saves no permit when the driver has none saved', async () => {
    mocks.translateSign.mockResolvedValueOnce(PERMIT_ZONE)
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake capture' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) }))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('result.logCta') }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    const saved = getSession('rec-permit')!
    expect('permit_context' in saved).toBe(false)
    expect('permit_salt' in saved).toBe(false)
    expect(mocks.signNewRecord.mock.calls[0][2]).toEqual({ permit_commitment: null })
  })
})

describe('a reading whose side question offers one position (audit F1)', () => {
  // The prompt sets the whole sign's permit flags to false whenever it
  // returns a clarification; the one position says it is a permit zone.
  const ONE_POSITION: ParkingRules = {
    ...PERMIT_ZONE,
    is_permit_zone: false,
    permit_area: null,
    permit_exception: [],
    clarification: {
      question: 'Where are you parked?',
      options: [
        {
          label: 'Right side',
          rules: 'PERMIT ZONE AREA 25',
          observations: [{ scope: '→ Right arrow', items: ['Permit zone', 'Area 25'] }],
          can_park_now: true,
          until: null,
          duration_minutes: null,
          requires_disabled_permit: false,
          is_permit_zone: true,
          permit_area: '25',
          next_transition: null,
          is_area_sign: false,
          permit_exception: [],
        },
      ],
    },
  }

  it("shows that position's permit zone and its tick box, and saves the gate answer", async () => {
    mocks.translateSign.mockResolvedValueOnce(ONE_POSITION)
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Fake start scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fake capture' }))

    // Straight to the answer: nothing to pick. The permit zone is the answer, with its tick box in the card.
    const tick = await screen.findByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })
    expect(screen.queryByRole('heading', { name: 'Where are you parked?' })).toBeNull()
    const card = screen.getByRole('region', { name: 'Permit Area 25 holders only' })
    expect(card.contains(tick)).toBe(true)
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    // The zone's gate holds Save until the driver ticks it.
    expect((screen.getByRole('button', { name: i18n.t('result.logCtaBlockedPermitZone') }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(tick)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('result.logCta') }))

    // The logger gets the merged reading, with no side the driver never picked.
    const rules = mocks.loggerRules.at(-1) as ParkingRules
    expect(rules).toMatchObject({ is_permit_zone: true, permit_area: '25', clarification: null })
    expect('chosen_label' in rules).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Fake save' }))
    await waitFor(() => expect(mocks.signNewRecord).toHaveBeenCalledTimes(1))
    expect(getSession('rec-permit')!.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
    expect(mocks.signNewRecord.mock.calls[0][1].gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
  })
})

describe('the home layout', () => {
  function aSavedRecord() {
    saveSession({
      id: 'old',
      arrived_at: '2026-11-01T01:00:00.000Z',
      location: null,
      sign_photo: null,
      car_photo: null,
      rules: '',
      observations: [],
      expires_at: null,
      confidence: 'low',
      no_sign: true,
      ended_at: '2026-11-01T02:00:00.000Z',
    })
  }

  it('has History, the weekly reminders and Settings as glass rows, and no 3-step list', () => {
    aSavedRecord()
    renderApp()
    const rows = Array.from(screen.getByRole('navigation').querySelectorAll('button'), (b) => b.textContent)
    // The weekly reminders row is T5a's, wired into this layout at the merge.
    expect(rows).toEqual(['History1 saved', 'Street sweeping and weekly remindersNone yet', 'Settings'])
    for (const key of ['home.steps.translate', 'home.steps.log', 'home.steps.remind']) {
      expect(screen.queryByText(i18n.t(key))).toBeNull()
    }
    // The workday link (T6b) shows exactly when VITE_FEATURE_WORKDAY is on
    // (this test run is a dev build, so on), after the three rows.
    // src/app-workday.test.tsx covers it with the flag off.
    const workdayLink = screen.queryByRole('button', { name: 'Parking all day? Start a workday' })
    expect(!!workdayLink).toBe(isWorkdayEnabled())
    // The fine link (T8's notice lookup) is wired, and is the way in to an
    // appeal, so the appeal flow's own link gives way to it.
    expect(screen.getByRole('button', { name: 'Got a fine? Start here' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: i18n.t('home.draftAppeal') })).toBeNull()
  })

  it('opens Settings without an account', () => {
    aSavedRecord()
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy()
  })

  it('labels Settings "Sign in to sync" where sign-in is set up', () => {
    aSavedRecord()
    renderApp({ ...ANON, configured: true })
    expect(screen.getByRole('button', { name: /Settings/ }).textContent).toBe('SettingsSign in to sync')
  })

  it('shows Settings to a first-time visitor too, but not History', () => {
    renderApp()
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
    expect(screen.queryByText('History')).toBeNull()
  })
})
