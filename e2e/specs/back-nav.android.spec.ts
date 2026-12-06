// The phone's back button, on the emulated Pixel 7: Android's back gesture
// or key, and Chrome's back arrow. page.goBack() takes one step back in
// the tab's history, which is what those do, and ParkProof gets the same
// `popstate` a phone's back press gives it.
//
// What it should do (the plan's behaviours list, and the fix's design): the
// phone's back does what the screen's own back button does, so from
// Settings it lands on Home, from History on Home, from a record opened
// from History on History, and only a back on Home leaves ParkProof (to
// the page before it; in the installed app, the app closes).
//
// KNOWN BUG on the live site (6 Dec 2026): ParkProof adds no history
// entries of its own, so the phone's back from any screen leaves ParkProof
// at once. A fix (branch fix/android-back-install) is being deployed. The
// tests that check the fixed behaviour call test.fail() just before the
// first back press: everything before it (opening ParkProof, saving a
// record, reaching the screen) must still pass, and only the back press
// is expected to fail. REMOVE EACH test.fail() LINE ONCE THE FIX IS LIVE:
// a test that then passes is reported as "expected to fail, but passed".
//
// Left for a person: the real phone. page.goBack() moves to the previous
// entry by its index, so it can't show Chrome skipping entries a page added
// without a tap (Chrome's back-button intervention), nor the installed
// app closing. The fix's device check (the field tester's Android phone)
// covers those.
import { test, expect } from '../support/test'
import {
  ANOTHER_PAGE_TITLE,
  inParkProof,
  noSignHistoryRow,
  openFromAnotherPage,
  phoneBack,
  quickNoSignRecord,
  sessionHistory,
  settleHistory,
} from '../support/area-fixes'

/** Why the tests below are expected to fail today. Remove the test.fail() calls once the fix is live. */
const KNOWN_BUG =
  "Known bug on the live site (6 Dec 2026): the phone's back leaves ParkProof from every screen. Fix on branch fix/android-back-install. Remove this test.fail() once the fix is live."

test("[back] Settings: the phone's back lands on Home, and a back on Home then leaves ParkProof", async ({ app, page }) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await app.tap('home.settings')
  await expect(app.heading('prefs.header')).toBeVisible()

  test.fail(true, KNOWN_BUG) // REMOVE once the back-button fix is live.
  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from Settings stays in ParkProof (it went to ${page.url()})`).toBe(true)
  expect(await app.waitForHome(10_000)).toBe('welcome')
  await expect(app.heading('prefs.header')).toHaveCount(0)

  // Home is ParkProof's first screen: the next back leaves it.
  await phoneBack(page)
  await expect(page).toHaveTitle(ANOTHER_PAGE_TITLE)
})

test("[back] History: the phone's back lands on Home", async ({ app, page }) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.openHistory()
  await expect(noSignHistoryRow(page)).toHaveCount(1)

  test.fail(true, KNOWN_BUG) // REMOVE once the back-button fix is live.
  await phoneBack(page)
  expect(inParkProof(page), `the phone's back from History stays in ParkProof (it went to ${page.url()})`).toBe(true)
  expect(await app.waitForHome(10_000)).toBe('home')
  await expect(app.heading('history.header')).toHaveCount(0)
})

test("[back] a record opened from History: the phone's back lands on History, then Home, then leaves ParkProof", async ({
  app,
  page,
}) => {
  expect(await openFromAnotherPage(app)).toBe('welcome')
  await quickNoSignRecord(app)
  await app.openHistory()
  await noSignHistoryRow(page).first().click()
  await expect(app.heading('session.header')).toBeVisible()

  test.fail(true, KNOWN_BUG) // REMOVE once the back-button fix is live.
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

// Not a known bug: today the phone's back leaves ParkProof from Home, and
// it must still do so once the fix is live, also after the screen's own
// back buttons were used (the fix must never trap the driver in ParkProof).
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
