// The phone's back button, on the emulated Pixel 7: Android's back gesture
// or key, and Chrome's back arrow. page.goBack() takes one step back in
// the tab's history, which is what those do, and ParkProof gets the same
// `popstate` a phone's back press gives it.
//
// What it should do (src/lib/back-nav.ts, live since the 7 Dec 2026 deploy):
// the phone's back does what the screen's own Back does. It closes an open
// sheet first, then goes up one screen, and only a back on Home leaves
// ParkProof (to the page before it; in the installed app, the app closes).
// A record goes back where it was opened from: History to History, Home's
// card to Home, the "Currently parked" list to the list. A new screen opens
// at its top, and back puts the screen below where the driver left it.
//
// Left for a person (the plan's BK steps): the real phone. page.goBack()
// moves to the previous entry by its index, so it can't show Chrome
// skipping entries a page added without a tap (Chrome's back-button
// intervention), Android's back swipe reaching the page as a cancelled
// touch, nor the installed app closing.
import type { Page } from '@playwright/test'
import { test, expect, escapeRegExp, exactly, t } from '../support/test'
import {
  ANOTHER_PAGE_TITLE,
  inParkProof,
  noSignHistoryRow,
  openFromAnotherPage,
  phoneBack,
  quickNoSignRecord,
  scrollToBottom,
  sessionHistory,
  settleHistory,
} from '../support/area-fixes'
import { leave } from '../support/area-kd'

/** The window's scroll position, in px from the top. */
function scrollY(page: Page): Promise<number> {
  return page.evaluate(() => Math.round(window.scrollY))
}

/** Back put the screen where the driver left it: within a few px (a font or an image can settle a pixel or two). */
async function expectScrollNear(page: Page, y: number, what: string): Promise<void> {
  await expect.poll(() => scrollY(page), { message: what, timeout: 5_000 }).toBeGreaterThanOrEqual(y - 4)
  expect(await scrollY(page), what).toBeLessThanOrEqual(y + 4)
}

/** How far the page is from its bottom, in px: 0 when scrolled all the way down. */
function distanceFromBottom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement
    return Math.round(root.scrollHeight - root.clientHeight - root.scrollTop)
  })
}

/** "Currently parked", the list behind Home's "+1 more" pill. */
function activeListHeading(page: Page) {
  return page.getByRole('heading', { name: exactly('active.allActiveHeader') })
}

/** A record's row on the "Currently parked" list ("Open parking record at ..."). */
function activeListRows(page: Page) {
  const prefix = t('active.listCardAria').split('{{')[0]
  return page.getByRole('button', { name: new RegExp(`^\\s*${escapeRegExp(prefix)}`) })
}

test("[back][BK1] Settings: the phone's back lands on Home, and a back on Home then leaves ParkProof", async ({ app, page }) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await app.tap('home.settings')
  await expect(app.heading('prefs.header')).toBeVisible()

  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from Settings stays in ParkProof (it went to ${page.url()})`).toBe(true)
  expect(await app.waitForHome(10_000)).toBe('welcome')
  await expect(app.heading('prefs.header')).toHaveCount(0)

  // Home is ParkProof's first screen: the next back leaves it.
  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
})

test("[back][BK1] History: the phone's back lands on Home", async ({ app, page }) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.openHistory()
  await expect(noSignHistoryRow(page)).toHaveCount(1)

  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from History stays in ParkProof (it went to ${page.url()})`).toBe(true)
  expect(await app.waitForHome(10_000)).toBe('home')
  await expect(app.heading('history.header')).toHaveCount(0)
})

