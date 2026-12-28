// @vitest-environment happy-dom
//
// AppealFlow from the notice lookup (build spec T8 item 5): with an
// `initialNotice` the flow skips capture and drafts from that photo at
// once, exactly once even under StrictMode's double effects; it passes on
// the notice's date and time as the driver left them there; the review
// never shows the model's "Strong evidence" style verdict; and the back
// link can be relabelled for the screen the driver came from.
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { AppealDraft, ParkingSession } from '../types'
import AppealFlow from './AppealFlow'

const mocks = vi.hoisted(() => ({
  draftAppeal: vi.fn<(base64: string, mediaType: string, session: unknown, noticeWhen?: unknown) => Promise<AppealDraft>>(),
  resizeImageFile: vi.fn(async () => ({ dataUrl: 'data:image/jpeg;base64,U0VDT05E', mediaType: 'image/jpeg' })),
}))
vi.mock('../lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/claude')>()),
  draftAppeal: mocks.draftAppeal,
}))
vi.mock('../lib/image', () => ({ resizeImageFile: mocks.resizeImageFile }))
vi.mock('../lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadAppealPdf: () => {} }))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

const NOTICE = { dataUrl: 'data:image/png;base64,Tk9USUNF', mediaType: 'image/png' }
/** The notice's date and time as the driver left them on the notice screen. */
const WHEN = { date: '2026-10-25', time: '14:10' }

function draft(strength: AppealDraft['evidence_strength']): AppealDraft {
  return {
    ticket_summary: 'Notice 123 for overstaying a 2P zone.',
    appeal_subject: 'Request for review of notice 123',
    appeal_letter: 'Dear Sir or Madam, ...',
    evidence_strength: strength,
    notes: 'Mention the time you left.',
  }
}

const SESSION: ParkingSession = {
  id: 'rec-1',
  arrived_at: '2026-10-25T01:31:00.000Z',
  location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
  sign_photo: null,
  car_photo: null,
  rules: '2P',
  observations: [],
  expires_at: null,
  confidence: 'high',
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  mocks.draftAppeal.mockReset()
})
afterEach(() => {
  cleanup()
})

describe('AppealFlow with an initial notice', () => {
  it('skips capture: the first paint is the drafting screen, and it drafts from that photo', async () => {
    const pending = deferred<AppealDraft>()
    mocks.draftAppeal.mockReturnValue(pending.promise)
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    expect(screen.getByText(i18n.t('appeal.draftingHeader'))).toBeTruthy()
    expect(screen.queryByText(i18n.t('scanner.takePhoto'))).toBeNull()
    expect(mocks.draftAppeal).toHaveBeenCalledTimes(1)
    expect(mocks.draftAppeal).toHaveBeenCalledWith('Tk9USUNF', 'image/png', SESSION, null)
    await act(async () => pending.resolve(draft('moderate')))
    expect(screen.getByText(i18n.t('appeal.reviewHeader'))).toBeTruthy()
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Dear Sir or Madam, ...')
  })

  it('drafts once under StrictMode, and still shows the result', async () => {
    const pending = deferred<AppealDraft>()
    mocks.draftAppeal.mockReturnValue(pending.promise)
    render(
      <StrictMode>
        <AppealFlow session={null} initialNotice={NOTICE} onBack={() => {}} />
      </StrictMode>,
    )
    expect(mocks.draftAppeal).toHaveBeenCalledTimes(1)
    expect(mocks.draftAppeal).toHaveBeenCalledWith('Tk9USUNF', 'image/png', null, null)
    await act(async () => pending.resolve(draft('weak')))
    expect(screen.getByText(i18n.t('appeal.reviewHeader'))).toBeTruthy()
    expect(mocks.draftAppeal).toHaveBeenCalledTimes(1)
  })

  it('a failed draft shows the error, and "Try a different photo" goes to capture without drafting again', async () => {
    mocks.draftAppeal.mockRejectedValue(new Error('That photo is too large.'))
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('That photo is too large.')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('appeal.tryDifferentPhoto') }))
    expect(screen.getByText(i18n.t('scanner.takePhoto'))).toBeTruthy()
    expect(mocks.draftAppeal).toHaveBeenCalledTimes(1)
  })

  it('without an initial notice it starts at capture and drafts nothing', () => {
    render(<AppealFlow session={SESSION} onBack={() => {}} />)
    expect(screen.getByText(i18n.t('appeal.captureHeader'))).toBeTruthy()
    expect(mocks.draftAppeal).not.toHaveBeenCalled()
  })

  it('a later initialNotice prop does not start a second draft', async () => {
    mocks.draftAppeal.mockResolvedValue(draft('weak'))
    const { rerender } = render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    rerender(<AppealFlow session={SESSION} initialNotice={{ ...NOTICE, dataUrl: 'data:image/png;base64,T1RIRVI=' }} onBack={() => {}} />)
    expect(mocks.draftAppeal).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a record', SESSION],
    ['no record', null],
  ])("drafts with the notice's date and time as the driver left them (%s)", async (_name, session) => {
    mocks.draftAppeal.mockResolvedValue(draft('weak'))
    render(<AppealFlow session={session} initialNotice={NOTICE} noticeWhen={WHEN} onBack={() => {}} />)
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    expect(mocks.draftAppeal.mock.calls).toEqual([['Tk9USUNF', 'image/png', session, WHEN]])
  })

  // The error screen's only way on is another photo of the notice: the
  // driver's correction has to outlive the failed draft.
  it('another photo after a failed draft keeps the date and time', async () => {
    mocks.draftAppeal.mockRejectedValueOnce(new Error('ParkProof is busy right now.')).mockResolvedValue(draft('weak'))
    const { container } = render(<AppealFlow session={SESSION} initialNotice={NOTICE} noticeWhen={WHEN} onBack={() => {}} />)
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('appeal.tryDifferentPhoto') }))
    const camera = container.querySelector('input[type="file"][capture]') as HTMLInputElement
    fireEvent.change(camera, { target: { files: [new File(['notice'], 'notice.jpg', { type: 'image/jpeg' })] } })
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    expect(mocks.draftAppeal.mock.calls).toEqual([
      ['Tk9USUNF', 'image/png', SESSION, WHEN],
      ['U0VDT05E', 'image/jpeg', SESSION, WHEN],
    ])
  })
})

