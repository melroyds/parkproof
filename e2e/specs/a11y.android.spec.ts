// Checks from the design audit of December 2026 that need a real browser's
// layout, on the emulated Pixel 7. Their titles carry [a11y]: no step of the
// manual test plan covers them on its own.
//
// The storage notice ("Your device storage was full, so 2 older parking
// records were deleted to make space...") stays until the driver closes it
// (audit A11Y-09). It is fixed over the bottom of the screen, and the UI
// review of the fixes found Tab going on to controls entirely under it: I've
// left, Delete record, Export as PDF, Settings (WCAG 2.4.11, Focus Not
// Obscured). Now the page keeps the room it covers clear while it shows
// (Toast.tsx, index.css), and Escape closes it.
//
// The notice comes from quota recovery, when the phone's storage was full.
// The test sends the event quota recovery sends rather than filling the
// phone's storage.
//
// Left for a person: a Bluetooth keyboard on a real phone, and TalkBack
// reading the notice out as it comes.
import type { Locator, Page } from '@playwright/test'
import { test, expect, t } from '../support/test'
import { quickNoSignRecord } from '../support/area-fixes'

const RECORDS_DELETED = 2

/** What quota recovery says once it has made space (STORAGE_RECOVERED_EVENT in src/lib/storage.ts). */
async function storageWasFull(page: Page): Promise<void> {
  await page.evaluate((evicted) => {
    window.dispatchEvent(new CustomEvent('parkproof:storage-recovered', { detail: { evicted, trimmedPhotosFrom: 0 } }))
  }, RECORDS_DELETED)
}

/** The storage notice's words. */
const NOTICE_TEXT = t('errors.storageEvicted', { count: RECORDS_DELETED })

/** The storage notice's words, in the toast's alert region (which has no box of its own: the toast is fixed). */
function storageNotice(page: Page): Locator {
  return page.getByRole('alert').getByText(NOTICE_TEXT)
}

interface Stop {
  name: string
  /** Pixels of the control's box under the toast, top to bottom. */
  under: number
}

/**
 * From the top of the screen, Tab through every control (the toast's own
 * Close among them) and say, for each, how much of it is under the toast.
 */
async function tabThrough(page: Page): Promise<Stop[]> {
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    ;(document.activeElement as HTMLElement | null)?.blur()
  })
  const stops: Stop[] = []
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate((noticeText) => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const region = [...document.querySelectorAll('[role="alert"]')].find((r) => (r.textContent ?? '').includes(noticeText))
      const toast = region?.firstElementChild
      if (!toast) return { name: '(no toast)', under: -1 }
      const name = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)
      if (toast.contains(el)) return { name, under: 0 }
      const box = el.getBoundingClientRect()
      const cover = toast.getBoundingClientRect()
      const under = Math.max(0, Math.min(box.bottom, cover.bottom) - Math.max(box.top, cover.top))
      return { name, under: Math.round(under) }
    }, NOTICE_TEXT)
    if (!stop) break
    stops.push(stop)
  }
  return stops
}

/** The notice up, Tab through the screen: nothing focused is under it, and Escape closes it. */
async function checkScreen(page: Page, where: string): Promise<void> {
  await storageWasFull(page)
  await expect(storageNotice(page)).toBeVisible()
  const stops = await tabThrough(page)
  expect(stops.length, `${where}: Tab reaches the controls`).toBeGreaterThan(3)
  expect(stops.map((s) => s.name), `${where}: the toast's Close is one of them`).toContain(t('common.close'))
  expect(
    stops.filter((s) => s.under !== 0).map((s) => `${s.name}: ${s.under} px under the toast`),
    `${where}: no control with keyboard focus is under the toast`,
  ).toEqual([])
  // Escape closes it, and the room it kept goes with it.
  await page.keyboard.press('Escape')
  await expect(storageNotice(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-space'))).toBe('')
}

for (const viewport of [null, { width: 320, height: 568 }]) {
  const size = viewport ? `${viewport.width} x ${viewport.height}` : 'a Pixel 7'
  test(`[a11y] the storage notice never hides the control keyboard focus is on, on Home and a record, on ${size}`, async ({ app, page }) => {
    if (viewport) await page.setViewportSize(viewport)
    await app.open()
    // A record, so Home has its card, its menu and its links under the notice.
    await quickNoSignRecord(app)
    expect(await app.waitForHome()).toBe('home')
    await checkScreen(page, 'Home')
    await app.openActiveRecord()
    await checkScreen(page, 'the record')
  })
}