test("[back][BK1] a record opened from History: the phone's back lands on History, then Home, then leaves ParkProof", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.openHistory()
  await noSignHistoryRow(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await expect(app.backButton()).toHaveText(exactly('common.backToHistory'))

  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from a record stays in ParkProof (it went to ${page.url()})`).toBe(true)
  await expect(app.heading('history.header')).toBeVisible({ timeout: 10_000 })
  await expect(app.heading('session.header')).toHaveCount(0)

  await phoneBack(page)
  expect(inParkProof(page), 'the next back, from History, stays in ParkProof').toBe(true)
  expect(await app.waitForHome(10_000)).toBe('home')

  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
})

// The phone's back must still leave ParkProof from Home, also after the
// screens' own back buttons were used: the fix must never trap the driver.
test("[back] Home: the phone's back leaves ParkProof, also after a screen's own back button brought the driver Home", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await app.openSettings()
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  await app.openScanner()
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  await settleHistory(page)
  const before = await sessionHistory(page)
  expect(before.urls[before.index], 'on ParkProof').toMatch(/\/app\//)

  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
  expect(inParkProof(page)).toBe(false)
})

test("[back][BK5] a record opened from Home's card: its Back reads Home, and the phone's back and the Back both land on Home", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)

  await app.activeCard().first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await expect(app.backButton()).toHaveText(exactly('common.backToHome'))
  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from the card's record stays in ParkProof (it went to ${page.url()})`).toBe(true)
  expect(await app.waitForHome(10_000)).toBe('home')
  await expect(app.heading('session.header')).toHaveCount(0)

  // The screen's own Back goes to the same place.
  await app.activeCard().first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await app.back()
  expect(await app.waitForHome(10_000)).toBe('home')

  // Home: the next back leaves ParkProof.
  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
})

test("[back][BK5] a record opened from the Currently parked list goes back to the list, then Home, then leaves ParkProof", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await quickNoSignRecord(app)

  const pill = page.getByRole('button', { name: exactly('active.morePillAria', { count: 1 }) })
  await pill.click()
  await expect(activeListHeading(page)).toBeVisible()
  await expect(app.backButton()).toHaveText(exactly('common.back'))
  await expect(activeListRows(page)).toHaveCount(2)

  await activeListRows(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await expect(app.backButton()).toHaveText(exactly('common.back'))

  await phoneBack(page)
  await expect(activeListHeading(page), 'the first back lands on the list').toBeVisible({ timeout: 10_000 })
  await phoneBack(page)
  expect(await app.waitForHome(10_000)).toBe('home')

  // The screens' own Backs go to the same places.
  await pill.click()
  await expect(activeListHeading(page)).toBeVisible()
  await activeListRows(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()
  await app.back()
  await expect(activeListHeading(page)).toBeVisible()
  await app.back()
  expect(await app.waitForHome(10_000)).toBe('home')

  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
})

test('[back][BK4] Settings and Privacy open at their top, and back puts Settings and Home where they were left', async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  // Home scrolled down to its Settings row (a tap that has to scroll first
  // would move the page itself).
  await scrollToBottom(page)
  await app.button('home.settings').scrollIntoViewIfNeeded()
  const homeY = await scrollY(page)
  expect(homeY, 'Home is long enough to scroll on this phone').toBeGreaterThan(100)

  await app.tap('home.settings')
  await expect(app.heading('prefs.header')).toBeVisible()
  expect(await scrollY(page), 'Settings opens at its top').toBeLessThanOrEqual(1)
  await expect(app.backButton()).toBeInViewport()

  await scrollToBottom(page)
  await app.button('prefs.privacyCta').scrollIntoViewIfNeeded()
  const settingsY = await scrollY(page)
  expect(settingsY, 'Settings is long enough to scroll on this phone').toBeGreaterThan(100)
  await app.tap('prefs.privacyCta')
  await expect(app.heading('privacy.header')).toBeVisible()
  expect(await scrollY(page), 'Privacy opens at its top').toBeLessThanOrEqual(1)
  await expect(app.backButton()).toBeInViewport()

  await phoneBack(page)
  await expect(app.heading('prefs.header')).toBeVisible({ timeout: 10_000 })
  await expectScrollNear(page, settingsY, 'back puts Settings where it was left')

  await phoneBack(page)
  expect(await app.waitForHome(10_000)).toBe('welcome')
  await expectScrollNear(page, homeY, 'back puts Home where it was left')

  // Settings opened again is a new visit: at its top.
  await app.tap('home.settings')
  await expect(app.heading('prefs.header')).toBeVisible()
  expect(await scrollY(page), 'Settings opened again starts at its top').toBeLessThanOrEqual(1)
})

