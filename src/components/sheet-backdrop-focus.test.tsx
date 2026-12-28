// @vitest-environment happy-dom
//
// A tap outside a sheet (lib/backdrop-press.ts, useBackdropClose).
// - It closes the sheet only as a completed click: pressed and released on
//   the backdrop (audit A11Y-08, WCAG 2.5.2). A press alone closes
//   nothing, and neither does a press that ends on the card or starts on
//   it. A browser sends the click to the element that holds both the press
//   and the release, which is the backdrop in both of those cases, so each
//   test sends the click there too.
// - A sheet holding photos or typed text ignores it, so a stray touch on
//   the dimmed area no longer throws them away. Cancel still does.
// - Closing gives focus back to the button that opened the sheet
//   (accessibility). After a mousedown the browser moves focus itself: to
//   what was pressed, or to the page when that can't take it, and a
//   backdrop can't. So the sheet stops that move on the press. happy-dom
//   never makes it, so each test checks that the sheet stopped it
//   (fireEvent returns false when the default was prevented) as well as
//   where focus is.
// The backup prompt opens by itself: backup-prompt.test.tsx has its own
// tests. Each tap focuses its button first, as a tap does in Chrome on
// Android.
import { useState, type ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { DepartureFixRequest, DepartureFixState } from '../lib/departure'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { saveSession } from '../lib/storage'
import { clickOn } from '../lib/test-support/click-on'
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
// No canvas to resize with in happy-dom.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({
    dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()),
    mediaType: 'image/jpeg',
  }),
}))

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

/** The sheet open, with focus inside it, and the button that opened it. */
async function openSheet(title: string, openerName: string, ui: ReactNode) {
  render(ui)
  const opener = screen.getByRole('button', { name: openerName })
  opener.focus()
  fireEvent.click(opener)
  const sheet = await screen.findByRole('dialog', { name: title })
  // The feedback form takes focus a moment after it opens.
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true))
  return { sheet, card: sheet.firstElementChild!, opener }
}

