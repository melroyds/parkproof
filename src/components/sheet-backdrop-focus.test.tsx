// @vitest-environment happy-dom
//
// A tap outside a sheet gives focus back to the button that opened it
// (accessibility). A sheet closes in the mousedown, and after a mousedown
// the browser moves focus itself: to what was pressed, or to the page when
// that can't take it. The sheet has gone and given focus back by then, so
// focus went from the button to the page: seen in Chromium on the I've left
// and share sheets. Each sheet now stops that move
// (lib/backdrop-press.ts). happy-dom never makes it, so each test checks
// that the sheet stopped it (fireEvent returns false when the default was
// prevented) as well as where focus is. The backup prompt opens by itself:
// backup-prompt.test.tsx has its own test. Each tap focuses its button
// first, as a tap does in Chrome on Android.
import { useState, type ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { DepartureFixRequest, DepartureFixState } from '../lib/departure'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { saveSession } from '../lib/storage'
import type { ParkingSession, SignatureBundle } from '../types'
import en from '../locales/en.json'
import AddEvidenceSheet from './AddEvidenceSheet'
import DepartureSheet from './DepartureSheet'
import FeedbackModal from './FeedbackModal'
import HandoverSheet from './HandoverSheet'
import RecurringOffer from './RecurringOffer'
import ShareSheet from './ShareSheet'
import WorkdayEndDialog from './WorkdayEndDialog'
import WorkdayPdfExport from './WorkdayPdfExport'

vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  isWorkdayEnabled: () => true,
}))
vi.mock('../lib/user-feedback', () => ({ submitUserFeedback: () => new Promise(() => {}) }))
vi.mock('../lib/pdf-workday', () => ({ downloadWorkdayPdf: () => true, materializeRemotePhotosBatch: async (legs: unknown) => legs }))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

/** The driver's own record, parked now, on a street swept on Tuesdays. */
const RECORD: ParkingSession = {
  id: 'rec-1',
  arrived_at: new Date(Date.now() - 30 * 60_000).toISOString(),
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
  sign_photo: 'data:image/jpeg;base64,SIGN',
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: new Date(Date.now() + 90 * 60_000).toISOString(),
  confidence: 'high',
  recurring_restrictions: [
    { kind: 'street_cleaning', days: ['TU'], start: '07:00', end: '09:00', week_of_month: [], exceptions_text: '', label: '' },
  ],
}

/** The departure sheet's GPS fix, still looking. */
const PENDING: DepartureFixState = { status: 'pending' }
const LOCATING: DepartureFixRequest = {
  current: () => PENDING,
  settled: new Promise(() => {}),
  subscribe: () => () => {},
}

const noop = () => {}

/** A screen in small: the button that opens `sheet`, still there when it closes. */
function Screen({ sheet }: { sheet: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && sheet(() => setOpen(false))}
    </>
  )
}

/** Each sheet, by its title: what renders it, and the button that opens it. */
const SHEETS: [title: string, opener: string, ui: ReactNode][] = [
  [
    en.active.iveLeft,
    'Open',
    <Screen
      sheet={(close) => (
        <DepartureSheet session={RECORD} fix={LOCATING} confirmKey="active.iveLeftConfirm" onConfirm={noop} onCancel={close} />
      )}
    />,
  ],
  [en.share.action, 'Open', <Screen sheet={(close) => <ShareSheet session={RECORD} onClose={close} />} />],
  [
    en.handover.action,
    'Open',
    <Screen sheet={(close) => <HandoverSheet session={RECORD} onAdded={noop} onShare={noop} onClose={close} />} />,
  ],
  [
    en.evidence.addCondition,
    'Open',
    <Screen sheet={(close) => <AddEvidenceSheet session={RECORD} kind="condition" onAdded={noop} onClose={close} />} />,
  ],
  [en.feedback.title, 'Open', <Screen sheet={(close) => <FeedbackModal open onClose={close} />} />],
  [en.workday.end.title, 'Open', <Screen sheet={(close) => <WorkdayEndDialog onConfirm={noop} onCancel={close} />} />],
  // These two bring their own button.
  [en.recurring.sheet.title, en.recurring.offer.cta, <RecurringOffer session={RECORD} />],
  [
    en.workday.pdf.title,
    en.workday.pdf.open,
    <WorkdayPdfExport legs={[{ ...RECORD, workday_id: 'wd-1', leg_index: 0 }]} workday={null} />,
  ],
]

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  setPhotoBackendForTests(createMemoryPhotoBackend())
  saveSession(RECORD)
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
})

describe('A tap outside a sheet gives focus back to the button that opened it', () => {
  it.each(SHEETS)('%s', async (title, openerName, ui) => {
    render(ui)
    const opener = screen.getByRole('button', { name: openerName })
    opener.focus()
    fireEvent.click(opener)
    const sheet = await screen.findByRole('dialog', { name: title })
    // The feedback form takes focus a moment after it opens.
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true))

    // On its card, nothing is stopped and nothing closes.
    expect(fireEvent.mouseDown(sheet.firstElementChild!)).toBe(true)
    expect(screen.getByRole('dialog')).toBe(sheet)

    expect(fireEvent.mouseDown(sheet)).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

describe('A tap outside a busy sheet closes nothing', () => {
  it('the share sheet, while the link is with the phone', () => {
    const signature: SignatureBundle = {
      schema: 'parkproof-evidence-v1',
      signed_at: RECORD.arrived_at,
      algorithm: 'ECDSA_SHA_256',
      key_alias: 'alias/parkproof-evidence-signing',
      canonical_payload: '{}',
      signature_base64: 'MEUCIQDexample',
    }
    const onClose = vi.fn()
    const share = vi.fn(() => new Promise<void>(() => {}))
    render(<ShareSheet session={{ ...RECORD, id: 'signed', signature }} onClose={onClose} shareNavigator={{ share }} />)
    fireEvent.click(screen.getByRole('button', { name: en.share.shareButton }))
    expect(share).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('the feedback form, while it sends', () => {
    const onClose = vi.fn()
    render(<FeedbackModal open onClose={onClose} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Hello' } })
    const send = screen.getByRole<HTMLButtonElement>('button', { name: en.feedback.send })
    fireEvent.click(send)
    expect(send.disabled).toBe(true)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
  })
})