test("[back][BK3][BK6] back closes the record's sheets first: Share, then I've left as Cancel, and the record stays where it was", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.activeCard().first().click()
  await expect(app.heading('session.header')).toBeVisible()
  // Both parts signed first: a signature that lands later adds a panel above
  // the fold, and the browser's scroll anchoring would move the page for a
  // change the driver never sees.
  await app.waitForSignedParts(2)

  // Share where the car is, then back: only the sheet closes, and the record
  // doesn't move. Scrolled down a little first, as the plan's BK6 says, so a
  // jump back to the top would show.
  const share = app.button('share.action')
  await share.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const recordY = await scrollY(page)
  expect(recordY, 'the record is scrolled down a little').toBeGreaterThan(50)
  await expect(share).toBeInViewport()
  await share.click()
  const shareSheet = page.getByRole('dialog')
  await expect(shareSheet).toHaveCount(1)
  await phoneBack(page)
  await expect(shareSheet, 'back closes the Share sheet').toHaveCount(0)
  await expect(app.heading('session.header'), 'and leaves the record on screen').toBeVisible()
  expect(inParkProof(page)).toBe(true)
  await expectScrollNear(page, recordY, 'the record behind the Share sheet did not move')

  // I've left, then back: the sheet closes as Cancel would. The record isn't
  // ended, and it hasn't moved.
  const iveLeft = app.button('session.endSession')
  await iveLeft.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const endY = await scrollY(page)
  expect(endY, "the record is scrolled down to I've left").toBeGreaterThan(50)
  await iveLeft.click()
  const departure = page.getByRole('dialog')
  await expect(departure.getByRole('button', { name: exactly('departure.confirm') })).toBeVisible()
  await phoneBack(page)
  await expect(departure, "back closes the I've left sheet").toHaveCount(0)
  await expect(app.heading('session.header')).toBeVisible()
  await expect(app.button('session.endSession'), "the record isn't ended: I've left is still offered").toBeVisible()
  await expectScrollNear(page, endY, "the record behind the I've left sheet did not move")

  // The next back goes Home, where the car is still parked.
  await phoneBack(page)
  expect(await app.waitForHome(10_000)).toBe('home')
  await expect(app.activeCard()).toHaveCount(1)
})

test("[BK6] Confirm I've left at the bottom of a record: the page stays at its bottom, not pulled up to the status", async ({
  app,
  page,
}) => {
  // The emulator run of 13 Dec 2026: focus went back to the record's status
  // line with a plain focus(), which pulled the page up to it (scrollY 1085
  // to 81, with "← Home" just off the top). It goes there with
  // preventScroll now (src/lib/use-modal-focus.ts).
  //
  // Ending takes I've left, the add-evidence buttons and Hand over off the
  // record and adds its departure row, so the page gets shorter and the
  // browser moves it up to its new bottom. Started at the bottom, the page
  // stays there, give or take a settle (SETTLE_PX: a signature landing
  // above the screen nudged it 16 px on a dev server). A focus() that
  // scrolled to the status would put it far from its bottom.
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.activeCard().first().click()
  await expect(app.heading('session.header')).toBeVisible()
  // Both parts signed first, as in the step above.
  await app.waitForSignedParts(2)

  // At the bottom of the record, where I've left is.
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
  const iveLeft = app.button('session.endSession')
  await expect(iveLeft, "I've left is on screen").toBeInViewport()
  expect(await distanceFromBottom(page), 'the record is at its bottom').toBeLessThanOrEqual(2)
  // The status line (RECORD_STATUS_ID in src/lib/focus-targets.ts) has no
  // role or name of its own. Off screen here, so a focus() that scrolled to
  // it would move the page.
  const status = page.locator('#record-status')
  await expect(status, 'the status line is off screen').not.toBeInViewport()

  await leave(app)
  await expect(iveLeft, "the record ended: I've left is gone").toHaveCount(0)
  await expect(status, 'focus is on the status line, for a screen reader').toBeFocused()
  const SETTLE_PX = 80
  // The least a scroll to the status would move the page from its bottom
  // (the status at the top of the screen): it must be more than the settle
  // this step allows, or the step couldn't tell the two apart.
  const pullToStatus = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement
    const top = document.getElementById('record-status')!.getBoundingClientRect().top + root.scrollTop
    return Math.round(root.scrollHeight - root.clientHeight - top)
  })
  expect(pullToStatus, 'the ended record is long enough for this step').toBeGreaterThan(SETTLE_PX)
  await expect
    .poll(() => distanceFromBottom(page), {
      message: 'the page is still at its bottom: focus on the status line did not pull it up',
      timeout: 5_000,
    })
    .toBeLessThanOrEqual(SETTLE_PX)
  await expect(app.button('session.deleteSession'), 'Delete, the last button, is still on screen').toBeInViewport()
})
