// @vitest-environment happy-dom
//
// History's notice that records or photos were deleted to make space on
// the device (audit A11Y-09). The toast that says so can go unseen, so
// History keeps the news until the driver closes it there: one line per
// kind of loss, with when it happened in the phone's own time, and a Close
// that clears it for good. It is still there after a reload, it shows up
// while History is open, and Close hands focus to the screen's title.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { deviceTimeZone } from '../lib/recurring'
import { STORAGE_NOTICE_KEY, loadStorageNotice, recordStorageLoss } from '../lib/storage-notice'
import { formatInZone } from '../lib/time-format'
import SessionHistory from './SessionHistory'

const AT = new Date('2026-12-27T04:04:00.000Z')
const when = () => formatInZone(AT.toISOString(), deviceTimeZone(), { withYear: true })
const noop = () => {}

const evictedLine = (count: number) => i18n.t('history.storageEvicted', { count, when: when() })
const photosLine = (count: number) => i18n.t('history.storagePhotos', { count, when: when() })
const closeButton = () => screen.queryByRole('button', { name: i18n.t('common.close') })
/** The notice's line that reads `text` (its date is in a span of its own, marked English). */
const lineMatch = (text: string) => (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === text
const line = (text: string) => screen.getByText(lineMatch(text))
const noLine = (text: string) => screen.queryByText(lineMatch(text))

function showHistory() {
  return render(<SessionHistory onBack={noop} onOpen={noop} />)
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
})
afterEach(async () => {
  cleanup()
  localStorage.clear()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('The storage notice on History', () => {
  it('says what was deleted and when, one line per kind, under the intro', () => {
    recordStorageLoss({ evicted: 3, trimmedPhotosFrom: 1 }, AT)
    showHistory()
    const evicted = line(evictedLine(3))
    const photos = line(photosLine(1))
    expect(evicted.textContent).toBe(
      `On ${when()}, your device storage was full, so 3 older parking records were deleted to make space.`,
    )
    expect(photos.textContent).toBe(
      `On ${when()}, your device storage was full, so the photo from 1 older parking record was removed to make space.`,
    )
    // The time is the phone's, with the year: the notice can stay for months.
    expect(when()).toMatch(/2026/)
    const intro = screen.getByText(i18n.t('history.intro'))
    expect(intro.compareDocumentPosition(evicted) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows only the kind of loss that happened', () => {
    recordStorageLoss({ evicted: 0, trimmedPhotosFrom: 2 }, AT)
    showHistory()
    expect(line(photosLine(2))).toBeTruthy()
    expect(noLine(evictedLine(0))).toBeNull()
    expect(document.body.textContent).not.toContain('were deleted to make space')
  })

  it('Close clears it for good and hands focus to the title', () => {
    recordStorageLoss({ evicted: 1, trimmedPhotosFrom: 0 }, AT)
    showHistory()
    const close = closeButton()!
    close.focus()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.click(close)
    expect(noLine(evictedLine(1))).toBeNull()
    expect(loadStorageNotice()).toBeNull()
    expect(localStorage.getItem(STORAGE_NOTICE_KEY)).toBeNull()
    const title = screen.getByRole('heading', { name: i18n.t('history.header') })
    expect(document.activeElement).toBe(title)
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
  })

  it('is still there after a reload, until it is closed', () => {
    recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 0 }, AT)
    showHistory().unmount()
    const again = showHistory()
    expect(line(evictedLine(2))).toBeTruthy()
    fireEvent.click(closeButton()!)
    again.unmount()
    showHistory()
    expect(noLine(evictedLine(2))).toBeNull()
    expect(closeButton()).toBeNull()
  })

  it('a loss while History is open shows at once, and adds up with the one before', () => {
    recordStorageLoss({ evicted: 1, trimmedPhotosFrom: 0 }, AT)
    showHistory()
    expect(line(evictedLine(1))).toBeTruthy()
    act(() => void recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 0 }, AT))
    expect(line(evictedLine(3))).toBeTruthy()
  })

  it('with nothing lost, there is no notice', () => {
    showHistory()
    expect(closeButton()).toBeNull()
    expect(document.body.textContent).not.toContain('to make space')
  })

  it('in Greek, the lines are Greek', async () => {
    await act(async () => {
      await i18n.changeLanguage('el')
    })
    recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 0 }, AT)
    showHistory()
    const greek = line(evictedLine(2))
    expect(greek.textContent).toContain('διαγράφηκαν')
    expect(greek.textContent).toContain(when())
    expect(closeButton()!.textContent).toBe('Κλείσιμο')
  })

  // The UI review of the audit fixes: the date, written in en-AU in every language, sat unmarked inside
  // the Greek sentence, so a screen reader read it in a Greek voice (audit A11Y-06).
  it('in Greek, the date inside the sentence is marked as English, and nothing else is', async () => {
    await act(async () => {
      await i18n.changeLanguage('el')
    })
    recordStorageLoss({ evicted: 2, trimmedPhotosFrom: 1 }, AT)
    showHistory()
    for (const text of [evictedLine(2), photosLine(1)]) {
      const sentence = line(text)
      const english = [...sentence.querySelectorAll('[lang]')]
      expect(english.map((e) => [e.getAttribute('lang'), e.textContent])).toEqual([['en', when()]])
      // The sentence itself is the page's Greek.
      expect(sentence.closest('[lang]')?.getAttribute('lang')).toBe('el')
    }
  })
})
