// The Fixes tab (plan session "L"), the part a browser can check without
// signing in or really installing ParkProof, on the emulated Pixel 7 (and
// L6a on a desktop browser):
//   L1  a new version shows as a card on Home, and Refresh loads it
//   L2  the privacy policy has the 15 Nov sentence, just after "Delete."
//   L3  Chrome's install offer is a card on Home, in the page
//   L4  no install card or bar on the scanner or in Settings
//   L5  Install opens Chrome's install box; Cancel brings the card back on
//       the next visit only
//   L6  once installed, Home offers no install card
//   L6a the card's x removes it at once, and for good in that browser
//   and, since 7 Dec 2026: the app icons Chrome needs before it offers
//   (L3, BK10), and the menu hint only in browsers that make no offer of
//   their own (BK9 Firefox and Edge, BK10 Chrome, BK14 Samsung Internet)
//
// Neither a new deploy nor a real install happens here. The new version is
// simulated (the page's service worker registration reads as having one
// waiting), and so is Chrome's install offer (a dispatched
// beforeinstallprompt whose prompt() and userChoice the test controls):
// both test ParkProof's own cards and what they do, not Chrome.
//
// Left for a person, because they need a real phone, a real install or an
// account:
// - L1 on the real old version: whether the field tester's Android phone
//   gets the new version, and the old floating pill.
// - L3's offer for real: Chrome making it on the phone ("only after you've
//   used the page a little"), which also needs ParkProof to still pass
//   Chrome's install checks. Here the offer is simulated.
// - L5 and L6 for real: Chrome's own install box, the icon on the home
//   screen, ParkProof opening full screen with no address bar, and closing
//   the Chrome tab.
// - L7 and L10 to L17: they sign in, and the suite never does.
import type { Page } from '@playwright/test'
import { test, expect, exactly, t, DEVICES } from '../support/test'
import {
  INSTALL_DISMISSED_KEY,
  allowFakeUpdate,
  answerInstallBox,
  armFakeUpdate,
  coveredControls,
  expectBelow,
  expectDeletionSentenceAfterDelete,
  expectReload,
  expectStaysAway,
  fixedLayers,
  installCard,
  installPrompts,
  movesWithPage,
  offerInstall,
  positionedAncestors,
  reportInstalled,
  scrollToBottom,
  stored,
  takeOverInstallOffer,
  updateCard,
  waitForServiceWorker,
} from '../support/area-fixes'

// ─── The new version ───────────────────────────────────────────────────────

test('[L1] a new version shows as a card on Home under Got a fine?, only on Home, and Refresh loads it', async ({
  app,
  page,
  context,
}) => {
  await allowFakeUpdate(context)
  // A first visit gets the current version straight away: no card.
  expect(await app.open()).toBe('welcome')
  const card = updateCard(page)
  await waitForServiceWorker(page)
  await expect(card.title).toHaveCount(0)

  // A new version installs and waits while ParkProof is open.
  await armFakeUpdate(page)
  await page.reload()
  expect(await app.waitForHome()).toBe('welcome')
  await expect(card.title).toBeVisible()
  await expect(card.refresh).toBeVisible()
  await expect(card.close).toBeVisible()
  // A card in Home's own flow, under Got a fine? Start here: not the old pill fixed to the bottom.
  await expectBelow(app.button('home.fineStart'), 'Got a fine? Start here', card.card, 'the "New version available" card')
  expect(await positionedAncestors(card.card), 'the card is in the page, nothing fixed or sticky').toEqual([])
  const { scrolled, moved } = await movesWithPage(page, card.card)
  expect(Math.abs(scrolled), 'the page scrolled').toBeGreaterThan(40)
  expect(Math.abs(moved - scrolled), 'the card moved with the page').toBeLessThanOrEqual(1)

  // On Home only: another screen never offers it (its reload would lose the screen's work).
  await app.openScanner()
  await expect(card.title).toHaveCount(0)
  expect(await fixedLayers(page)).toEqual([])
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  await expect(card.title).toBeVisible()

  // Refresh reloads ParkProof, which then runs the new version: no card any more.
  await expectReload(page, () => card.refresh.click())
  expect(await app.waitForHome()).toBe('welcome')
  await expectStaysAway(page, card.title, 'no card after the Refresh')
})

