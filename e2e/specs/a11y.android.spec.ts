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
// (Toast.tsx, index.css), and Escape closes it. The delta review found it
// over the sheets' Confirm and Cancel too, where that room can't help: now
// an open sheet covers it.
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
import { leave } from '../support/area-kd'

const RECORDS_DELETED = 2

/** What quota recovery says once it has made space (STORAGE_RECOVERED_EVENT in src/lib/storage.ts). */
async function storageWasFull(page: Page, recordsDeleted = RECORDS_DELETED): Promise<void> {
  await page.evaluate((evicted) => {
    window.dispatchEvent(new CustomEvent('parkproof:storage-recovered', { detail: { evicted, trimmedPhotosFrom: 0 } }))
  }, recordsDeleted)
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

interface SheetStop {
  name: string
  /** The control itself is what shows at its centre: nothing (the notice) is drawn over it. */
  onTop: boolean
}

/** Tab round an open sheet `times` times and say, for each control, whether it shows on top where it is. */
async function tabRoundSheet(page: Page, times: number): Promise<SheetStop[]> {
  const stops: SheetStop[] = []
  for (let i = 0; i < times; i++) {
    await page.keyboard.press('Tab')
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        const box = el.getBoundingClientRect()
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        const name = (el.getAttribute('aria-label') || el.textContent || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 50)
        return { name, onTop: !!top && el.contains(top) }
      }),
    )
  }
  return stops
}

/**
 * The room the page keeps clear for the toast (--toast-space), and the room
 * the toast with these words covers where it is on the page: from its top
 * edge to the bottom of the screen, plus 8 px for a focus ring
 * (TOAST_RING_ROOM_PX in Toast.tsx).
 */
async function toastRoom(page: Page, noticeText: string): Promise<{ kept: string; covers: string }> {
  return page.evaluate((text) => {
    const words = [...document.querySelectorAll('p')].find((p) => p.textContent === text)
    const top = words?.parentElement?.getBoundingClientRect().top
    return {
      kept: document.documentElement.style.getPropertyValue('--toast-space'),
      covers: top === undefined ? '(no toast)' : `${Math.ceil(window.innerHeight - top + 8)}px`,
    }
  }, noticeText)
}

