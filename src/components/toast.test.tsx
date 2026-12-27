// @vitest-environment happy-dom
//
// The bottom-of-screen toast (audit A11Y-09, WCAG 2.2.1). A notice that
// records or photos were deleted to make space stays until the driver
// closes it: it used to vanish after 7 seconds. The photo notice still
// closes by itself after 7 seconds, but not while the pointer is over it (a
// finger on it, on a phone) or focus is in it, and it gets 7 seconds again
// once both have left.
//
// From the UI review of the audit fixes: a toast that stays mustn't hide
// the control keyboard focus is on (WCAG 2.4.11). While it shows it keeps
// the room it covers in --toast-space, which index.css keeps clear, and
// Escape closes it. Its alert region is on the page before its text
// (audit A11Y-04). index.css's side is checked in lib/app-shell.test.ts,
// and a real browser's layout in e2e (a11y.android.spec.ts).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, useState, type ReactNode } from 'react'
import i18n from '../lib/i18n'
import Toast, { TOAST_MS, TOAST_RING_ROOM_PX, TOAST_SPACE_VAR, type ToastNotice } from './Toast'
import LanguageSelector from './LanguageSelector'

const STORAGE: ToastNotice = { text: 'Your device storage was full, so 3 older parking records were deleted to make space.', sticky: true }
const PHOTO: ToastNotice = { text: "A photo didn't back up to the cloud.", sticky: false }

/** What the test reaches App in small through: show another notice, re-render, and how many commits so far. */
const host = {
  show: (notice: ToastNotice | null): void => void notice,
  rerender: (): void => {},
  commits: 0,
}
/** App in small: the notice in state, and a new onClose on every render. */
function Host({ initial }: { initial: ToastNotice | null }) {
  const [notice, setNotice] = useState(initial)
  const [, setTick] = useState(0)
  // The setters never change: hand them out once.
  useEffect(() => {
    host.show = setNotice
    host.rerender = () => setTick((n) => n + 1)
  }, [])
  useEffect(() => {
    host.commits++
  })
  return <Toast notice={notice} onClose={() => setNotice(null)} />
}
const show = (notice: ToastNotice | null) => host.show(notice)
/** Render App in small, opened with a notice, and let the words go into the region (a task later). */
function open(initial: ToastNotice | null, extra: ReactNode = null) {
  render(
    <>
      <Host initial={initial} />
      {extra}
    </>,
  )
  act(() => vi.advanceTimersByTime(0))
}

/** The alert region: always on the page. */
const region = () => screen.getByRole('alert')
/** The toast itself, in its region, or null while there is nothing to say. */
const toast = () => region().firstElementChild as HTMLElement | null
const space = () => document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)
const closeButton = () => screen.getByRole('button', { name: i18n.t('common.close') })
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  vi.useFakeTimers()
  host.commits = 0
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('A notice about deleted records or photos', () => {
  it('stays until the driver closes it', () => {
    open(STORAGE)
    wait(TOAST_MS)
    wait(10 * 60_000)
    expect(toast()?.textContent).toContain(STORAGE.text)
    fireEvent.click(closeButton())
    expect(toast()).toBeNull()
  })
})