test('[L2] Settings, Open privacy policy: the account deletion sentence comes just after the Delete line', async ({
  app,
  page,
}) => {
  // With no records Home is the welcome screen, and Settings is further down it.
  expect(await app.open()).toBe('welcome')
  await expect(app.welcome).toBeVisible()
  await expectBelow(app.button('landing.cta'), 'Check a parking sign', app.button('home.settings'), 'the Settings row')
  await app.openPrivacyPolicy()
  await expectDeletionSentenceAfterDelete(page)
})

// ─── The install card ──────────────────────────────────────────────────────

test("[L3] Chrome's install offer is an Install ParkProof card on Home, under Got a fine?, moving with the page", async ({
  app,
  page,
  context,
}) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  const card = installCard(page)
  // Nothing until Chrome offers.
  await expectStaysAway(page, card.title, 'no install card before Chrome offers')

  expect(await offerInstall(page), "ParkProof catches Chrome's offer (no mini-infobar)").toBe(true)
  await expect(card.title).toBeVisible()
  await expect(card.install).toHaveText(exactly('installPrompt.install'))
  await expect(card.close).toBeVisible()

  await expectBelow(app.button('home.fineStart'), 'Got a fine? Start here', card.card, 'the Install ParkProof card')
  expect(await positionedAncestors(card.card), 'the card is in the page, nothing fixed or sticky').toEqual([])
  const { scrolled, moved } = await movesWithPage(page, card.card)
  expect(Math.abs(scrolled), 'the page scrolled').toBeGreaterThan(40)
  expect(Math.abs(moved - scrolled), 'the card moved with the page').toBeLessThanOrEqual(1)
  expect(await fixedLayers(page), 'nothing floats over Home').toEqual([])
  expect(await coveredControls(page), 'nothing covers a button').toEqual([])
})

test('[L4] no install card or bar on the scanner or in Settings, and nothing floats over their bottom buttons', async ({
  app,
  page,
  context,
}) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  const card = installCard(page)
  await expect(card.title).toBeVisible()

  // Check a parking sign, scroll to the bottom, then ← Back.
  await app.openScanner()
  await scrollToBottom(page)
  await expect(card.title).toHaveCount(0)
  expect(await fixedLayers(page), 'nothing fixed or sticky on the scanner').toEqual([])
  expect(await coveredControls(page), "nothing covers the scanner's buttons").toEqual([])
  await expect(app.button('scanner.noSignHere')).toBeInViewport()
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  // Still offered on Home.
  await expect(card.title).toBeVisible()

  // Settings, scrolled to the bottom.
  await app.openSettings()
  await scrollToBottom(page)
  await expect(card.title).toHaveCount(0)
  expect(await fixedLayers(page), 'nothing fixed or sticky in Settings').toEqual([])
  expect(await coveredControls(page), "nothing covers Settings' buttons").toEqual([])
  await expect(app.button('prefs.privacyCta')).toBeInViewport()
  await app.back()
  expect(await app.waitForHome()).toBe('welcome')
  await expect(card.title).toBeVisible()
})