/** Whether the notice's Close is what shows at its own centre. */
async function noticeCloseOnTop(page: Page): Promise<boolean> {
  return page.evaluate((noticeText) => {
    const region = [...document.querySelectorAll('[role="alert"]')].find((r) => (r.textContent ?? '').includes(noticeText))
    const close = region?.querySelector('button')
    if (!close) return false
    const box = close.getBoundingClientRect()
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return !!top && close.contains(top)
  }, NOTICE_TEXT)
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

  // The delta review of the fixes: the notice sat over the bottom of the sheets the app shows in place (I've
  // left, Share, Hand the car over, Add photos, feedback), on Confirm I've left and Cancel. A sheet is fixed, so
  // the page's room can't help it, focus is trapped in it, and the notice's Close couldn't be reached. Now an
  // open sheet covers the notice, and the notice is back when the sheet closes.
  test(`[a11y] an open sheet covers the storage notice, so nothing focused in the sheet is under it, on ${size}`, async ({ app, page }) => {
    if (viewport) await page.setViewportSize(viewport)
    await app.open()
    await quickNoSignRecord(app)
    expect(await app.waitForHome()).toBe('home')
    await app.openActiveRecord()
    await storageWasFull(page)
    await expect(storageNotice(page)).toBeVisible()
    await page.getByRole('button', { name: t('session.endSession') }).first().click()
    const sheet = page.getByRole('dialog', { name: t('active.iveLeft') })
    await expect(sheet).toBeVisible()
    const stops = await tabRoundSheet(page, 6)
    expect(stops.map((s) => s.name), 'Tab reaches the sheet\'s Confirm and Cancel').toEqual(
      expect.arrayContaining([t('departure.confirm'), t('common.cancel')]),
    )
    expect(
      stops.filter((s) => !s.onTop).map((s) => s.name),
      'every control focus lands on shows on top, not under the notice',
    ).toEqual([])
    expect(await noticeCloseOnTop(page), 'the notice is under the sheet').toBe(false)
    // Escape closes the sheet, not the notice, and the notice is back on top with its Close.
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(storageNotice(page)).toBeVisible()
    expect(await noticeCloseOnTop(page), 'the notice is on top again').toBe(true)
  })

  // The fourth review of the fixes (R4-C1, R4-UI-1): read out on Home, the notice shows on the record outside the
  // alert region, so it isn't read out again. A new notice there moves into the region, where React makes a new
  // box. The room the page kept stayed measured on the old box, off the page: the screen's height and 8 px more,
  // so a screen of blank page and every Tab stop half off the top, and focus on the notice's Close dropped to the
  // page.
  test(`[a11y] a new notice over one that followed the driver keeps the room it covers and focus on its Close, on ${size}`, async ({ app, page }) => {
    if (viewport) await page.setViewportSize(viewport)
    await app.open()
    await quickNoSignRecord(app)
    expect(await app.waitForHome()).toBe('home')
    await storageWasFull(page)
    await expect(storageNotice(page)).toBeVisible()
    await app.openActiveRecord()
    await expect(page.getByText(NOTICE_TEXT)).toBeVisible()
    await expect(storageNotice(page), 'read out on Home, so outside the alert region here').toHaveCount(0)
    await page.getByText(NOTICE_TEXT).locator('..').getByRole('button', { name: t('common.close') }).focus()
    const nextText = t('errors.storageEvicted', { count: RECORDS_DELETED + 1 })
    await storageWasFull(page, RECORDS_DELETED + 1)
    await expect(page.getByRole('alert').getByText(nextText), 'the new notice is read out').toBeVisible()
    // Soft, so a run without the fix reports the room below as well.
    await expect.soft(page.getByRole('alert').getByRole('button', { name: t('common.close') }), 'focus stays on Close').toBeFocused()
    const room = await toastRoom(page, nextText)
    expect(room.kept, 'the room the page keeps is the room the new notice covers').toBe(room.covers)
    // The screen changes size (a turned phone, the keyboard): the room follows the box on the page.
    const { width, height } = page.viewportSize()!
    await page.setViewportSize({ width, height: height - 100 })
    await expect.poll(async () => {
      const after = await toastRoom(page, nextText)
      return after.kept === after.covers ? 'the same' : `${after.kept} kept, ${after.covers} covered`
    }, { message: 'after a resize, the room is still the new box\'s' }).toBe('the same')
  })

  // The delta review (UI-S2): on the welcome screen the language button sits at the right of the header, and
  // its list, centred under it, ran 29 px off the screen, cutting off its right border, the focus ring's right
  // side and the check mark, and the page scrolled sideways (WCAG 1.4.10). It now lines up with the button's
  // right edge.
  test(`[a11y] the welcome screen's language list stays on the screen, on ${size}`, async ({ app, page }) => {
    if (viewport) await page.setViewportSize(viewport)
    expect(await app.open()).toBe('welcome')
    const width = page.viewportSize()!.width
    await page.getByRole('button', { name: `English ${t('language.title')}`, exact: true }).click()
    const list = page.getByRole('list', { name: t('language.title') })
    await expect(list).toBeVisible()
    const box = (await list.boundingBox())!
    expect(box.x, 'its left edge is on the screen').toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, 'its right edge is on the screen').toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(width)
  })
}

/** The language button in Home's header, whichever language it shows. */
function languageButton(page: Page): Locator {
  return page.locator('header button[aria-expanded]')
}

/** The open language list. */
function languageList(page: Page): Locator {
  return page.locator('ul[data-closes-on-escape]')
}

interface ListCheck {
  /** Rows the list's own scrolling couldn't bring wholly inside its box, clear of the notice. */
  unreachable: number[]
  listTop: number
  listBottom: number
  /** The top of the storage notice, or the bottom of the screen without one. */
  limit: number
  /** How far the page moved while every row was brought into view. */
  pageMoved: number
}

/**
 * With the list open: its box, and each row brought into view as a keyboard or a
 * swipe through the list would (scrollIntoView, nearest): it must land wholly
 * inside the list's box, above the notice, with the page itself never moving.
 */
async function checkOpenList(page: Page): Promise<ListCheck> {
  return page.evaluate((noticeText) => {
    const ul = document.querySelector('ul[data-closes-on-escape]') as HTMLElement
    const words = [...document.querySelectorAll('p')].find((p) => p.textContent === noticeText)
    const limit = words?.parentElement ? words.parentElement.getBoundingClientRect().top : window.innerHeight
    const startY = window.scrollY
    const box = ul.getBoundingClientRect()
    const unreachable: number[] = []
    const rows = [...ul.querySelectorAll('li')]
    rows.forEach((li, i) => {
      li.scrollIntoView({ block: 'nearest' })
      const r = li.getBoundingClientRect()
      const inside = r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.bottom <= limit + 0.5 && r.top >= -0.5
      if (!inside) unreachable.push(i)
    })
    return { unreachable, listTop: box.top, listBottom: box.bottom, limit, pageMoved: Math.abs(window.scrollY - startY) }
  }, NOTICE_TEXT)
}

