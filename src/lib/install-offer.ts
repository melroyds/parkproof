// "Install ParkProof" on Android (InstallPromptBanner, on Home), from the
// browser's own `beforeinstallprompt`. Chrome fires it once the page passes
// its install checks, a first visit included (Chrome 131 stopped waiting for
// the site to be used enough first). It can come before Home is on screen (a
// reminder tap opens a record, a scan is in progress), so it is caught here
// from startup (main.tsx) and kept until Home offers it. Catching it
// (preventDefault) also stops the browser's own mini-infobar; the browser
// menu's install item stays.
//
// Firefox never fires it, and Edge, Opera and DuckDuckGo are reported not
// to on Android (isMenuInstallBrowser), but their menus add ParkProof to the
// home screen all the same. So in those browsers, when no event has come
// INSTALL_OFFER_WAIT_MS after startup, Home shows a hint that points at the
// browser's menu (androidInstallHintAvailable). It names no menu item: each
// browser's is different, and they get renamed. An event that comes later
// replaces the hint with the offer.
//
// Never in Chrome, or a browser whose user agent reads as Chrome's. Chrome
// offers on a first visit, so a Chrome tab with no offer is an incognito
// tab (no event, and no install item in its menu: the hint would send the
// driver looking for an item that isn't there), a phone with ParkProof
// installed already, or an offer still on its way (the card shows when it
// comes).
//
// Never on Samsung Internet (isSamsungInternet). It fires the event, but on
// Android 14 and later Play Protect blocks the app it installs as built for
// an older version of Android, and a report says push reminders never arrive
// in an app installed that way (SamsungInternet/support#123 on GitHub, open
// since April 2026, no fix from Samsung yet). Reminders do work in its tab.
// So Samsung Internet gets neither the offer nor the hint. Its event is still
// caught, as every browser's is, so its own install prompt stays away too.
// Look again when that issue reports a fix.
//
// The offer used to float over every screen, fixed to the bottom, where it
// covered each screen's bottom buttons (Translate, Done) until it was closed.
// It now sits in Home's own flow and nowhere else.
import { isAndroidWebView, isMenuInstallBrowser, isSamsungInternet, isStandalone } from './platform'

/** Set once the offer was dismissed or ParkProof installed, so it isn't offered again. */
export const INSTALL_DISMISSED_KEY = 'parkproof.install-dismissed.v1'

/** Set once "Got it" was tapped on the Android menu hint, so it isn't shown again on this browser. */
export const ANDROID_INSTALL_HINT_DISMISSED_KEY = 'parkproof.android-install-hint-dismissed.v1'

/**
 * How long after startup the Android menu hint waits for the browser's own
 * offer. A browser that offers does so within a second or two of loading,
 * so its offer wins and the hint doesn't flash up first. The wait runs from
 * startup (listenForInstallOffer, called by main.tsx), not from Home, so
 * coming back to Home doesn't start it again.
 */
export const INSTALL_OFFER_WAIT_MS = 5000

/** The standard event shape (Chromium only; TypeScript doesn't ship the type). */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: ReadonlyArray<string>
  prompt(): Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
/**
 * The driver closed the offer during this visit. Kept in memory as well as
 * under INSTALL_DISMISSED_KEY, so the close still works when that write
 * fails. Module state: the next visit (a page load) starts it at false.
 */
let dismissedThisVisit = false
/**
 * The driver declined the browser's dialog during this visit. The browser can
 * offer again straight after. That event is still caught (so no infobar), but
 * Home doesn't offer it until the next visit, which starts this at false.
 */
let declinedThisVisit = false
/**
 * The browser offered during this visit (a `beforeinstallprompt`, whatever
 * became of it). The Android menu hint is only for a visit with no offer.
 */
let offeredThisVisit = false
/** ParkProof was installed during this visit (`appinstalled`), for when storing that fails. */
let installedThisVisit = false
/** INSTALL_OFFER_WAIT_MS has passed since startup. */
let waitOver = false
/** "Got it" on the Android menu hint during this visit, kept as dismissedThisVisit is. */
let hintDismissedThisVisit = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function isDismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

function rememberDismissed(): void {
  try {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1')
  } catch {
    // Private mode or a full quota: nothing is stored, so the offer can come
    // back on a later visit. A close still holds for this visit
    // (dismissedThisVisit), and the browser stops offering once ParkProof is
    // installed.
  }
}

