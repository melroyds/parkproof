// @vitest-environment happy-dom
//
// Failures and warnings that come while the driver waits (audit A11Y-04):
// a photo that can't be read, camera access turned off, a photo that could
// be clearer, a PDF that couldn't be made, an export or a Delete forever
// that failed, a photo that didn't back up. Each lands in a live region
// that was on the page before it, so a screen reader says it: a region
// that arrives with its text already in it isn't read out. Failures are
// alerts. The quality warning and the photo line are status messages: the
// first only informs, the second comes from an upload in the background.
// Home's "couldn't load your records" banner is checked in App.test.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import type { QualityResult } from '../lib/photo-quality'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { saveSession, updateSession } from '../lib/storage'
import type { AppealDraft, ParkingSession } from '../types'
import AppealFlow from './AppealFlow'
import AuthSettings from './AuthSettings'
import SessionDetail from './SessionDetail'
import SignScanner from './SignScanner'

const mocks = vi.hoisted(() => ({
  quality: null as unknown,
  makePdf: vi.fn((...args: unknown[]): void => {
    void args
    throw new Error('jsPDF could not draw the page')
  }),
  exportCloudData: vi.fn(async (): Promise<unknown> => {
    throw new Error('API 503')
  }),
  deleteAccount: vi.fn(async (): Promise<void> => {
    throw new Error('API 500')
  }),
}))
// No canvas to resize with in happy-dom. A file named "broken…" can't be read.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => {
    if (file.name.startsWith('broken')) throw new Error('undecodable')
    return { dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()), mediaType: 'image/jpeg' }
  },
}))
vi.mock('../lib/photo-quality', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/photo-quality')>()),
  analyseSignPhoto: async () => mocks.quality,
}))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('../lib/pdf', () => ({
  materializeRemotePhotos: async (session: unknown) => session,
  materializeRemotePhotosBatch: async (sessions: unknown) => sessions,
  pdfPhotoRoles: () => [],
  withLocalEvidence: (sessions: unknown) => sessions,
  downloadPdf: mocks.makePdf,
  downloadAppealPdf: mocks.makePdf,
  downloadFullExportPdf: mocks.makePdf,
}))
vi.mock('../lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/sync')>()),
  exportCloudData: mocks.exportCloudData,
  deleteAccount: mocks.deleteAccount,
}))
vi.mock('../lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/claude')>()),
  draftAppeal: async (): Promise<AppealDraft> => ({
    ticket_summary: '',
    appeal_subject: 'Notice 1',
    appeal_letter: 'Dear Sir or Madam',
    evidence_strength: 'moderate',
    notes: '',
  }),
}))

const RECORD: ParkingSession = {
  id: 'rec-live',
  arrived_at: '2026-10-25T01:31:20.000Z',
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St', source: 'gps', accuracy_meters: 8 },
  sign_photo: null,
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: '2026-10-25T03:31:20.000Z',
  confidence: 'high',
  ended_at: '2026-10-25T02:55:40.000Z',
}
const noop = () => {}

function show(ui: ReactNode, signedIn = false) {
  const user = signedIn ? ({ userId: 'u-1', email: 'driver@example.com' } as AuthContextValue['user']) : null
  const auth: AuthContextValue = { user, loading: false, configured: signedIn, refresh: async () => {}, signOut: noop }
  return render(<AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>)
}

/** The regions of this kind on the page now. */
const regions = (role: 'alert' | 'status') => screen.queryAllByRole(role)