/** Open the list, check it, and close it again with its button. */
async function expectListFits(page: Page, where: string): Promise<void> {
  await expect(languageList(page)).toHaveCount(0)
  await languageButton(page).click()
  await expect(languageList(page)).toBeVisible()
  const check = await checkOpenList(page)
  expect(check.listTop, `${where}: the list's top is on the screen`).toBeGreaterThanOrEqual(0)
  expect(check.listBottom, `${where}: the list ends above the notice, or the screen's bottom`).toBeLessThanOrEqual(check.limit)
  expect(check.unreachable, `${where}: every row can be brought into the list's box`).toEqual([])
  expect(check.pageMoved, `${where}: the page itself never moved`).toBe(0)
  await languageButton(page).click()
  await expect(languageList(page)).toHaveCount(0)
}

// The fourth review of the fixes: at 320 px the open language list's last rows sat under the storage notice, and on
// Home under the hero image (no live card) they ran off the bottom of the screen, reachable only by scrolling the
// page first. The list now opens where its rows fit, else on the side with more room, no taller than that room, and
// scrolls inside itself.
for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
]) {
  const size = `${viewport.width} x ${viewport.height}`
  test(`[a11y] every row of the open language list can be reached above the notice without moving the page, on ${size}`, async ({ app, page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize(viewport)
    expect(await app.open()).toBe('welcome')
    await expectListFits(page, 'the welcome screen')
    await storageWasFull(page)
    await expect(storageNotice(page)).toBeVisible()
    await expectListFits(page, 'the welcome screen with the notice')
    await page.keyboard.press('Escape')
    await expect(storageNotice(page)).toHaveCount(0)

    // Home with a live card.
    await quickNoSignRecord(app)
    expect(await app.waitForHome()).toBe('home')
    await expectListFits(page, 'Home with a card')
    await storageWasFull(page)
    await expect(storageNotice(page)).toBeVisible()
    await expectListFits(page, 'Home with a card and the notice')
    await page.keyboard.press('Escape')
    await expect(storageNotice(page)).toHaveCount(0)

    // Home with no live card: the button under the hero image.
    await app.openActiveRecord()
    await leave(app)
    await app.goHome()
    await expect(app.activeCard()).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expectListFits(page, 'Home with no card')
    await storageWasFull(page)
    await expect(storageNotice(page)).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expectListFits(page, 'Home with no card and the notice')
  })
}

// The audit's RESP-05, the part PR #18 left: the first-visit language list overflowed at every phone width, and at
// 768 and 1280 px its button sat 160 to 420 px from the content, at the far edge of the screen. The header now holds
// to the content's column, and the list, never wider than the screen less 24 px each side, hangs from the button's
// right edge. Every language, at each width.
for (const viewport of [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  const size = `${viewport.width} x ${viewport.height}`
  test(`[a11y] the welcome screen's language button sits in the content column, and its list stays on the screen in every language, on ${size}`, async ({ app, page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize(viewport)
    expect(await app.open()).toBe('welcome')
    const column = await page.locator('main > section').first().evaluate((el) => {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return { left: r.left + parseFloat(style.paddingLeft), right: r.right - parseFloat(style.paddingRight) }
    })
    // Web fonts first: before they arrive, the welcome title is set in a stand-in font, wider in some languages.
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await languageButton(page).click()
    const count = await languageList(page).locator('li').count()
    expect(count, 'every language is on the list').toBe(9)
    await languageButton(page).click()
    for (let i = 0; i < count; i++) {
      await languageButton(page).click()
      await expect(languageList(page)).toBeVisible()
      // Pick the next language from the list itself, then open the list again in that language.
      const lang = await languageList(page).locator('li').nth(i).locator('span[lang]').getAttribute('lang')
      await languageList(page).locator('li').nth(i).getByRole('button').click()
      await expect(page.locator('html')).toHaveAttribute('lang', lang ?? '')
      await languageButton(page).click()
      await expect(languageList(page)).toBeVisible()
      const button = (await languageButton(page).boundingBox())!
      const list = (await languageList(page).boundingBox())!
      expect(Math.abs(button.x + button.width - column.right), `${lang}: the button ends at the content column's right edge`).toBeLessThanOrEqual(1)
      expect(list.x, `${lang}: the list's left edge is on the screen`).toBeGreaterThanOrEqual(0)
      expect(list.x + list.width, `${lang}: the list's right edge is on the screen`).toBeLessThanOrEqual(viewport.width)
      expect(Math.abs(list.x + list.width - (button.x + button.width)), `${lang}: the list hangs from the button's right edge`).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${lang}: no sideways scroll`).toBeLessThanOrEqual(viewport.width)
      await languageButton(page).click()
      await expect(languageList(page)).toHaveCount(0)
    }
  })
}
