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

/** A sheet the test opens and closes: aria-modal, as every sheet and dialog in the app is. */
const sheet = { set: (open: boolean): void => void open }
function Sheet({ initial = false }: { initial?: boolean }) {
  const [shown, setShown] = useState(initial)
  useEffect(() => {
    sheet.set = setShown
  }, [])
  return shown ? <div role="dialog" aria-modal="true" aria-label="A sheet" /> : null
}
/** Opens or closes the sheet, and lets the toast see it (a MutationObserver reports in a microtask). */
const setSheet = (open: boolean) => act(async () => sheet.set(open))

// The fourth review of the audit fixes: a photo notice raised while a sheet was open sat under the sheet (z-40 under
// its z-50, on purpose) and ran out its 7 seconds there, unseen. Its countdown now waits while a sheet covers it, and
// starts again from 7 seconds when the sheet goes.
describe('The photo notice under a sheet', () => {
  it('raised under an open sheet, it waits: no countdown until the sheet closes, then 7 seconds', async () => {
    open(null, <Sheet initial />)
    act(() => show({ ...PHOTO }))
    act(() => vi.advanceTimersByTime(0))
    wait(10 * 60_000)
    expect(toast()).not.toBeNull()
    await setSheet(false)
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('a sheet that opens while it counts stops the count, and the full 7 seconds start again when it closes', async () => {
    open(PHOTO, <Sheet />)
    wait(TOAST_MS - 1000)
    await setSheet(true)
    wait(60_000)
    expect(toast()).not.toBeNull()
    await setSheet(false)
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('a dialog already on the page that turns modal covers it too', async () => {
    open(PHOTO, <div data-testid="panel" />)
    const panel = screen.getByTestId('panel')
    await act(async () => panel.setAttribute('aria-modal', 'true'))
    wait(60_000)
    expect(toast()).not.toBeNull()
    await act(async () => panel.removeAttribute('aria-modal'))
    wait(TOAST_MS)
    expect(toast()).toBeNull()
  })

  it('is read out once, covered or not, and the storage notice still stays until it is closed', async () => {
    const onAnnounced = vi.fn<(n: ToastNotice) => void>()
    const photo: ToastNotice = { ...PHOTO }
    render(
      <>
        <Toast notice={photo} onClose={() => {}} onAnnounced={onAnnounced} />
        <Sheet />
      </>,
    )
    act(() => vi.advanceTimersByTime(0))
    const box = toast()
    await setSheet(true)
    await setSheet(false)
    expect(onAnnounced).toHaveBeenCalledTimes(1)
    expect(toast()).toBe(box)
    cleanup()

    open(STORAGE, <Sheet initial />)
    wait(10 * 60_000)
    await setSheet(false)
    wait(10 * 60_000)
    expect(toast()?.textContent).toContain(STORAGE.text)
  })
})

// The third review of the audit fixes (UI-N1): when a notice that closes by itself went while the page was scrolled
// to its very end, its room at the end went with it, and the browser pulled the page down by the notice's height.
// Now its room stays until the page is scrolled away from the end, or the screen changes; elsewhere it goes at once.
describe('When the photo notice goes with the page at its end', () => {
  const ROOM = 150 + TOAST_RING_ROOM_PX
  /** The page: 2000 px tall with the toast's room, so its end is at 2000 - 768 (happy-dom's window height). */
  const PAGE = 2000
  const END = PAGE - window.innerHeight
  /** The furthest down the page can be without the room. */
  const END_WITHOUT_ROOM = PAGE - ROOM - window.innerHeight
  const scrollTo = (y: number) =>
    act(() => {
      window.scrollTo(0, y)
      window.dispatchEvent(new Event('scroll'))
    })

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.isConnected ? new DOMRect(16, window.innerHeight - 150, 358, 134) : new DOMRect(0, 0, 0, 0)
    })
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => PAGE })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    // The prototype's own getter again.
    Reflect.deleteProperty(document.documentElement, 'scrollHeight')
    window.scrollTo(0, 0)
  })

  it('it keeps its room until the page is scrolled away from the end, so the page stays where it was', () => {
    open(PHOTO)
    scrollTo(END)
    wait(TOAST_MS)
    expect(toast()).toBeNull()
    expect(space()).toBe(`${ROOM}px`)
    // A little up: the room is still in view, and letting it go would still pull the page down.
    scrollTo(END_WITHOUT_ROOM + 40)
    expect(space()).toBe(`${ROOM}px`)
    // Up past it: the room is below the screen, and goes with nothing moving.
    scrollTo(END_WITHOUT_ROOM)
    expect(space()).toBe('')
    // And stays gone.
    scrollTo(END)
    expect(space()).toBe('')
  })

  it('the same when the driver closes it there', () => {
    open(PHOTO)
    scrollTo(END)
    fireEvent.click(closeButton())
    expect(toast()).toBeNull()
    expect(space()).toBe(`${ROOM}px`)
  })

  it('away from the end, the room goes at once', () => {
    open(PHOTO)
    scrollTo(300)
    wait(TOAST_MS)
    expect(space()).toBe('')
  })

  it('the room kept goes with the screen', () => {
    open(PHOTO)
    scrollTo(END)
    wait(TOAST_MS)
    expect(space()).toBe(`${ROOM}px`)
    cleanup()
    expect(space()).toBe('')
  })

  it('a new notice takes the room over, never cleared on the way', () => {
    open(PHOTO)
    scrollTo(END)
    wait(TOAST_MS)
    const before: (string | null)[] = []
    const watcher = new MutationObserver((list) => before.push(...list.map((m) => m.oldValue)))
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['style'], attributeOldValue: true })
    act(() => show(STORAGE))
    act(() => vi.advanceTimersByTime(0))
    expect(toast()?.textContent).toContain(STORAGE.text)
    expect(space()).toBe(`${ROOM}px`)
    // Scrolling no longer lets it go: the new notice holds it.
    scrollTo(0)
    expect(space()).toBe(`${ROOM}px`)
    before.push(...watcher.takeRecords().map((m) => m.oldValue))
    watcher.disconnect()
    expect(before.filter((style) => !style?.includes(TOAST_SPACE_VAR))).toEqual([])
  })

  it('the storage notice, closed by the driver at the end, lets its room go at once, as before', () => {
    open(STORAGE)
    scrollTo(END)
    fireEvent.click(closeButton())
    expect(space()).toBe('')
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

// The delta review of the audit fixes (D5, UI-N3): App renders a toast on each of four screens, and the storage
// notice goes with the driver from one to the next. Each new toast put it into its own new alert region, so it
// was read out again, assertively, on every screen change until it was closed.
describe('A notice that goes with the driver to the next screen', () => {
  it("isn't read out again there: App's toasts share which notice was read out", () => {
    const onAnnounced = vi.fn<(n: ToastNotice) => void>()
    const notice: ToastNotice = { ...STORAGE }
    const first = render(<Toast notice={notice} onClose={() => {}} onAnnounced={onAnnounced} />)
    act(() => vi.advanceTimersByTime(0))
    expect(region().textContent).toContain(notice.text)
    expect(onAnnounced).toHaveBeenLastCalledWith(notice)
    first.unmount()

    // The next screen's toast opens with the same notice: on screen, with its Close, but not in the alert region.
    onAnnounced.mockClear()
    const next = render(<Toast notice={notice} onClose={() => {}} announced={notice} onAnnounced={onAnnounced} />)
    act(() => vi.advanceTimersByTime(0))
    expect(region().textContent).toBe('')
    expect(screen.getByText(notice.text)).toBeTruthy()
    expect(closeButton()).toBeTruthy()
    expect(onAnnounced).not.toHaveBeenCalled()

    // A new notice on that screen is read out, in the region that was already there.
    const r = region()
    const photo: ToastNotice = { ...PHOTO }
    next.rerender(<Toast notice={photo} onClose={() => {}} announced={notice} onAnnounced={onAnnounced} />)
    expect(region()).toBe(r)
    expect(r.textContent).toContain(photo.text)
    expect(screen.queryByText(notice.text)).toBeNull()
    expect(onAnnounced).toHaveBeenLastCalledWith(photo)
  })

  it('a notice no toast has read out yet is read out, as before', () => {
    render(<Toast notice={STORAGE} onClose={() => {}} announced={{ ...PHOTO }} />)
    expect(region().textContent).toBe('')
    act(() => vi.advanceTimersByTime(0))
    expect(region().textContent).toContain(STORAGE.text)
  })

  // The fourth review of the audit fixes (R4-C1, R4-UI-1): a new notice moves into the alert region, where React
  // makes a new box. The room stayed measured on the old box, off the page, which measures as if at the top of
  // the screen: the page kept the screen's height and more clear, every Tab stop sat half off the top, and focus
  // on the old box's Close dropped to the page.
  describe('a new notice there', () => {
    afterEach(() => vi.restoreAllMocks())
    const NEXT: ToastNotice = { ...STORAGE, text: 'Your device storage was full, so 4 older parking records were deleted to make space.' }

    it('keeps the room the toast covers, measured on its new box, and never cleared on the way', () => {
      // As a browser measures: a box on the page sits 150 px above the bottom, and one taken off it measures 0.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.isConnected ? new DOMRect(16, window.innerHeight - 150, 358, 134) : new DOMRect(0, 0, 0, 0)
      })
      const notice: ToastNotice = { ...STORAGE }
      const view = render(<Toast notice={notice} onClose={() => {}} announced={notice} />)
      expect(region().textContent).toBe('')
      expect(space()).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
      const before: (string | null)[] = []
      const watcher = new MutationObserver((list) => before.push(...list.map((m) => m.oldValue)))
      watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['style'], attributeOldValue: true })
      view.rerender(<Toast notice={NEXT} onClose={() => {}} announced={notice} />)
      expect(region().textContent).toContain(NEXT.text)
      expect(space()).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
      // The phone turns, or the keyboard opens: the toast measures its box on the page again.
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      expect(space()).toBe(`${150 + TOAST_RING_ROOM_PX}px`)
      before.push(...watcher.takeRecords().map((m) => m.oldValue))
      watcher.disconnect()
      // Cleared and set again, the room would let a page scrolled to its end drop.
      expect(before.filter((style) => !style?.includes(TOAST_SPACE_VAR))).toEqual([])
    })

    it('keeps focus on Close when it was there', () => {
      const notice: ToastNotice = { ...STORAGE }
      const view = render(<Toast notice={notice} onClose={() => {}} announced={notice} />)
      act(() => closeButton().focus())
      view.rerender(<Toast notice={NEXT} onClose={() => {}} announced={notice} />)
      expect(region().textContent).toContain(NEXT.text)
      expect(document.activeElement).toBe(closeButton())
      expect(region().contains(document.activeElement)).toBe(true)
    })

    it('leaves focus the driver put elsewhere where it is', () => {
      const notice: ToastNotice = { ...STORAGE }
      const page = (n: ToastNotice) => (
        <>
          <Toast notice={n} onClose={() => {}} announced={notice} />
          <button>Elsewhere</button>
        </>
      )
      const view = render(page(notice))
      const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
      act(() => closeButton().focus())
      act(() => elsewhere.focus())
      view.rerender(page(NEXT))
      expect(region().textContent).toContain(NEXT.text)
      expect(document.activeElement).toBe(elsewhere)
    })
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