/** `text` shows inside one of `before`: a region of that kind that was on the page before it came. */
async function expectReadOut(role: 'alert' | 'status', before: HTMLElement[], text: string) {
  const message = await screen.findByText(text)
  const region = message.closest<HTMLElement>(`[role="${role}"]`)
  expect(region, `"${text}" is inside a ${role} region`).not.toBeNull()
  expect(before, `the ${role} region holding "${text}" was there before it`).toContain(region)
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  mocks.quality = null
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
  // No location: the scan choices show with nothing above them.
  Object.defineProperty(navigator, 'permissions', {
    value: { query: vi.fn(async () => ({ state: 'denied' })) },
    configurable: true,
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setPhotoBackendForTests(null)
})

describe('The scan screen', () => {
  async function openScanner() {
    await act(async () => {
      render(<SignScanner onCapture={noop} onReuseSession={noop} onNoSignScan={noop} onCancel={noop} />)
    })
  }
  const cameraInput = () => document.querySelectorAll<HTMLInputElement>('input[type="file"]')[2]
  const libraryInput = () => document.querySelectorAll<HTMLInputElement>('input[type="file"]')[3]

  it('a photo that can\'t be read: said in an alert region that was there before', async () => {
    await openScanner()
    const before = regions('alert')
    fireEvent.change(libraryInput(), { target: { files: [new File(['?'], 'broken.heic', { type: 'image/heic' })] } })
    await expectReadOut('alert', before, i18n.t('scanner.couldntReadPhoto'))
  })

  it('back from the camera with no photo: the hint is said in an alert region that was there before', async () => {
    await openScanner()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${i18n.t('scanner.takePhoto')}`) }))
    const before = regions('alert')
    window.dispatchEvent(new Event('focus'))
    await expectReadOut('alert', before, i18n.t('scanner.cameraDeniedTitle'))
  })

  it('a photo that could be clearer: the warning comes with the photo, into a status region that was there before', async () => {
    mocks.quality = {
      verdict: 'blurry',
      message: 'Photo looks blurry.',
      diagnostics: { width: 1200, height: 900, meanLuminance: 120, sharpness: 4 },
    } satisfies QualityResult
    await openScanner()
    const before = regions('status')
    fireEvent.change(cameraInput(), { target: { files: [new File(['sign'], 'sign.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('img', { name: i18n.t('scanner.previewAlt') })
    await expectReadOut('status', before, i18n.t('scanner.qualityHeader'))
    expect(screen.getByText(i18n.t('scanner.qualityBlurry')).closest('[role="status"]')).toBe(
      screen.getByText(i18n.t('scanner.qualityHeader')).closest('[role="status"]'),
    )
  })

  it('a clear photo: the status region stays empty', async () => {
    mocks.quality = { verdict: 'ok', message: null, diagnostics: { width: 1200, height: 900, meanLuminance: 120, sharpness: 140 } }
    await openScanner()
    const [region] = regions('status')
    fireEvent.change(cameraInput(), { target: { files: [new File(['sign'], 'sign.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('img', { name: i18n.t('scanner.previewAlt') })
    expect(region.isConnected).toBe(true)
    expect(region.textContent).toBe('')
  })
})

describe('The record screen', () => {
  it('a PDF that could not be made: said in an alert region that was there before', async () => {
    saveSession(RECORD)
    show(<SessionDetail session={RECORD} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />)
    const before = regions('alert')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('session.exportAsPdf') }))
    await expectReadOut('alert', before, i18n.t('session.pdfErrorHeader'))
  })

  it('a photo that did not back up, flagged while the screen is open: said in a status region that was there before', async () => {
    saveSession(RECORD)
    show(<SessionDetail session={RECORD} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />, true)
    expect(screen.queryByText(i18n.t('session.photoSyncFailed'))).toBeNull()
    const before = regions('status')
    act(() => void updateSession(RECORD.id, { photo_sync_failed: true }))
    await expectReadOut('status', before, i18n.t('session.photoSyncFailed'))
  })

  it('signed out, there is no photo line: no upload runs, so its Retry would do nothing', () => {
    saveSession({ ...RECORD, photo_sync_failed: true })
    show(<SessionDetail session={{ ...RECORD, photo_sync_failed: true }} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />)
    expect(screen.queryByText(i18n.t('session.photoSyncFailed'))).toBeNull()
  })
})

describe('The appeal letter', () => {
  it('a PDF that could not be made: said in an alert region that was there before', async () => {
    saveSession(RECORD)
    show(<AppealFlow session={RECORD} initialNotice={{ dataUrl: 'data:image/jpeg;base64,AAAA', mediaType: 'image/jpeg' }} onBack={noop} />)
    const download = await screen.findByRole('button', { name: i18n.t('appeal.downloadPdf') })
    const before = regions('alert')
    fireEvent.click(download)
    await expectReadOut('alert', before, i18n.t('session.pdfErrorHeader'))
  })
})

describe('Account', () => {
  it('an export that failed: said in an alert region that was there before', async () => {
    show(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, true)
    const before = regions('alert')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('settings.exportCta') }))
    await expectReadOut('alert', before, i18n.t('errors.exportFailed'))
  })

  it('a Delete forever that failed: said in an alert region there from the confirm step on', async () => {
    show(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, true)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('settings.deleteStart') }))
    fireEvent.change(screen.getByLabelText(i18n.t('settings.deleteConfirmLabel', { word: i18n.t('settings.deleteConfirmWord') })), { target: { value: 'DELETE' } })
    const before = regions('alert')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('settings.deleteForever') }))
    await expectReadOut('alert', before, i18n.t('errors.deleteAccountFailed'))
    await waitFor(() => expect(mocks.deleteAccount).toHaveBeenCalledTimes(1))
  })
})