let memory: ReturnType<typeof createMemoryPhotoBackend>

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  memory = createMemoryPhotoBackend()
  setPhotoBackendForTests(memory)
  saveSession(RECORD)
  // No server: a handover queued here tries to sign and is told to wait.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
})
afterEach(async () => {
  cleanup()
  // Let a photo write or a delete that is still on its way land in this test's store.
  await new Promise((r) => setTimeout(r, 20))
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe('A tap outside a sheet closes it on the click, and gives focus back to the button that opened it', () => {
  it.each(SHEETS)('%s', async (title, openerName, ui) => {
    const { sheet, card, opener } = await openSheet(title, openerName, ui)

    // On its card, nothing is stopped and nothing closes.
    expect(clickOn(card)).toBe(true)
    expect(screen.getByRole('dialog')).toBe(sheet)

    // The press is stopped from moving focus, and closes nothing on its own.
    expect(fireEvent.mouseDown(sheet)).toBe(false)
    expect(screen.getByRole('dialog')).toBe(sheet)
    fireEvent.mouseUp(sheet)
    expect(screen.getByRole('dialog')).toBe(sheet)
    // The click closes it.
    fireEvent.click(sheet)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})

describe('A press and a release that are not both on the backdrop close nothing', () => {
  it.each(SHEETS)('%s', async (title, openerName, ui) => {
    const { sheet, card } = await openSheet(title, openerName, ui)

    // Pressed on the backdrop, released on the card (a finger that slid back on).
    fireEvent.mouseDown(sheet)
    fireEvent.mouseUp(card)
    fireEvent.click(sheet)
    expect(screen.getByRole('dialog')).toBe(sheet)

    // Pressed on the card, released on the backdrop (a scroll or a drag that ran off it).
    fireEvent.mouseDown(card)
    fireEvent.mouseUp(sheet)
    fireEvent.click(sheet)
    expect(screen.getByRole('dialog')).toBe(sheet)

    // A click with no press before it (one a script or an assistive tool sends).
    fireEvent.click(sheet)
    expect(screen.getByRole('dialog')).toBe(sheet)

    // And a whole click outside still closes it afterwards.
    clickOn(sheet)
    expect(screen.queryByRole('dialog')).toBeNull()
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
    expect(clickOn(screen.getByRole('dialog'))).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('the feedback form, while it sends', () => {
    const onClose = vi.fn()
    render(<FeedbackModal open onClose={onClose} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Hello' } })
    const send = screen.getByRole<HTMLButtonElement>('button', { name: en.feedback.send })
    fireEvent.click(send)
    // Busy: aria-disabled, so it keeps focus (audit A11Y-05).
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(clickOn(screen.getByRole('dialog'))).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('A tap outside a sheet that holds photos or typed text keeps them: only Cancel throws them away', () => {
  /** A photo from the camera for one tile of an open grid. */
  function takePhoto(sheet: HTMLElement, role: string, text: string) {
    const input = sheet.querySelector<HTMLInputElement>(`input[data-role="${role}"]`)!
    fireEvent.change(input, { target: { files: [new File([text], `${text}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })] } })
  }

  it('the condition photo sheet: a photo taken stays, focus stays inside, and Cancel deletes it', async () => {
    const onClose = vi.fn()
    render(<AddEvidenceSheet session={RECORD} kind="condition" onAdded={noop} onClose={onClose} />)
    const sheet = screen.getByRole('dialog')
    takePhoto(sheet, 'condition-front', 'scratch-on-bumper')
    await within(sheet).findByText(en.photoGrid.saved)
    expect(memory.records.size).toBe(1)
    const inside = document.activeElement
    expect(clickOn(sheet)).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBe(sheet)
    expect(document.activeElement).toBe(inside)
    await new Promise((r) => setTimeout(r, 20))
    expect(memory.records.size).toBe(1)
    expect(within(sheet).getByText(en.photoGrid.saved)).toBeTruthy()

    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(memory.records.size).toBe(0))
  })

  it('the condition photo sheet: a note typed, with no photo, stays too', () => {
    const onClose = vi.fn()
    render(<AddEvidenceSheet session={RECORD} kind="condition" onAdded={noop} onClose={onClose} />)
    const note = screen.getByLabelText(en.logger.condition.noteLabel)
    fireEvent.change(note, { target: { value: 'Dent on the rear door' } })
    clickOn(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    expect((note as HTMLTextAreaElement).value).toBe('Dent on the rear door')
    // Spaces alone are nothing to lose.
    fireEvent.change(note, { target: { value: '   ' } })
    clickOn(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('the proof photo sheet: a photo taken stays', async () => {
    const onClose = vi.fn()
    render(<AddEvidenceSheet session={RECORD} kind="compliance" onAdded={noop} onClose={onClose} />)
    const sheet = screen.getByRole('dialog')
    takePhoto(sheet, 'compliance', 'meter-ticket')
    await waitFor(() => expect(memory.records.size).toBe(1))
    clickOn(sheet)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBe(sheet)
  })

  it("I've left: a return photo taken stays, and Cancel deletes it", async () => {
    const onCancel = vi.fn()
    render(<DepartureSheet session={RECORD} fix={LOCATING} confirmKey="active.iveLeftConfirm" onConfirm={noop} onCancel={onCancel} />)
    const sheet = screen.getByRole('dialog')
    const toggle = within(sheet).getByRole('button', { name: new RegExp('^' + en.departure.condition.toggle.replace(/[()]/g, '\\$&')) })
    fireEvent.click(toggle)
    takePhoto(sheet, 'return-front', 'front-on-return')
    await within(sheet).findByText(en.photoGrid.saved)
    clickOn(sheet)
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBe(sheet)
    await new Promise((r) => setTimeout(r, 20))
    expect(memory.records.size).toBe(1)

    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(memory.records.size).toBe(0))
  })

  it("I've left, with no photo taken: a tap outside still cancels", () => {
    const onCancel = vi.fn()
    render(<DepartureSheet session={RECORD} fix={LOCATING} confirmKey="active.iveLeftConfirm" onConfirm={noop} onCancel={onCancel} />)
    clickOn(screen.getByRole('dialog'))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('the handover sheet: a name typed stays until it is handed over', () => {
    const onClose = vi.fn()
    render(<HandoverSheet session={RECORD} onAdded={noop} onShare={noop} onClose={onClose} />)
    const name = screen.getByLabelText(en.handover.nameLabel) as HTMLInputElement
    fireEvent.change(name, { target: { value: 'Alex' } })
    clickOn(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    expect(name.value).toBe('Alex')
    // Handed over, nothing is left to lose: a tap outside closes it.
    fireEvent.click(screen.getByRole('button', { name: en.handover.submit }))
    expect(screen.getByRole('status')).toBeTruthy()
    clickOn(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Found in the code review: the weekly reminder sheet closed on one tap outside after a name was typed.
  it('the weekly reminder sheet: a change to any field stays, and Cancel throws it away', async () => {
    render(<RecurringOffer session={RECORD} />)
    const open = () => fireEvent.click(screen.getByRole('button', { name: en.recurring.offer.cta }))
    open()
    let sheet = await screen.findByRole('dialog', { name: en.recurring.sheet.title })
    // Unchanged, a tap outside still closes it.
    clickOn(sheet)
    expect(screen.queryByRole('dialog')).toBeNull()

    open()
    sheet = await screen.findByRole('dialog', { name: en.recurring.sheet.title })
    const name = within(sheet).getByLabelText(en.recurring.field.label) as HTMLInputElement
    fireEvent.change(name, { target: { value: 'Street sweeping outside the gym' } })
    expect(clickOn(sheet)).toBe(false)
    expect(screen.getByRole('dialog')).toBe(sheet)
    expect(name.value).toBe('Street sweeping outside the gym')
    // A day, not typed text, counts too.
    fireEvent.change(name, { target: { value: '' } })
    clickOn(sheet)
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    sheet = await screen.findByRole('dialog', { name: en.recurring.sheet.title })
    fireEvent.click(within(sheet).getByRole('checkbox', { name: en.recurring.days.WE }))
    clickOn(sheet)
    expect(screen.getByRole('dialog')).toBe(sheet)
    // Cancel closes it, and the change is gone.
    fireEvent.click(within(sheet).getByRole('button', { name: en.common.cancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    sheet = await screen.findByRole('dialog', { name: en.recurring.sheet.title })
    expect((within(sheet).getByRole('checkbox', { name: en.recurring.days.WE }) as HTMLInputElement).checked).toBe(false)
  })

  it('the feedback form: a message typed stays, and so does an email alone; Cancel closes it', () => {
    const onClose = vi.fn()
    render(<FeedbackModal open onClose={onClose} />)
    const [message] = screen.getAllByRole('textbox') as HTMLTextAreaElement[]
    fireEvent.change(message, { target: { value: 'The sign reader missed the clearway' } })
    clickOn(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.change(message, { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(new RegExp(en.feedback.emailLabel)), { target: { value: 'driver@example.com' } })
    clickOn(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.common.cancel }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
