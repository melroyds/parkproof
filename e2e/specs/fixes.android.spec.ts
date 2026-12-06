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
import { test, expect, exactly, DEVICES } from '../support/test'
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
