// A reminder tapped with no connection (a basement car park), on the
// emulated Pixel 7. The app saved on the phone has to open it: a parking
// reminder opens its record, a weekly one the weekly reminders. Until
// 23 Dec 2026 the phone showed the browser's own error page instead, over
// ParkProof when it was open (src/service-worker.ts, "Page loads").
//
// On the live site these tests fail until that fix is deployed. To run them
// on a build of your own, see E2E_BASE_URL in e2e/README.md (the dev server
// has no service worker).
//
// The suite never subscribes to push, so no real reminder is tapped here.
// Each test does the two things the worker does for a tap. ParkProof closed:
// the reminder's address opens in a window that wasn't showing ParkProof.
// ParkProof open: the worker's own handler takes that window to the address.
//
// Left for a person: a real reminder on a real phone in airplane mode, on
// Android and on an iPhone with ParkProof on the Home Screen.
import type { BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { inParkProof, phoneBack, quickNoSignRecord, waitForServiceWorker } from '../support/area-fixes'
import { RECORD_W_RULE_NAME, openChainPanel, recordWRule, ruleCard, seedWeeklyRules } from '../support/area-gh'

/** Airplane mode, and the proof of it: something the phone hasn't saved can't be fetched. */
async function loseConnection(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(true)
  const fetched = await page.evaluate(() => fetch(`/app/not-saved-${Date.now()}`).then(() => true, () => false))
  expect(fetched, 'the phone still has a connection').toBe(false)
}

/** ParkProof is closed, and the driver taps a reminder: its address opens in a window of its own. */
async function tapWithParkProofClosed(page: Page, address: string): Promise<void> {
  await page.goto('about:blank')
  await page.goto(address)
}

/**
 * ParkProof is open, and the driver taps a reminder: the worker's own
 * notificationclick handler, run in the real worker on the real window.
 * Only the browser's event is a stand-in, because a page can't make one. So
 * the browser refuses the handler's last step, bringing the window to the
 * front, which takes a real tap (hence allSettled). What the window shows
 * is for the test to check.
 */
async function tapWithParkProofOpen(context: BrowserContext, address: string): Promise<void> {
  const [worker] = context.serviceWorkers()
  await worker.evaluate(async (url) => {
    const work: Promise<unknown>[] = []
    self.dispatchEvent(
      Object.defineProperties(new Event('notificationclick'), {
        notification: { value: { close: () => {}, data: { url } } },
        waitUntil: { value: (promise: Promise<unknown>) => work.push(promise) },
      }),
    )
    await Promise.allSettled(work)
  }, address)
}

/** The one record on this phone. */
function recordId(page: Page): Promise<string> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('parkproof.sessions.v1') ?? '[]')[0].id)
}

test('[offline] a parking reminder opens its record with no connection, and back goes Home', async ({ app, page, context }) => {
  await app.open()
  await waitForServiceWorker(page)
  await quickNoSignRecord(app)
  const reminder = `/app/?session=${await recordId(page)}`
  await loseConnection(context, page)

  await test.step('ParkProof closed', async () => {
    await tapWithParkProofClosed(page, reminder)
    await expect(app.heading('session.header')).toBeVisible()
    // The phone's own back, once the driver has tapped something on the record.
    await openChainPanel(page)
    await phoneBack(page)
    expect(inParkProof(page), `the phone's back stays in ParkProof (it went to ${page.url()})`).toBe(true)
    expect(await app.waitForHome()).toBe('home')
  })

  await test.step('ParkProof open on Home', async () => {
    await tapWithParkProofOpen(context, reminder)
    await expect(app.heading('session.header')).toBeVisible()
    await app.back()
    expect(await app.waitForHome()).toBe('home')
  })
})

test('[offline] a weekly reminder opens the weekly reminders with no connection, and back goes Home', async ({ app, page, context }) => {
  await seedWeeklyRules(context, [recordWRule()])
  await app.open()
  await waitForServiceWorker(page)
  const reminder = '/app/?recurring=open'
  await loseConnection(context, page)

  await test.step('ParkProof closed', async () => {
    await tapWithParkProofClosed(page, reminder)
    await expect(app.heading('recurring.title')).toBeVisible()
    await expect(ruleCard(page, RECORD_W_RULE_NAME)).toBeVisible()
    await app.back()
    await app.waitForHome()
  })

  await test.step('ParkProof open on Home', async () => {
    await tapWithParkProofOpen(context, reminder)
    await expect(app.heading('recurring.title')).toBeVisible()
    await expect(ruleCard(page, RECORD_W_RULE_NAME)).toBeVisible()
    await app.back()
    await app.waitForHome()
  })
})