function isHintDismissed(): boolean {
  try {
    return localStorage.getItem(ANDROID_INSTALL_HINT_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Catch `beforeinstallprompt` and `appinstalled` on `target` from now on,
 * and start the wait for the browser's offer (INSTALL_OFFER_WAIT_MS).
 * main.tsx calls it once, before the first render. Returns the remover.
 */
export function listenForInstallOffer(target: Window = window): () => void {
  const onBeforeInstallPrompt = (event: Event) => {
    // Every event is caught, a decline's follow-up too, so the browser's
    // infobar stays away. installOfferAvailable decides whether Home offers it.
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    offeredThisVisit = true
    emit()
  }
  const onAppInstalled = () => {
    deferred = null
    installedThisVisit = true
    rememberDismissed()
    emit()
  }
  target.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
  target.addEventListener('appinstalled', onAppInstalled)
  const wait = setTimeout(() => {
    waitOver = true
    emit()
  }, INSTALL_OFFER_WAIT_MS)
  return () => {
    target.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    target.removeEventListener('appinstalled', onAppInstalled)
    clearTimeout(wait)
  }
}

/** For useSyncExternalStore: call `listener` whenever the offer or the hint comes or goes. */
export function subscribeInstallOffer(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Is there an install to offer: the browser gave its prompt, the driver
 * hasn't closed the offer or installed ParkProof, and hasn't declined the
 * browser's dialog during this visit? Never on Samsung Internet (see the top
 * of this file), whatever it offers.
 */
export function installOfferAvailable(): boolean {
  if (isSamsungInternet()) return false
  return deferred !== null && !dismissedThisVisit && !declinedThisVisit && !isDismissed()
}

/**
 * Should Home point at the browser's menu instead: a tab of an Android
 * browser that makes no offer of its own but has the item in its menu
 * (isMenuInstallBrowser: never Chrome or Samsung Internet, see the top of
 * this file; not the installed app, not an app's own browser), the wait
 * for the browser's offer is over and no offer came this visit, and the
 * driver hasn't tapped Got it, closed the offer or installed ParkProof on
 * this browser. Never true while installOfferAvailable is: that needs an
 * offer.
 */
export function androidInstallHintAvailable(): boolean {
  if (!waitOver || offeredThisVisit || hintDismissedThisVisit || dismissedThisVisit || installedThisVisit) return false
  if (isHintDismissed() || isDismissed()) return false
  return isMenuInstallBrowser() && !isAndroidWebView() && !isStandalone()
}

/**
 * Show the browser's install dialog. Accepted: not offered again. Declined:
 * gone for the rest of this visit, even when the browser offers again at
 * once, and offered again on a later visit. A prompt can be used once, so
 * the offer goes either way. When the dialog can't be shown at all, the
 * offer goes too, and comes back only if the browser offers again.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferred
  if (!event) return 'unavailable'
  try {
    await event.prompt()
    const { outcome } = await event.userChoice
    if (outcome === 'accepted') rememberDismissed()
    else if (outcome === 'dismissed') declinedThisVisit = true
    return outcome
  } catch (err) {
    // prompt() throws when the event was already used, or the browser is in
    // a state it doesn't expect. The browser menu's install item still works.
    console.warn('[install-offer] prompt() failed:', err)
    return 'unavailable'
  } finally {
    deferred = null
    emit()
  }
}

/**
 * The driver closed the offer: never offer it again on this browser. When
 * the browser can't store that, it still stays closed for this visit.
 */
export function dismissInstallOffer(): void {
  dismissedThisVisit = true
  rememberDismissed()
  emit()
}

/**
 * Got it on the Android menu hint: never shown again on this browser. When
 * the browser can't store that, it still stays closed for this visit. The
 * browser's own offer can still come on a later visit: Got it says the
 * driver has read the hint, not that they don't want ParkProof installed.
 */
export function dismissAndroidInstallHint(): void {
  hintDismissedThisVisit = true
  try {
    localStorage.setItem(ANDROID_INSTALL_HINT_DISMISSED_KEY, '1')
  } catch {
    // Private mode or a full quota: closed for this visit only
    // (hintDismissedThisVisit).
  }
  emit()
}

/**
 * Test hook, as a page load would: forget the caught event, this visit's
 * close, decline, install and Got it, and that the wait is over (the next
 * listenForInstallOffer starts it again).
 */
export function resetInstallOfferForTests(): void {
  deferred = null
  dismissedThisVisit = false
  declinedThisVisit = false
  offeredThisVisit = false
  installedThisVisit = false
  waitOver = false
  hintDismissedThisVisit = false
  emit()
}
