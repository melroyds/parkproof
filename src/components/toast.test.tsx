// @vitest-environment happy-dom
//
// The bottom-of-screen toast (audit A11Y-09, WCAG 2.2.1). A notice that
// records or photos were deleted to make space stays until the driver
// closes it: it used to vanish after 7 seconds. The photo notice still
// closes by itself after 7 seconds, but not while the pointer is over it (a
// finger on it, on a phone) or focus is in it, and it gets 7 seconds again
// once both have left.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, useState } from 'react'
import i18n from '../lib/i18n'
import Toast, { TOAST_MS, type ToastNotice } from './Toast'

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

const toast = () => screen.queryByRole('alert')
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
    render(<Host initial={STORAGE} />)
    wait(TOAST_MS)
    wait(10 * 60_000)
    expect(toast()?.textContent).toContain(STORAGE.text)
    fireEvent.click(closeButton())
    expect(toast()).toBeNull()
  })
})

describe('The photo notice', () => {
  it('closes by itself after 7 seconds', () => {
    render(<Host initial={PHOTO} />)
    wait(TOAST_MS - 1)
    expect(toast()).not.toBeNull()
    wait(1)
    expect(toast()).toBeNull()
  })

  it('a re-render of the screen under it (a new onClose each time) does not hold the timer back', () => {
    render(<Host initial={PHOTO} />)
    const before = host.commits
    wait(TOAST_MS - 1000)
    act(() => host.rerender())
    expect(host.commits).toBeGreaterThan(before)
    wait(1000)
    expect(toast()).toBeNull()
  })

  it('stays while the pointer is over it, and gets 7 seconds again once it leaves', () => {
    render(<Host initial={PHOTO} />)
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
    render(
      <>
        <Host initial={PHOTO} />
        <button>Elsewhere</button>
      </>,
    )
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
    render(<Host initial={PHOTO} />)
    fireEvent.pointerEnter(toast()!)
    // Closed with the pointer still on it: no pointerleave ever comes.
    fireEvent.click(closeButton())
    expect(toast()).toBeNull()
    act(() => show({ ...PHOTO }))
    wait(TOAST_MS)
    expect(toast()).toBeNull()
  })

  it('a storage notice that replaces it stays', () => {
    render(<Host initial={PHOTO} />)
    wait(TOAST_MS - 1000)
    act(() => show(STORAGE))
    wait(60_000)
    expect(toast()?.textContent).toContain(STORAGE.text)
  })
})
