// @vitest-environment happy-dom
//
// A button that goes off because it was tapped, while it works, keeps focus
// (audit A11Y-05). Chrome takes focus off a disabled button and drops it to
// the page, so a driver waiting on Export as PDF, or on Delete forever, lost
// their place, and with A11Y-04 a failure that came then was read out to
// nobody in particular. Each of these is now aria-disabled while it works
// (it looks the same), keeps focus, and ignores another tap (Button.tsx's
// rule). happy-dom keeps focus on a disabled button, so each test checks the
// attribute itself: aria-disabled on, disabled off.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import { RECORD_STATUS_ID } from '../lib/focus-targets'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { blankRule } from '../lib/recurring'
import { getSession, saveSession } from '../lib/storage'
import type { AppealDraft, ParkingSession, SignatureBundle } from '../types'
import type { DepartureFixRequest, SettledFixState } from '../lib/departure'
import AboutFeatures from './AboutFeatures'
import AddEvidenceSheet from './AddEvidenceSheet'
import AppealFlow from './AppealFlow'
import AuthFlow from './AuthFlow'
import AuthSettings from './AuthSettings'
import FeedbackModal from './FeedbackModal'
import PushReconnect from './PushReconnect'
import RecurringRuleEditor from './RecurringRuleEditor'
import SessionDetail from './SessionDetail'
import Settings from './Settings'
import ShareSheet from './ShareSheet'
import WorkdayReadinessNote from './WorkdayReadinessNote'
import WorkdayStart from './WorkdayStart'

/** A promise the test settles, and how many times the work was started. */
function gate<T>() {
  let open!: (value: T) => void
  let calls = 0
  let promise = new Promise<T>((resolve) => {
    open = resolve
  })
  return {
    start: () => {
      calls++
      return promise
    },
    open: (value: T) => open(value),
    calls: () => calls,
    reset: () => {
      calls = 0
      promise = new Promise<T>((resolve) => {
        open = resolve
      })
    },
  }
}

const g = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof gate<unknown>>>)
/** Whether this browser holds a push subscription, as hasActiveSubscription answers. */
const browser = vi.hoisted(() => ({ subscribed: false }))

vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
// No canvas to resize with in happy-dom.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({ dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()), mediaType: 'image/jpeg' }),
}))
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: (session: unknown) => g.pdf.start().then(() => session),
  pdfPhotoRoles: () => [],
  downloadPdf: () => {},
  downloadAppealPdf: () => {},
}))
vi.mock('../lib/evidence-bundle', async (original) => ({
  ...(await original<typeof import('../lib/evidence-bundle')>()),
  collectEvidenceFile: () => g.evidenceFile.start(),
}))
vi.mock('../lib/sync', async (original) => ({
  ...(await original<typeof import('../lib/sync')>()),
  exportCloudData: () => g.exportData.start(),
  deleteAccount: () => g.deleteAccount.start(),
  mirrorSessionToCloud: () => g.mirror.start(),
  mirrorSessionUpdateToCloud: () => {},
}))
vi.mock('../lib/auth', async (original) => ({
  ...(await original<typeof import('../lib/auth')>()),
  signIn: () => g.signIn.start(),
  signUp: () => g.signUp.start(),
  confirmSignUp: () => g.confirmSignUp.start(),
  resendConfirmationCode: () => g.resend.start(),
  forgotPassword: () => g.forgot.start(),
  confirmForgotPassword: () => g.confirmForgot.start(),
}))
vi.mock('../lib/federated-auth', async (original) => ({
  ...(await original<typeof import('../lib/federated-auth')>()),
  federationConfigured: () => false,
}))
vi.mock('../lib/push', async (original) => ({
  ...(await original<typeof import('../lib/push')>()),
  getPushPermissionState: () => 'default',
  hasActiveSubscription: async () => browser.subscribed,
  subscribeToPush: () => g.subscribe.start(),
  reconnectPush: () => g.reconnect.start(),
}))
vi.mock('../lib/user-feedback', () => ({ submitUserFeedback: () => g.feedback.start() }))
vi.mock('../lib/recurring-reminders', async (original) => ({
  ...(await original<typeof import('../lib/recurring-reminders')>()),
  ensureReminderPermission: () => g.permission.start(),
}))
vi.mock('../lib/claude', async (original) => ({
  ...(await original<typeof import('../lib/claude')>()),
  draftAppeal: async (): Promise<AppealDraft> => ({
    ticket_summary: '',
    appeal_subject: 'Notice 1',
    appeal_letter: 'Dear Sir or Madam',
    evidence_strength: 'moderate',
    notes: '',
  }),
}))

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars)
const noop = () => {}
const OUT: AuthContextValue = { user: null, loading: false, configured: true, refresh: async () => {}, signOut: noop }
const IN: AuthContextValue = { ...OUT, user: { userId: 'u-1', email: 'driver@example.com' } as AuthContextValue['user'] }
const withAuth = (ui: ReactNode, auth = OUT) => <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>