test("[L5][L6] Install opens Chrome's install box once, the card goes as it closes, and an installed ParkProof offers no card", async ({
  app,
  page,
  context,
}) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  const card = installCard(page)
  await expect(card.install).toBeVisible()

  // L5: Install on the card opens Chrome's own box, once.
  await card.install.click()
  await expect.poll(() => installPrompts(page)).toBe(1)
  // While Chrome's box is open the card says so and can't be tapped again.
  await expect(card.install).toHaveText(exactly('installPrompt.installing'))
  await expect(card.install).toBeDisabled()
  // Install in Chrome's box: the card goes as soon as the box closes.
  await answerInstallBox(page, 'accepted')
  await expect(card.title).toHaveCount(0)
  expect(await installPrompts(page)).toBe(1)
  expect(await stored(page, INSTALL_DISMISSED_KEY), 'an install is remembered').toBe('1')
  await reportInstalled(page)

  // L6: the installed ParkProof's Home has no install card, even if Chrome offered again.
  await page.reload()
  expect(await app.waitForHome()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  await expectStaysAway(page, card.title, 'no install card once ParkProof is installed')
})

test("[L5] Cancel in Chrome's install box: the card stays away for this visit, and is offered again after a reload", async ({
  app,
  page,
  context,
}) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  const card = installCard(page)
  await card.install.click()
  await expect.poll(() => installPrompts(page)).toBe(1)

  // Cancel in Chrome's box: the card goes.
  await answerInstallBox(page, 'dismissed')
  await expect(card.title).toHaveCount(0)
  // Chrome can offer again straight away: still no card during this visit.
  expect(await offerInstall(page)).toBe(true)
  await expectStaysAway(page, card.title, 'no card again in the same visit after Cancel')
  expect(await stored(page, INSTALL_DISMISSED_KEY), 'a Cancel is not remembered').toBeNull()

  // The tip: reload, Chrome offers again, and the card is back.
  await page.reload()
  expect(await app.waitForHome()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  await expect(card.title).toBeVisible()
  await expect(card.install).toBeEnabled()
})

test('[L6] installed from Chrome\'s menu instead: the card goes, and never comes back', async ({ app, page, context }) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  const card = installCard(page)
  await expect(card.title).toBeVisible()

  // Chrome reports the install (appinstalled) without the card's Install being tapped.
  await reportInstalled(page)
  await expect(card.title).toHaveCount(0)
  expect(await installPrompts(page), "the card never opened Chrome's box").toBe(0)
  expect(await stored(page, INSTALL_DISMISSED_KEY)).toBe('1')

  await page.reload()
  expect(await app.waitForHome()).toBe('welcome')
  expect(await offerInstall(page)).toBe(true)
  await expectStaysAway(page, card.title, 'no install card after the install')
})

test.describe('at the computer', () => {
  test.use(DEVICES.desktop)

  test("[L6a] the card's x removes it at once, and after a reload it stays gone", async ({ app, page, context }) => {
    await takeOverInstallOffer(context)
    expect(await app.open()).toBe('welcome')
    expect(await offerInstall(page)).toBe(true)
    const card = installCard(page)
    await expect(card.title).toBeVisible()

    // The card sits in the page and moves with it.
    await expectBelow(app.button('home.fineStart'), 'Got a fine? Start here', card.card, 'the Install ParkProof card')
    expect(await positionedAncestors(card.card), 'the card is in the page, nothing fixed or sticky').toEqual([])
    const { scrolled, moved } = await movesWithPage(page, card.card)
    expect(Math.abs(scrolled), 'the page scrolled').toBeGreaterThan(40)
    expect(Math.abs(moved - scrolled), 'the card moved with the page').toBeLessThanOrEqual(1)

    // The x removes it at once.
    await card.close.click()
    await expect(card.title).toHaveCount(0, { timeout: 1_000 })
    expect(await installPrompts(page), "the x never opens Chrome's box").toBe(0)
    expect(await stored(page, INSTALL_DISMISSED_KEY), 'closing it is remembered in this browser').toBe('1')

    // After a reload it stays gone, even when Chrome offers again.
    await page.reload()
    expect(await app.waitForHome()).toBe('welcome')
    expect(await offerInstall(page)).toBe(true)
    await expectStaysAway(page, card.title, 'the closed card is not offered again in this browser')
  })
})