describe('The photo notice', () => {
  it('closes by itself after 7 seconds', () => {
    open(PHOTO)
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('a re-render of the screen under it (a new onClose each time) does not hold the timer back', () => {
    open(PHOTO)
    const before = host.commits
    wait(TOAST_MS - 1000)
    act(() => host.rerender())
    expect(host.commits).toBeGreaterThan(before)
    wait(1000)
    expect(toast()).toBeNull()
  })

  it('stays while the pointer is over it, and gets 7 seconds again once it leaves', () => {
    open(PHOTO)
    wait(TOAST_MS - 1000)
    fireEvent.pointerEnter(toast()!)
    wait(60_000)
    expect(toast()).not.toBeNull()
    fireEvent.pointerLeave(toast()!)
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('stays while focus is in it, and gets 7 seconds again once focus leaves', () => {
    open(PHOTO, <button>Elsewhere</button>)
    act(() => closeButton().focus())
    wait(60_000)
    expect(toast()).not.toBeNull()
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('a new notice starts with 7 seconds, even when the pointer was on the last one when it closed', () => {
    open(PHOTO)
    fireEvent.pointerEnter(toast()!)
    // Closed with the pointer still on it: no pointerleave ever comes.
    fireEvent.click(closeButton())
    expect(toast()).toBeNull()
    act(() => show({ ...PHOTO }))
    wait(TOAST_MS)
    expect(toast()).toBeNull()
  })

  it('a storage notice that replaces it stays', () => {
    open(PHOTO)
    wait(TOAST_MS - 1000)
    act(() => show(STORAGE))
    wait(60_000)
    expect(toast()?.textContent).toContain(STORAGE.text)
  })
})

describe('Its alert region', () => {
  it('is on the page before the text, and stays when the text comes and goes', () => {
    const records: MutationRecord[] = []
    const watcher = new MutationObserver((list) => records.push(...list))
    watcher.observe(document.body, { childList: true, subtree: true })
    // Opened with a notice already set, as the reminder screen is after a save: the region
    // is there, empty, and the words go into it a task later.
    render(<Host initial={STORAGE} />)
    const r = region()
    expect(r.textContent).toBe('')
    act(() => vi.advanceTimersByTime(0))
    records.push(...watcher.takeRecords())
    watcher.disconnect()
    expect(toast()?.textContent).toContain(STORAGE.text)
    // The toast went into a region that was already there.
    expect(records.some((m) => m.target === r && [...m.addedNodes].includes(toast()!))).toBe(true)
    // Closed: the region stays, empty, and the next notice lands in it.
    fireEvent.click(closeButton())
    expect(region()).toBe(r)
    expect(r.textContent).toBe('')
    act(() => show(PHOTO))
    expect(region()).toBe(r)
    expect(r.textContent).toContain(PHOTO.text)
  })
})

describe('While it shows, focus is never hidden under it', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps the room it covers in --toast-space, from its top edge to the bottom of the screen', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, window.innerHeight - 150, 358, 134))
    open(STORAGE)
    expect(space()).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
    fireEvent.click(closeButton())
    expect(space()).toBe('')
    act(() => show(STORAGE))
    expect(space()).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
    // Gone with the screen it was on.
    cleanup()
    expect(space()).toBe('')
  })

  it('Escape closes it, even the storage notice', () => {
    open(STORAGE)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(toast()).toBeNull()
    expect(space()).toBe('')
  })

  it('but not while a sheet is open, or a list that closes on Escape: that Escape is meant for it', () => {
    open(STORAGE, <div role="dialog" aria-modal="true" aria-label="A sheet" />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(toast()).not.toBeNull()
    cleanup()
    open(STORAGE, <ul data-closes-on-escape="" aria-label="Language" />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(toast()).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(toast()).not.toBeNull()
  })

  // The delta review of the audit fixes (UI-N2): any aria-expanded="true" on the page turned Escape off, so with
  // the record's "Signed parts of this record" open, Escape did nothing at all.
  it('an expanded section that does nothing on Escape leaves Escape to it', () => {
    open(
      STORAGE,
      <>
        <button aria-expanded="true" aria-controls="signed-parts">
          Signed parts of this record
        </button>
        <div id="signed-parts" />
      </>,
    )
    act(() => screen.getByRole('button', { name: 'Signed parts of this record' }).focus())
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(toast()).toBeNull()
  })

  it('with the language list open, the first Escape closes the list and the second the notice', async () => {
    open(STORAGE, <LanguageSelector />)
    fireEvent.click(screen.getByRole('button', { name: `English ${i18n.t('language.title')}` }))
    await act(async () => {})
    const list = () => screen.queryByRole('list', { name: i18n.t('language.title') })
    expect(list()).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await act(async () => {})
    expect(list()).toBeNull()
    expect(toast()).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(toast()).toBeNull()
  })
})