const SIGNATURE: SignatureBundle = {
  schema: 'parkproof-evidence-v1',
  signed_at: '2026-10-25T01:31:24.000Z',
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'alias/parkproof-evidence-signing',
  canonical_payload: JSON.stringify({ schema: 'parkproof-evidence-v1', session_id: 'rec-busy', signed_at: '2026-10-25T01:31:24.000Z' }),
  signature_base64: 'MEUCIQDexample',
}
const RECORD: ParkingSession = {
  id: 'rec-busy',
  arrived_at: '2026-10-25T01:31:20.000Z',
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
  sign_photo: null,
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: '2026-10-25T03:31:20.000Z',
  confidence: 'high',
  ended_at: '2026-10-25T02:55:40.000Z',
  signature: SIGNATURE,
}

/** A tap the way a finger or a keyboard gives it: focus on the button, then its click. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

/** Busy: off as aria-disabled, never disabled, and focus still on it. */
function expectBusyWithFocus(button: HTMLElement) {
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect((button as HTMLButtonElement).disabled).toBe(false)
  expect(document.activeElement).toBe(button)
}

function openRecord(record: ParkingSession, auth = OUT) {
  saveSession(record)
  render(withAuth(<SessionDetail session={record} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />, auth))
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  browser.subscribed = false
  for (const name of ['pdf', 'evidenceFile', 'exportData', 'deleteAccount', 'mirror', 'signIn', 'signUp', 'confirmSignUp', 'resend', 'forgot', 'confirmForgot', 'subscribe', 'reconnect', 'feedback', 'permission']) {
    g[name] = gate<unknown>()
  }
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:busy')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe('the record screen', () => {
  it('Export as PDF keeps focus while it builds, and ignores another tap', async () => {
    openRecord(RECORD)
    // The screen loads the PDF code as it opens: let that land first, or the
    // tap's own load of it overlaps and gets the real file (CLAUDE.md, Gotchas).
    await vi.dynamicImportSettled()
    const button = screen.getByRole('button', { name: t('session.exportAsPdf') })
    tap(button)
    await waitFor(() => expect(g.pdf.calls()).toBe(1))
    expect(button.textContent).toBe(t('session.buildingPdf'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    await act(async () => {})
    expect(g.pdf.calls()).toBe(1)
    await act(async () => g.pdf.open(undefined))
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(button)
  })

  it('Download evidence file keeps focus while it builds, and ignores another tap', async () => {
    openRecord(RECORD)
    const button = screen.getByRole('button', { name: t('evidenceFile.download') })
    tap(button)
    expect(button.textContent).toBe(t('evidenceFile.busy'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    expect(g.evidenceFile.calls()).toBe(1)
  })

  it("a photo's Retry keeps focus while it uploads, then hands it to the record's status once the line has gone", async () => {
    openRecord({ ...RECORD, photo_sync_failed: true }, IN)
    const retry = screen.getByRole('button', { name: t('session.photoSyncRetry') })
    tap(retry)
    expectBusyWithFocus(retry)
    fireEvent.click(retry)
    expect(g.mirror.calls()).toBe(1)
    await act(async () => g.mirror.open({ photoFailed: false }))
    expect(getSession(RECORD.id)?.photo_sync_failed).toBe(false)
    expect(screen.queryByRole('button', { name: t('session.photoSyncRetry') })).toBeNull()
    expect(document.activeElement?.id).toBe(RECORD_STATUS_ID)
  })

  it('a Retry that fails keeps its line, and focus on Retry', async () => {
    openRecord({ ...RECORD, photo_sync_failed: true }, IN)
    const retry = screen.getByRole('button', { name: t('session.photoSyncRetry') })
    tap(retry)
    await act(async () => g.mirror.open({ photoFailed: true }))
    expect(retry.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(retry)
  })
})

describe('the appeal letter', () => {
  it('Download PDF keeps focus while it builds, and ignores another tap', async () => {
    saveSession(RECORD)
    render(withAuth(<AppealFlow session={RECORD} initialNotice={{ dataUrl: 'data:image/jpeg;base64,AAAA', mediaType: 'image/jpeg' }} onBack={noop} />))
    const button = await screen.findByRole('button', { name: t('appeal.downloadPdf') })
    tap(button)
    await waitFor(() => expect(g.pdf.calls()).toBe(1))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    await act(async () => {})
    expect(g.pdf.calls()).toBe(1)
  })
})

describe('Account', () => {
  it('the export keeps focus while it builds, and ignores another tap', () => {
    render(withAuth(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, IN))
    const button = screen.getByRole('button', { name: t('settings.exportCta') })
    tap(button)
    expect(button.textContent).toBe(t('settings.exportBuilding'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    expect(g.exportData.calls()).toBe(1)
  })

  it('Delete forever keeps focus while it deletes, and ignores another tap', () => {
    render(withAuth(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, IN))
    fireEvent.click(screen.getByRole('button', { name: t('settings.deleteStart') }))
    const forever = screen.getByRole('button', { name: t('settings.deleteForever') })
    // Off until the word is typed: that one stays disabled.
    expect((forever as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(t('settings.deleteConfirmLabel', { word: t('settings.deleteConfirmWord') })), { target: { value: 'DELETE' } })
    tap(forever)
    expect(forever.textContent).toBe(t('settings.deleting'))
    expectBusyWithFocus(forever)
    fireEvent.click(forever)
    expect(g.deleteAccount.calls()).toBe(1)
  })
})

describe('Settings', () => {
  it('Save name, off once saved, keeps focus where "Saved" is read out, and ignores a tap with nothing to save', () => {
    render(withAuth(<Settings onBack={noop} onOpenAccount={noop} onSignIn={noop} onOpenPrivacy={noop} />))
    const save = screen.getByRole('button', { name: t('prefs.saveName') })
    tap(save)
    expect(screen.getByRole('status').textContent).toBe('')
    fireEvent.change(screen.getByLabelText(new RegExp(t('prefs.driverNameLabel'))), { target: { value: 'Sam' } })
    tap(save)
    expect(screen.getByRole('status').textContent).toBe(t('prefs.saved'))
    expectBusyWithFocus(save)
  })
})

describe('sign-in', () => {
  it('Sign in keeps focus while it signs in, and neither a tap nor Enter sends it again', () => {
    render(withAuth(<AuthFlow onDone={noop} onCancel={noop} />))
    fireEvent.change(screen.getByLabelText(t('auth.email')), { target: { value: 'driver@example.com' } })
    fireEvent.change(screen.getByLabelText(t('auth.password')), { target: { value: 'longpassword1' } })
    const button = screen.getByRole('button', { name: t('auth.signInBtn') })
    tap(button)
    expect(button.textContent).toBe(t('auth.signingIn'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    fireEvent.submit(button.closest('form')!)
    expect(g.signIn.calls()).toBe(1)
  })

  /** The sign-up step, filled in. */
  function toSignUp() {
    render(withAuth(<AuthFlow onDone={noop} onCancel={noop} />))
    fireEvent.click(screen.getByRole('button', { name: t('auth.noAccount') }))
    fireEvent.change(screen.getByLabelText(t('auth.email')), { target: { value: 'driver@example.com' } })
    // On sign-up the password's label carries its help line too.
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('auth.password')}`)), { target: { value: 'longpassword1' } })
    return screen.getByRole('button', { name: t('auth.createAccountBtn') })
  }

  /** On to the verify step. */
  async function toVerify() {
    fireEvent.click(toSignUp())
    await act(async () => g.signUp.open({ userSub: 'u-1' }))
    fireEvent.change(screen.getByLabelText(t('auth.verificationCode')), { target: { value: '123456' } })
  }

  it('Create account keeps focus while it creates the account, and neither a tap nor Enter sends it again', () => {
    const create = toSignUp()
    tap(create)
    expect(create.textContent).toBe(t('auth.creatingAccount'))
    expectBusyWithFocus(create)
    fireEvent.click(create)
    fireEvent.submit(create.closest('form')!)
    expect(g.signUp.calls()).toBe(1)
  })

  it('Verify keeps focus while it checks the code, and neither a tap nor Enter sends it again', async () => {
    await toVerify()
    const verify = screen.getByRole('button', { name: t('auth.verifyBtn') })
    tap(verify)
    expect(verify.textContent).toBe(t('auth.verifying'))
    expectBusyWithFocus(verify)
    fireEvent.click(verify)
    fireEvent.submit(verify.closest('form')!)
    expect(g.confirmSignUp.calls()).toBe(1)
  })

  it('Re-send the code keeps focus while it sends, and ignores another tap', async () => {
    await toVerify()
    const resend = screen.getByRole('button', { name: t('auth.resendCode') })
    tap(resend)
    expectBusyWithFocus(resend)
    fireEvent.click(resend)
    expect(g.resend.calls()).toBe(1)
  })

  it('Send reset code, then Reset password, each keep focus while they work', async () => {
    render(withAuth(<AuthFlow onDone={noop} onCancel={noop} />))
    fireEvent.click(screen.getByRole('button', { name: t('auth.forgotPasswordLink') }))
    fireEvent.change(screen.getByLabelText(t('auth.email')), { target: { value: 'driver@example.com' } })
    const send = screen.getByRole('button', { name: t('auth.sendResetCode') })
    tap(send)
    expect(send.textContent).toBe(t('auth.sending'))
    expectBusyWithFocus(send)
    fireEvent.submit(send.closest('form')!)
    expect(g.forgot.calls()).toBe(1)

    await act(async () => g.forgot.open(undefined))
    fireEvent.change(screen.getByLabelText(t('auth.codeFromEmail')), { target: { value: '123456' } })
    fireEvent.change(screen.getByLabelText(t('auth.newPassword')), { target: { value: 'longpassword2' } })
    const reset = screen.getByRole('button', { name: t('auth.resetPasswordBtn') })
    tap(reset)
    expect(reset.textContent).toBe(t('auth.saving'))
    expectBusyWithFocus(reset)
    fireEvent.submit(reset.closest('form')!)
    expect(g.confirmForgot.calls()).toBe(1)
  })
})

describe('push and reminders', () => {
  it('Reconnect keeps focus while it reconnects, and ignores another tap', () => {
    render(<PushReconnect />)
    const button = screen.getByRole('button', { name: t('reminders.reconnect.cta') })
    tap(button)
    expect(button.textContent).toBe(t('reminders.reconnect.busy'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    expect(g.reconnect.calls()).toBe(1)
  })

  it("About's Enable keeps focus while it asks, then hands it to the line that says push is on", async () => {
    render(<AboutFeatures onBack={noop} onTryIt={noop} />)
    await act(async () => {})
    const button = screen.getByRole('button', { name: t('about.push.enable') })
    tap(button)
    expect(button.textContent).toBe(t('about.push.requesting'))
    expectBusyWithFocus(button)
    fireEvent.click(button)
    expect(g.subscribe.calls()).toBe(1)
    await act(async () => g.subscribe.open({ ok: true }))
    expect(document.activeElement?.textContent).toBe(t('about.push.subscribed'))
  })

  it("About's failed Reconnect hands focus to Try again, which takes its place", async () => {
    browser.subscribed = true
    render(<AboutFeatures onBack={noop} onTryIt={noop} />)
    const reconnect = await screen.findByRole('button', { name: t('reminders.reconnect.cta') })
    tap(reconnect)
    // The failed reconnect took the subscription with it.
    browser.subscribed = false
    await act(async () => g.reconnect.open({ ok: false, reason: 'subscribe_failed' }))
    const retry = await screen.findByRole('button', { name: t('about.push.errorRetry') })
    expect(document.activeElement).toBe(retry)
  })

  it("the weekly editor's Save keeps focus while it asks for notifications, and ignores another tap", () => {
    const rule = blankRule({ id: 'aaaaaaaa-2222-4111-8111-111111111111', now: Date.now(), timezone: 'Australia/Melbourne', address: null })
    render(<RecurringRuleEditor initial={{ ...rule, push: true }} isNew onSaved={noop} onCancel={noop} />)
    const save = screen.getByRole('button', { name: t('common.save') })
    tap(save)
    expectBusyWithFocus(save)
    fireEvent.click(save)
    expect(g.permission.calls()).toBe(1)
  })
})

describe('sheets', () => {
  it('Share link keeps focus, inside the sheet, while the link is with the phone', () => {
    const share = vi.fn(() => new Promise<void>(() => {}))
    render(<ShareSheet session={{ ...RECORD, ended_at: undefined }} onClose={noop} shareNavigator={{ share }} />)
    const dialog = screen.getByRole('dialog')
    const button = within(dialog).getByRole('button', { name: t('share.shareButton') })
    tap(button)
    expectBusyWithFocus(button)
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.click(button)
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('the feedback form\'s Send keeps focus while it sends, then hands it to the thank-you', async () => {
    render(<FeedbackModal open onClose={noop} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Hello' } })
    const send = screen.getByRole('button', { name: t('feedback.send') })
    tap(send)
    expectBusyWithFocus(send)
    fireEvent.click(send)
    expect(g.feedback.calls()).toBe(1)
    await act(async () => g.feedback.open(undefined))
    expect(document.activeElement?.textContent).toBe(t('feedback.successTitle'))
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })
})

describe('the add-photo sheet', () => {
  it('Add to record keeps focus, inside the sheet, while it adds', async () => {
    const parked = { ...RECORD, ended_at: undefined, expires_at: new Date(Date.now() + 60 * 60_000).toISOString() }
    saveSession(parked)
    render(<AddEvidenceSheet session={parked} kind="condition" onAdded={noop} onClose={noop} />)
    const sheet = screen.getByRole('dialog')
    const input = sheet.querySelector<HTMLInputElement>('input[data-role="condition-front"]')!
    fireEvent.change(input, { target: { files: [new File(['scratch'], 'scratch.jpg', { type: 'image/jpeg', lastModified: Date.now() })] } })
    await within(sheet).findByText(t('photoGrid.saved'))
    const add = within(sheet).getByRole('button', { name: t('evidence.addToRecord') })
    tap(add)
    // Busy from the tap until the photos it waits for are in.
    expect(add.textContent).toBe(t('evidence.adding'))
    expectBusyWithFocus(add)
    expect(sheet.contains(document.activeElement)).toBe(true)
    await act(async () => {})
  })
})

describe('workday mode (off in production)', () => {
  const env = () => () => ({ iosBrowserTab: false, pushSupported: true, permission: 'granted' as NotificationPermission, pushTurnedOff: false })
  const OK_FIX: SettledFixState = { status: 'ok', fix: { lat: -27.47, lng: 153.02, accuracy_meters: 9, received_at: Date.now() } }
  const okFix = (): DepartureFixRequest => ({ current: () => OK_FIX, settled: Promise.resolve(OK_FIX), subscribe: () => () => {} })

  it('Start workday keeps focus once tapped, until Home takes over, and ignores another tap', async () => {
    const onStart = vi.fn()
    render(
      <WorkdayStart
        activeRecord={null}
        firstWorkday
        onStart={onStart}
        onBack={noop}
        locate={okFix}
        lookup={async () => ({ address: 'Queen St', road: 'Queen St', suburb: 'Brisbane City', state_code: 'AU-QLD' })}
        readinessEnv={env()}
      />,
    )
    const start = await screen.findByRole('button', { name: t('workday.start.button') })
    tap(start)
    expectBusyWithFocus(start)
    fireEvent.click(start)
    expect(onStart).toHaveBeenCalledTimes(1)
  })

  it('"Use the car\'s current park as the first stop" keeps focus once tapped, and ignores another tap', async () => {
    const onStart = vi.fn()
    const parked = { ...RECORD, ended_at: undefined, place: { state_code: 'AU-QLD' } } as ParkingSession
    render(
      <WorkdayStart
        activeRecord={parked}
        firstWorkday
        onStart={onStart}
        onBack={noop}
        locate={okFix}
        lookup={async () => ({ address: 'Queen St', road: 'Queen St', suburb: 'Brisbane City', state_code: 'AU-QLD' })}
        readinessEnv={env()}
      />,
    )
    const useCurrent = await screen.findByRole('button', { name: t('workday.start.useCurrent') })
    tap(useCurrent)
    expectBusyWithFocus(useCurrent)
    fireEvent.click(useCurrent)
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onStart).toHaveBeenCalledWith({ jurisdiction: 'QLD', firstStopId: RECORD.id })
  })

  it('"Turn on notifications" keeps focus while it asks, and ignores another tap', () => {
    let asks = 0
    render(<WorkdayReadinessNote readiness="ask" onAllow={() => { asks++; return new Promise<void>(() => {}) }} />)
    const allow = screen.getByRole('button', { name: t('workday.ready.allow') })
    tap(allow)
    expectBusyWithFocus(allow)
    fireEvent.click(allow)
    expect(asks).toBe(1)
  })
})