// ─── The app icons and the install hint (7 Dec 2026) ───────────────────────
//
// Chrome makes its install offer only when the manifest has a real icon of
// at least 144 px. From 10 Nov to 7 Dec every icon URL answered with the
// app's index.html (the icons weren't in git, so the deploys shipped none),
// and Chrome never offered: the missing Install card of 28 Nov. Chrome's
// own install check can't run in the suite's Chromium, so this checks what
// it needs: each icon a real PNG of the size the manifest says.

/** Width and height from a PNG's header, or null when the bytes aren't a PNG. */
function pngSize(body: Buffer): string | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (body.length < 24 || signature.some((v, i) => body[i] !== v)) return null
  return `${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`
}

test('[L3][BK10] every icon the manifest names is a real PNG of its size, one of them at least 144 px, and so is the Apple touch icon', async ({
  app,
  page,
}) => {
  expect(await app.open()).toBe('welcome')
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestHref, 'the page links its manifest').toBeTruthy()
  const manifestUrl = new URL(manifestHref ?? '', page.url()).toString()
  const manifestResponse = await page.request.get(manifestUrl)
  expect(manifestResponse.ok(), manifestUrl).toBe(true)
  const manifest = (await manifestResponse.json()) as { icons?: Array<{ src: string; sizes: string; purpose?: string }> }
  const icons = manifest.icons ?? []
  expect(icons.length, 'the manifest lists icons').toBeGreaterThan(0)

  for (const icon of icons) {
    const url = new URL(icon.src, manifestUrl).toString()
    const response = await page.request.get(url)
    expect(response.status(), url).toBe(200)
    expect(response.headers()['content-type'] ?? '', `${url} is an image, not a page`).toMatch(/^image\/png/)
    expect(pngSize(await response.body()), `${url} is a PNG of the size the manifest says`).toBe(icon.sizes)
  }
  const usable = icons.filter((i) => !i.purpose || i.purpose.split(/\s+/).includes('any'))
  expect(
    usable.some((i) => Number.parseInt(i.sizes, 10) >= 144),
    "an icon of 144 px or more for Chrome's install check",
  ).toBe(true)

  const touchHref = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  expect(touchHref, 'the page links an Apple touch icon').toBeTruthy()
  const touchUrl = new URL(touchHref ?? '', page.url()).toString()
  const touch = await page.request.get(touchUrl)
  expect(touch.headers()['content-type'] ?? '', `${touchUrl} is an image`).toMatch(/^image\/png/)
  expect(pngSize(await touch.body()), touchUrl).toBe('180x180')
})

/** The Android menu hint ("Install ParkProof", its body and Got it), shown when the browser makes no offer of its own. */
function androidHint(page: Page) {
  const body = page.getByText(exactly('installPrompt.androidBody'))
  const gotIt = page.getByRole('button', { name: exactly('installPrompt.androidDismiss') })
  return { body, gotIt }
}

/** What ParkProof stores once Got it was tapped on the Android menu hint (src/lib/install-offer.ts). */
const ANDROID_HINT_DISMISSED_KEY = 'parkproof.android-install-hint-dismissed.v1'

/** ParkProof waits this long after startup for the browser's own offer before it shows the hint (INSTALL_OFFER_WAIT_MS). */
const HINT_WAIT_MS = 5_000

test("[BK10] Chrome never gets the menu hint: no offer means no card and no hint, and Chrome's offer brings the card", async ({
  app,
  page,
  context,
}) => {
  await takeOverInstallOffer(context)
  expect(await app.open()).toBe('welcome')
  await page.waitForTimeout(HINT_WAIT_MS + 3_000)
  const hint = androidHint(page)
  await expect(hint.body, 'no menu hint in Chrome').toHaveCount(0)
  const card = installCard(page)
  await expect(card.title, 'no card before Chrome offers').toHaveCount(0)

  expect(await offerInstall(page)).toBe(true)
  await expect(card.install, 'the card, with Install').toBeVisible()
  await expect(hint.body).toHaveCount(0)
})