describe('AppealFlow review', () => {
  it.each(['strong', 'moderate', 'weak'] as const)('never shows a verdict label (%s)', async (strength) => {
    mocks.draftAppeal.mockResolvedValue(draft(strength))
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    const text = document.body.textContent ?? ''
    // The old labels ("Strong evidence" and so on), or the model's raw
    // evidence_strength printed in any other form.
    expect(text).not.toMatch(/\b(strong|moderate|weak)\s+evidence\b/i)
    expect(text).not.toMatch(/evidence[_\s]strength/i)
    expect(text.toLowerCase()).not.toContain(strength)
  })
})

// Design audit F43: the letter was a fixed 16 rows that scrolled inside the
// scrolling page, and its caution came after the buttons that copy and
// download it. happy-dom lays nothing out, so the box's text height is
// stood in for: 20 px a line of the box's value.
describe('AppealFlow letter', () => {
  const LINE = 20
  const lines = (text: string) => text.split('\n').length
  let scrollHeight: PropertyDescriptor | undefined
  beforeEach(() => {
    scrollHeight = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return lines(this.value) * LINE
      },
    })
  })
  afterEach(() => {
    if (scrollHeight) Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', scrollHeight)
    else delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight
  })
  const LETTER = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the letter.`).join('\n')

  it('is as tall as the letter, with no scroll of its own, and follows every edit', async () => {
    mocks.draftAppeal.mockResolvedValue({ ...draft('weak'), appeal_letter: LETTER })
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    const letter = (await screen.findByRole('textbox', { name: i18n.t('appeal.letter') })) as HTMLTextAreaElement
    expect(letter.style.height).toBe(`${40 * LINE}px`)
    // It never scrolls inside the page, and no handle can make it shorter than its text.
    expect(letter.className.split(/\s+/)).toEqual(expect.arrayContaining(['overflow-hidden', 'resize-none']))
    // Longer, then shorter: the box follows.
    fireEvent.change(letter, { target: { value: `${LETTER}\nP.S. one more line.\nAnd another.` } })
    expect(letter.style.height).toBe(`${42 * LINE}px`)
    fireEvent.change(letter, { target: { value: 'Dear council,\n\nYours sincerely,' } })
    expect(letter.style.height).toBe(`${3 * LINE}px`)
    // "Use the AI draft again" puts the whole letter back, and the height with it.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('appeal.resetDraft') }))
    expect(letter.style.height).toBe(`${40 * LINE}px`)
  })

  it('has its caution above it, read before the buttons that copy and download it', async () => {
    mocks.draftAppeal.mockResolvedValue(draft('weak'))
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} onBack={() => {}} />)
    const letter = await screen.findByRole('textbox', { name: i18n.t('appeal.letter') })
    const caution = screen.getByText(i18n.t('appeal.reviewDisclaimer'))
    const copy = screen.getByRole('button', { name: i18n.t('appeal.copyToClipboard') })
    expect(caution.compareDocumentPosition(letter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(caution.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Once: it moved, it wasn't copied.
    expect(screen.getAllByText(i18n.t('appeal.reviewDisclaimer'))).toHaveLength(1)
  })
})

describe('AppealFlow back link', () => {
  it('defaults to the record or home, and takes a label from the screen the driver came from', async () => {
    const onBack = vi.fn()
    render(<AppealFlow session={SESSION} onBack={onBack} />)
    expect(screen.getByRole('button', { name: i18n.t('common.backToSession') })).toBeTruthy()
    cleanup()
    render(<AppealFlow session={null} onBack={onBack} />)
    expect(screen.getByRole('button', { name: i18n.t('common.backToHome') })).toBeTruthy()
    cleanup()
    mocks.draftAppeal.mockResolvedValue(draft('weak'))
    render(<AppealFlow session={SESSION} initialNotice={NOTICE} backLabelKey="common.back" onBack={onBack} />)
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.back') }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
