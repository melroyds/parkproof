// @vitest-environment happy-dom
//
// ui/Textarea, the one text area (audit A11Y-10 and A11Y-11, Dec 2026): it
// owns the field's edge and placeholder colours, takes each screen's own
// size, fill and ring, and passes every other prop through, its ref
// included, so the feedback form still puts the cursor in its message box.
// The appeal letter is marked English (A11Y-06): ParkProof drafts it in
// English for the council in every app language, and without lang="en" a
// Greek or Hindi screen reader voice reads it as Greek or Hindi.
// The colours themselves: src/lib/field-contrast.test.ts.
import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { AppealDraft, ParkingSession } from '../types'
import AppealFlow from './AppealFlow'
import FeedbackModal from './FeedbackModal'
import Textarea from './ui/Textarea'

const mocks = vi.hoisted(() => ({
  draftAppeal: vi.fn<(base64: string, mediaType: string, session: unknown, noticeWhen?: unknown) => Promise<AppealDraft>>(),
}))
vi.mock('../lib/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/claude')>()),
  draftAppeal: mocks.draftAppeal,
}))
vi.mock('../lib/image', () => ({ resizeImageFile: async () => ({ dataUrl: 'data:image/jpeg;base64,U0VDT05E', mediaType: 'image/jpeg' }) }))
vi.mock('../lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadAppealPdf: () => {} }))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  await i18n.changeLanguage('en')
})

describe('Textarea', () => {
  it("draws the field (ink-400 edge, ink-500 placeholder) and adds each screen's own classes after", () => {
    render(<Textarea aria-label="Note" placeholder="For example" className="text-sm bg-paper-50 rounded-xl p-3 resize-y" />)
    const field = screen.getByRole('textbox', { name: 'Note' })
    expect(field.tagName).toBe('TEXTAREA')
    const classes = field.className.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['w-full', 'text-ink-900', 'border', 'border-ink-400', 'placeholder:text-ink-500', 'focus:border-brand-500']))
    expect(classes.slice(-5)).toEqual(['text-sm', 'bg-paper-50', 'rounded-xl', 'p-3', 'resize-y'])
    expect(classes).not.toContain('border-paper-300')
  })

  it('passes its ref and every other prop through', () => {
    const ref = createRef<HTMLTextAreaElement>()
    const onChange = vi.fn()
    render(
      <Textarea
        ref={ref}
        id="note"
        lang="en"
        rows={4}
        maxLength={10}
        disabled
        placeholder="For example"
        aria-describedby="note-count"
        value="Hello"
        onChange={onChange}
      />,
    )
    const field = ref.current!
    expect(field).toBeInstanceOf(HTMLTextAreaElement)
    expect(field.id).toBe('note')
    expect(field.getAttribute('lang')).toBe('en')
    expect(field.getAttribute('rows')).toBe('4')
    expect(field.getAttribute('maxlength')).toBe('10')
    expect(field.disabled).toBe(true)
    expect(field.placeholder).toBe('For example')
    expect(field.getAttribute('aria-describedby')).toBe('note-count')
    expect(field.value).toBe('Hello')
  })
})

describe('the fields that moved onto it', () => {
  it("still puts the cursor in the feedback form's message box as the form opens", async () => {
    vi.useFakeTimers()
    render(<FeedbackModal open onClose={() => {}} />)
    await act(async () => {
      vi.advanceTimersByTime(60)
    })
    const message = screen.getByLabelText(new RegExp(i18n.t('feedback.messageLabel')))
    expect(message.tagName).toBe('TEXTAREA')
    expect(document.activeElement).toBe(message)
    expect(message.className).toContain('border-ink-400')
  })

  it('marks the appeal letter English in every app language, and it stays editable', async () => {
    const draft: AppealDraft = {
      ticket_summary: 'Notice 123 for overstaying a 2P zone.',
      appeal_subject: 'Request for review of notice 123',
      appeal_letter: 'Dear Sir or Madam, ...',
      evidence_strength: 'moderate',
      notes: 'Mention the time you left.',
    }
    mocks.draftAppeal.mockResolvedValue(draft)
    await i18n.changeLanguage('el')
    render(
      <AppealFlow
        session={null}
        initialNotice={{ dataUrl: 'data:image/png;base64,Tk9USUNF', mediaType: 'image/png' }}
        onBack={() => {}}
      />,
    )
    await screen.findByText(i18n.t('appeal.reviewHeader'))
    const letter = screen.getByRole('textbox', { name: i18n.t('appeal.letter') })
    expect(letter.tagName).toBe('TEXTAREA')
    // The page around it is Greek (i18n sets <html lang>); the letter isn't.
    expect(document.documentElement.lang).toBe('el')
    expect(letter.getAttribute('lang')).toBe('en')
    expect(letter.className).toContain('border-ink-400')
    fireEvent.change(letter, { target: { value: 'Dear Council, I ask for a review.' } })
    expect((letter as HTMLTextAreaElement).value).toBe('Dear Council, I ask for a review.')
  })
})