test.describe('in Firefox for Android', () => {
  // Firefox never fires beforeinstallprompt; its menu adds ParkProof to the home screen.
  test.use({ userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0' })

  test('[BK9] the menu hint shows about 5 s after startup, and Got it removes it for good in that browser', async ({
    app,
    page,
    context,
  }) => {
    await takeOverInstallOffer(context)
    expect(await app.open()).toBe('welcome')
    const hint = androidHint(page)
    // When the hint came, counted in the page from startup: main.tsx is a
    // module script, so its wait (INSTALL_OFFER_WAIT_MS) starts just before
    // DOMContentLoaded, whatever the network took before that.
    const shownAt = (await (
      await page.waitForFunction((text) => (document.body.innerText.includes(text) ? performance.now() : 0), t('installPrompt.androidBody'), {
        polling: 'raf',
        timeout: HINT_WAIT_MS + 10_000,
      })
    ).jsonValue()) as number
    const startup = await page.evaluate(
      () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).domContentLoadedEventStart,
    )
    expect(shownAt - startup, 'not before the browser had its chance to offer').toBeGreaterThanOrEqual(HINT_WAIT_MS - 500)
    expect(shownAt - startup, 'and soon after that').toBeLessThanOrEqual(HINT_WAIT_MS + 1_000)
    await expect(hint.body).toBeVisible()
    await expect(page.getByText(exactly('installPrompt.androidTitle'))).toBeVisible()
    // The hint and the card share the title "Install ParkProof": the card is the one with Install.
    await expect(installCard(page).install, 'no Install button: Firefox made no offer').toHaveCount(0)

    await hint.gotIt.click()
    await expect(hint.body).toHaveCount(0)
    expect(await stored(page, ANDROID_HINT_DISMISSED_KEY)).toBe('1')

    await page.reload()
    expect(await app.waitForHome()).toBe('welcome')
    await page.waitForTimeout(HINT_WAIT_MS + 3_000)
    await expect(hint.body, 'Got it holds after a reload').toHaveCount(0)
  })
})

test.describe('in Edge for Android', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0',
  })

  test('[BK9] the menu hint shows when Edge makes no offer, and an offer that comes later replaces it with the card', async ({
    app,
    page,
    context,
  }) => {
    await takeOverInstallOffer(context)
    expect(await app.open()).toBe('welcome')
    const hint = androidHint(page)
    await expect(hint.body).toBeVisible({ timeout: HINT_WAIT_MS + 10_000 })

    expect(await offerInstall(page)).toBe(true)
    const card = installCard(page)
    await expect(card.install, 'the card, with Install').toBeVisible()
    await expect(hint.body, 'a real offer replaces the hint').toHaveCount(0)
  })
})

test.describe('in Samsung Internet', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  })

  test('[BK14] no menu hint when Samsung Internet makes no offer, and no Install card when it does (Play Protect blocks installs from it)', async ({
    app,
    page,
    context,
  }) => {
    await takeOverInstallOffer(context)
    expect(await app.open()).toBe('welcome')
    // No offer: once the wait from startup is over, the hint Firefox gets (BK9) must not come.
    await page.waitForTimeout(HINT_WAIT_MS + 3_000)
    await expect(androidHint(page).body, 'no menu hint with no offer').toHaveCount(0)
    await expect(installCard(page).install, 'no Install card with no offer').toHaveCount(0)
    // The browser offers: ParkProof still catches it (so no browser banner), and shows no card.
    expect(await offerInstall(page), 'ParkProof still catches the offer, so no browser banner either').toBe(true)
    await expectStaysAway(page, installCard(page).install, 'no Install card when Samsung Internet offers')
    await expect(androidHint(page).body).toHaveCount(0)
  })
})
