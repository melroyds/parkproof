// The design audit of December 2026, RESP-12: with a sheet open, a swipe on
// the sheet or on the dim behind it scrolled the page underneath. The record
// moved 235 px behind the Share sheet, so the driver was somewhere else when
// it closed. Now an open sheet holds the page still (index.css), the page is
// exactly where it was when the sheet closes, and it scrolls again as soon as
// the sheet has gone. The one sheet that moves the page on purpose, Confirm
// I've left on a record, is BK6 in back-nav.android.spec.ts.
//
// The drags are touches sent to Chromium as a finger's would be
// (Input.dispatchTouchEvent: a press, moves, a release), so they take the
// same path: overflow, overscroll and scroll chaining included. Chromium's
// own synthetic scroll gesture didn't scroll even a page with no sheet in
// headless runs, so it can't show anything here. A mouse wheel too, for a
// desktop browser.
//
// Left for a person: Safari's own touch scrolling and its bounce on an
// iPhone (the owner's test plan, D9).
import type { Locator, Page } from '@playwright/test'
import { test, expect, t } from '../support/test'
import { quickNoSignRecord } from '../support/area-fixes'

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY))
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A finger pressed at (x, y), dragged `distance` px up the screen and lifted. */
async function dragUp(page: Page, x: number, y: number, distance: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    const at = (dy: number) => [{ x: Math.round(x), y: Math.round(y - dy) }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
    const steps = 15
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at((distance * i) / steps) })
      await pause(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await cdp.detach()
  }
  // Room for a fling to run out.
  await pause(400)
}

/** A mouse wheel turned down over (x, y). */
async function wheelDown(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, 400)
  await pause(400)
}

/**
 * Marks the record's element at the middle of the screen, under the dim if a
 * sheet is open. Where its top is on the screen is what the driver sees of
 * the record: a scroll moves it, and a late change higher up in the record
 * doesn't, because the browser's scroll anchoring keeps what is on screen in
 * place by moving window.scrollY instead.
 */
async function markMiddleOfRecord(page: Page): Promise<void> {
  await page.evaluate(() => {
    const under = document
      .elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2)
      .find((el) => el.closest('main') && !el.closest('[role="dialog"]'))
    if (!under) throw new Error('nothing of the record at the middle of the screen')
    ;(window as unknown as { __middle: Element }).__middle = under
  })
}

/** Where the marked element's top is on the screen, in px. */
function middleTop(page: Page): Promise<number> {
  return page.evaluate(() => Math.round((window as unknown as { __middle: Element }).__middle.getBoundingClientRect().top))
}

/** Waits until the record's height has held still for a second: signing and the like have finished changing it. */
async function recordSettled(page: Page): Promise<void> {
  let last = -1
  await expect
    .poll(
      async () => {
        const height = await page.evaluate(() => document.documentElement.scrollHeight)
        const still = height === last
        last = height
        return still
      },
      { message: 'the record stops changing height', intervals: [1_000], timeout: 30_000 },
    )
    .toBe(true)
}

/**
 * Drags up from the bottom of the sheet's panel and from the dim above it,
 * and a wheel over each. Returns where the record's middle was on the
 * screen after each.
 */
async function tryToScrollBehind(page: Page, sheet: Locator): Promise<string[]> {
  const panel = sheet.locator(':scope > *').first()
  const box = await panel.boundingBox()
  expect(box, 'the sheet has a panel').not.toBeNull()
  const x = box!.x + box!.width / 2
  const places: [string, number][] = [['the panel', box!.y + box!.height - 20]]
  // The dim above a panel that rises from the bottom of the screen, when
  // there is enough of it to press on.
  if (box!.y > 40) places.push(['the dim', box!.y - 12])
  const seen: string[] = []
  for (const [where, y] of places) {
    for (let i = 0; i < 2; i++) {
      await dragUp(page, x, y, 300)
      seen.push(`after a drag on ${where}: ${await middleTop(page)}`)
    }
    await wheelDown(page, x, y)
    seen.push(`after a wheel on ${where}: ${await middleTop(page)}`)
  }
  return seen
}

for (const viewport of [null, { width: 320, height: 568 }]) {
  const size = viewport ? `${viewport.width} x ${viewport.height}` : 'a Pixel 7'
  test(`[a11y] an open sheet holds the record still, and the record is where it was when the sheet closes (RESP-12), on ${size}`, async ({
    app,
    page,
  }) => {
    if (viewport) await page.setViewportSize(viewport)
    await app.open()
    await quickNoSignRecord(app)
    expect(await app.waitForHome()).toBe('home')
    await app.openActiveRecord()
    // Both parts signed first: a signature that lands later adds a panel
    // above the fold, and the browser's scroll anchoring would move the page
    // for a reason that has nothing to do with the sheet.
    await app.waitForSignedParts(2)

    for (const opener of ['share.action', 'handover.action', 'session.endSession'] as const) {
      await recordSettled(page)
      // Halfway down the record, so a drag either way would show.
      const recordY = await page.evaluate(() => {
        const room = document.documentElement.scrollHeight - window.innerHeight
        window.scrollTo({ top: Math.floor(room / 2), behavior: 'instant' })
        return Math.round(window.scrollY)
      })
      expect(recordY, 'the record has room to scroll both ways').toBeGreaterThan(100)
      await markMiddleOfRecord(page)
      const top = await middleTop(page)
      // Opened where it is, without scrolling it into view first.
      await app.button(opener).first().evaluate((el) => (el as HTMLElement).click())
      const sheet = page.getByRole('dialog')
      await expect(sheet).toHaveCount(1)
      const seen = await tryToScrollBehind(page, sheet)
      expect(seen, `${t(opener)}: the record behind the sheet never moves`).toEqual(
        seen.map((line) => line.replace(/-?\d+$/, String(top))),
      )
      await sheet.getByRole('button', { name: t('common.cancel'), exact: true }).click()
      await expect(sheet).toHaveCount(0)
      expect(await middleTop(page), `${t(opener)}: the record is where it was when the sheet closes`).toBe(top)
    }

    // With no sheet open, the record scrolls again.
    const { width, height } = page.viewportSize()!
    const before = await scrollY(page)
    await dragUp(page, width / 2, height * 0.7, 200)
    expect(await scrollY(page), 'a drag scrolls the record once the sheet has gone').toBeGreaterThan(before + 50)
  })
}
