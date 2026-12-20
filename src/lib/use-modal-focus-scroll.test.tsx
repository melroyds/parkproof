// @vitest-environment happy-dom
//
// A sheet gives focus back when it closes: to the control that opened it,
// or to returnFocus() when the sheet's own action removed that control.
// Neither focus may move the page (lib/use-screen-scroll.ts). A plain
// focus() scrolls its target into view, and on the Android emulator (13 Dec
// 2026) Confirm I've left at the bottom of a record sent focus to the
// record's status near the top: scrollY went from 1085 to 81, with "← Home"
// just off the top edge. Where the page goes after that Confirm is App's
// call now (the record's top, or on a short screen just far enough down to
// show the status, src/app-scroll.test.tsx), never the focus's.
// happy-dom's focus() never scrolls, so the test checks the call itself, as
// components/screen-focus-scroll.test.tsx does. FeedbackModal, the pattern
// useModalFocus came from, gives focus back the same way.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import FeedbackModal from '../components/FeedbackModal'
import i18n from './i18n'
import { useModalFocus } from './use-modal-focus'

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type FocusCall = { el: HTMLElement; options: FocusOptions | undefined }

/** Every focus() call from now on, with its options, by element. */
function spyFocus(): FocusCall[] {
  const calls: FocusCall[] = []
  const real = HTMLElement.prototype.focus
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
    calls.push({ el: this, options })
    real.call(this, options)
  })
  return calls
}

/** Focus went back to `el`, and no focus call since the close could scroll. */
function expectFocusBackWithoutScroll(calls: FocusCall[], el: HTMLElement) {
  expect(document.activeElement).toBe(el)
  expect(calls.some((c) => c.el === el)).toBe(true)
  for (const call of calls) expect(call.options).toEqual({ preventScroll: true })
}

/** A sheet built like the app's: focus to its title, Escape cancels, returnFocus for when its opener has gone. */
function Sheet({
  onConfirm,
  onCancel,
  returnFocus,
}: {
  onConfirm: () => void
  onCancel: () => void
  returnFocus: () => HTMLElement | null
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useModalFocus(dialogRef, { initialFocus: titleRef, onEscape: onCancel, returnFocus })
  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="sheet-title" className="fixed inset-0">
      <h2 id="sheet-title" ref={titleRef} tabIndex={-1}>
        Leaving?
      </h2>
      <button type="button" onClick={onConfirm}>
        Confirm
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

/** A record screen in small: its status near the top, and "I've left", which Confirm removes, below. */
function RecordScreen() {
  const [open, setOpen] = useState(false)
  const [ended, setEnded] = useState(false)
  return (
    <main>
      <p id="status" tabIndex={-1}>
        {ended ? 'Ended' : 'Parked'}
      </p>
      {!ended && (
        <button type="button" onClick={() => setOpen(true)}>
          I've left
        </button>
      )}
      {open && (
        <Sheet
          onConfirm={() => {
            setEnded(true)
            setOpen(false)
          }}
          onCancel={() => setOpen(false)}
          returnFocus={() => document.getElementById('status')}
        />
      )}
    </main>
  )
}

/** Opens the sheet from "I've left", focused first as a tap focuses it on a phone. */
function openSheet(): HTMLElement {
  const leave = screen.getByRole('button', { name: "I've left" })
  leave.focus()
  fireEvent.click(leave)
  expect(screen.getByRole('dialog')).toBeTruthy()
  return leave
}

describe('useModalFocus gives focus back on close without moving the page', () => {
  it('a cancelled sheet focuses its opener again with preventScroll', () => {
    render(<RecordScreen />)
    const leave = openSheet()
    const calls = spyFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(leave.isConnected).toBe(true)
    expectFocusBackWithoutScroll(calls, leave)
  })

  it('after Confirm removed the opener, returnFocus() gets focus with preventScroll', () => {
    render(<RecordScreen />)
    const leave = openSheet()
    const calls = spyFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(leave.isConnected).toBe(false)
    const status = screen.getByText('Ended')
    expect(status.id).toBe('status')
    expectFocusBackWithoutScroll(calls, status)
  })
})

describe('FeedbackModal gives focus back on close without moving the page', () => {
  function HomeFooter() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Send feedback
        </button>
        <FeedbackModal open={open} onClose={() => setOpen(false)} />
      </>
    )
  }

  it('Cancel focuses "Send feedback" again with preventScroll', () => {
    render(<HomeFooter />)
    const link = screen.getByRole('button', { name: 'Send feedback' })
    link.focus()
    fireEvent.click(link)
    expect(screen.getByRole('dialog')).toBeTruthy()
    const calls = spyFocus()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expectFocusBackWithoutScroll(calls, link)
  })
})
