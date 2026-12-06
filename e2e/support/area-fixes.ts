// Helpers for the Fixes tab, the iPhone tab and the phone's back button:
// e2e/specs/fixes.android.spec.ts, iphone.iphone.spec.ts and
// back-nav.android.spec.ts. Nothing else imports this file.
//
// What is here:
//   - the browser's install offer, simulated: a dispatched
//     `beforeinstallprompt` with prompt() and userChoice, so the Install
//     card's own UI can be tested without a real install (L3 to L6a);
//   - a simulated "New version available" (a waiting service worker), so
//     the update card's UI can be tested without a new deploy (L1, IP1);
//   - the iPhone, two ways: the Home Screen app (standalone, full screen,
//     with the iPhone 15 Pro's safe areas) and a Safari tab (no
//     Notification API, as in Safari on iOS);
//   - layout checks: nothing fixed over a screen, nothing covering a button,
//     a card that moves with the page, back buttons and the home bar;
//   - the phone's back button, and the browser's own history list;
//   - flows the specs share: a no-sign record, Record M (condition photos
//     from the camera, a damage note, a proof photo from the library);
//   - readers for the downloads: the PDF's text and a calendar (.ics) file.
import { expect, type BrowserContext, type CDPSession, type Locator, type Page } from '@playwright/test'
import type { ParkProofApp } from './app'
import { containing, escapeRegExp, exactly, startsWith, t } from './labels'
import { photos } from './photos'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// ─── The browser's install offer ───────────────────────────────────────────

/** The page-side controls the init script below installs, as window.__e2eInstall. */
interface InstallControls {
  /** Dispatch a `beforeinstallprompt`, as Chrome does. True when ParkProof caught it (preventDefault). */
  offer(): boolean
  /** How often ParkProof opened the browser's install box (prompt()). */
  readonly prompts: number
  /** Close the open install box: Install ('accepted') or Cancel ('dismissed'). */
  choose(outcome: 'accepted' | 'dismissed'): void
  /** Dispatch `appinstalled`, as Chrome does once the app is installed. */
  installed(): void
}

declare global {
  interface Window {
    __e2eInstall?: InstallControls
  }
}

/**
 * Take over the browser's install offer in this context, from the next page
 * load on. A real `beforeinstallprompt` from Chromium never reaches
 * ParkProof (it is swallowed, so the card shows only when a test offers),
 * and window.__e2eInstall dispatches simulated ones whose prompt() and
 * userChoice the test controls. Nothing is ever installed.
 */
export async function takeOverInstallOffer(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    let prompts = 0
    let settle: ((outcome: 'accepted' | 'dismissed') => void) | null = null
    // Capture phase on window: at the target, capture listeners run before
    // ParkProof's own listener (main.tsx), so a real offer never reaches it.
    window.addEventListener(
      'beforeinstallprompt',
      (event) => {
        if (!event.isTrusted) return
        event.preventDefault()
        event.stopImmediatePropagation()
      },
      true,
    )
    const controls: InstallControls = {
      offer() {
        let resolveChoice: (choice: { outcome: 'accepted' | 'dismissed'; platform: string }) => void = () => {}
        const userChoice = new Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>((resolve) => {
          resolveChoice = resolve
        })
        const event = new Event('beforeinstallprompt', { cancelable: true })
        Object.defineProperties(event, {
          platforms: { value: ['web'] },
          userChoice: { value: userChoice },
          prompt: {
            value: () => {
              prompts += 1
              settle = (outcome) => resolveChoice({ outcome, platform: 'web' })
              return Promise.resolve()
            },
          },
        })
        window.dispatchEvent(event)
        return event.defaultPrevented
      },
      get prompts() {
        return prompts
      },
      choose(outcome) {
        if (!settle) throw new Error('The install box is not open: ParkProof never called prompt()')
        settle(outcome)
        settle = null
      },
      installed() {
        window.dispatchEvent(new Event('appinstalled'))
      },
    }
    Object.defineProperty(window, '__e2eInstall', { value: controls, configurable: true })
  })
}

/** Chrome offers to install ParkProof now. Returns true when ParkProof caught the offer. */
export function offerInstall(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    if (!window.__e2eInstall) throw new Error('takeOverInstallOffer() was not called before the page loaded')
    return window.__e2eInstall.offer()
  })
}

/** How many times ParkProof opened the browser's install box on this page. */
export function installPrompts(page: Page): Promise<number> {
  return page.evaluate(() => window.__e2eInstall?.prompts ?? 0)
}

/** Close the browser's install box: Install, or Cancel. */
export async function answerInstallBox(page: Page, outcome: 'accepted' | 'dismissed'): Promise<void> {
  await page.evaluate((o) => window.__e2eInstall?.choose(o), outcome)
}

/** Chrome reports the install finished (`appinstalled`), as after an install from its menu. */
export async function reportInstalled(page: Page): Promise<void> {
  await page.evaluate(() => window.__e2eInstall?.installed())
}

/** What ParkProof stores once the install card was closed or ParkProof installed (src/lib/install-offer.ts). */
export const INSTALL_DISMISSED_KEY = 'parkproof.install-dismissed.v1'
/** What ParkProof stores once Got it was tapped on the iPhone card (IosInstallHint.tsx). */
export const IOS_HINT_DISMISSED_KEY = 'parkproof.iosInstallHint.dismissed'

/** A localStorage value on the page's origin. */
export function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((k) => localStorage.getItem(k), key)
}

/** Home's "Install ParkProof" card (Android Chrome, Edge), by its words and its two buttons. */
export function installCard(page: Page): { card: Locator; title: Locator; install: Locator; close: Locator } {
  const title = page.getByText(exactly('installPrompt.available'))
  const install = page.getByRole('button', {
    name: new RegExp(`^\\s*(?:${escapeRegExp(t('installPrompt.install'))}|${escapeRegExp(t('installPrompt.installing'))})\\s*$`),
  })
  // The innermost box that holds the title and the Install button.
  const card = page.locator('div').filter({ has: title }).filter({ has: install }).last()
  return { card, title, install, close: card.getByRole('button', { name: exactly('common.close') }) }
}

/** The iPhone's "Install ParkProof on your iPhone" card (Safari only). */
export function iosInstallCard(page: Page): { card: Locator; title: Locator; body: Locator; gotIt: Locator } {
  const title = page.getByText(exactly('installPrompt.iosTitle'))
  const gotIt = page.getByRole('button', { name: exactly('installPrompt.iosDismiss') })
  const card = page.locator('div').filter({ has: title }).filter({ has: gotIt }).last()
  return { card, title, body: card.getByText(exactly('installPrompt.iosBody')), gotIt }
}

/** Home's "New version available" card. */
export function updateCard(page: Page): { card: Locator; title: Locator; refresh: Locator; close: Locator } {
  const title = page.getByText(exactly('swUpdate.available'))
  const refresh = page.getByRole('button', { name: exactly('swUpdate.refresh') })
  const card = page.locator('div').filter({ has: title }).filter({ has: refresh }).last()
  return { card, title, refresh, close: card.getByRole('button', { name: exactly('common.close') }) }
}

/**
 * Wait a moment, then expect `locator` to be absent. For "it doesn't come
 * back" checks: an absence checked straight after the event that would
 * bring it back proves nothing, because React renders a moment later.
 */
export async function expectStaysAway(page: Page, locator: Locator, message?: string): Promise<void> {
  await page.waitForTimeout(500)
  await expect(locator, message).toHaveCount(0)
}

// ─── A new version, simulated ──────────────────────────────────────────────

const FAKE_UPDATE_KEY = 'e2e.fake-sw-update'

/**
 * From the next page load on, the page can be told that a new version of
 * ParkProof has installed and is waiting (armFakeUpdate). Only the page's
 * view of its service worker registration changes: `ready` resolves with
 * the real registration, whose `waiting` reads as an installed worker. The
 * real service worker, the cache and the server are untouched. It fires
 * once: the load after that (Refresh) sees the real registration again.
 */
export async function allowFakeUpdate(context: BrowserContext): Promise<void> {
  await context.addInitScript((key: string) => {
    let armed: boolean
    try {
      armed = sessionStorage.getItem(key) === 'armed'
      if (armed) sessionStorage.setItem(key, 'used')
    } catch {
      return
    }
    if (!armed || typeof ServiceWorkerContainer === 'undefined') return
    const ready = Object.getOwnPropertyDescriptor(ServiceWorkerContainer.prototype, 'ready')
    if (!ready?.get) return
    const realReady = ready.get
    const waiting = { state: 'installed' }
    Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', {
      configurable: true,
      get(this: ServiceWorkerContainer) {
        return (realReady.call(this) as Promise<ServiceWorkerRegistration>).then(
          (registration) =>
            new Proxy(registration, {
              get(target, prop) {
                if (prop === 'waiting') return target.waiting ?? waiting
                const value = Reflect.get(target, prop, target)
                return typeof value === 'function' ? value.bind(target) : value
              },
            }),
        )
      },
    })
  }, FAKE_UPDATE_KEY)
}

/** The next load of this page sees a new version waiting (needs allowFakeUpdate on the context). */
export async function armFakeUpdate(page: Page): Promise<void> {
  await page.evaluate((key) => sessionStorage.setItem(key, 'armed'), FAKE_UPDATE_KEY)
}

/** Wait until ParkProof's service worker controls the page (it installs on the first visit). */
export async function waitForServiceWorker(page: Page, timeout = 60_000): Promise<void> {
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout })
}

/**
 * Run `tap` and wait for the page to load again (Refresh reloads it). The
 * old document is marked first, so the wait ends only in a new document.
 */
export async function expectReload(page: Page, tap: () => Promise<void>): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __e2eOldDocument?: boolean }).__e2eOldDocument = true
  })
  await tap()
  await page.waitForFunction(() => !(window as unknown as { __e2eOldDocument?: boolean }).__e2eOldDocument, null, {
    timeout: 30_000,
  })
}

// ─── The iPhone ────────────────────────────────────────────────────────────

/** The iPhone 15 Pro's screen in portrait: what the Home Screen app fills. */
export const HOME_SCREEN_VIEWPORT = { width: 393, height: 852 } as const

/** Its safe areas in portrait: the status bar with the Dynamic Island, and the home indicator. */
export const SAFE_AREA = { top: 59, bottom: 34 } as const

/**
 * Make this context ParkProof's Home Screen app on an iPhone: standalone
 * (navigator.standalone, which ParkProof reads), and the iPhone 15 Pro's
 * safe areas, so env(safe-area-inset-*) holds the real values and the
 * app shell's padding can be measured. Pair it with
 * test.use({ viewport: HOME_SCREEN_VIEWPORT }): the app fills the screen.
 * Call it before the first page load.
 */
export async function asHomeScreenApp(context: BrowserContext, page: Page): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true })
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: SAFE_AREA.top, bottom: SAFE_AREA.bottom, left: 0, right: 0 },
  })
}

/**
 * Make this context a Safari tab on an iPhone: not standalone, and no
 * Notification or PushManager (Safari on iOS only has them in a Home
 * Screen app). Call it before the first page load.
 */
export async function asSafariTab(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => false })
    const w = window as unknown as Record<string, unknown>
    delete w.Notification
    delete w.PushManager
  })
}

/** The safe-area padding ParkProof's shell (#root) applies, as the browser computed it. */
export function shellPadding(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    const style = getComputedStyle(document.getElementById('root') ?? document.body)
    return { top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom) }
  })
}

// ─── Layout ────────────────────────────────────────────────────────────────

/** Every `position` other than static or relative on the element and its ancestors. */
export async function positionedAncestors(locator: Locator): Promise<string[]> {
  return locator.evaluate((el) => {
    const out: string[] = []
    for (let node: Element | null = el; node && node !== document.documentElement; node = node.parentElement) {
      const position = getComputedStyle(node).position
      if (position !== 'static' && position !== 'relative') out.push(`${node.tagName.toLowerCase()}: ${position}`)
    }
    return out
  })
}

/**
 * Put the element in the middle of the screen, scroll the page by about
 * 120 pixels (up when it can, else down) and say how far the page and the
 * element each moved on screen. Something in the page's flow moves exactly
 * as far as the page; something fixed to the screen doesn't move at all.
 */
export async function movesWithPage(page: Page, locator: Locator): Promise<{ scrolled: number; moved: number }> {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.waitForTimeout(150)
  const before = await locator.evaluate((el) => ({ top: el.getBoundingClientRect().top, y: window.scrollY }))
  const by = before.y >= 120 ? -120 : 120
  await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'instant' }), by)
  await page.waitForTimeout(150)
  const after = await locator.evaluate((el) => ({ top: el.getBoundingClientRect().top, y: window.scrollY }))
  return { scrolled: Math.round(after.y - before.y), moved: Math.round(before.top - after.top) }
}

/** Scroll to the very bottom of the page. */
export async function scrollToBottom(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
  await page.waitForTimeout(150)
}

/** Scroll back to the top of the page. */
export async function scrollToTop(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.waitForTimeout(150)
}

/** Every visible element fixed or sticky to the screen (a bar or pill floating over the page). */
export async function fixedLayers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    for (const el of document.body.querySelectorAll('*')) {
      const style = getComputedStyle(el)
      if (style.position !== 'fixed' && style.position !== 'sticky') continue
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
      const box = el.getBoundingClientRect()
      if (box.width < 1 || box.height < 1) continue
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
      out.push(`${el.tagName.toLowerCase()} (${style.position}) "${text}"`)
    }
    return out
  })
}

/**
 * Buttons and links on screen whose middle is covered by something else, so
 * a tap there would land on the thing on top. Each entry names the button
 * and what covers it. Only those whose middle is on screen are checked, and
 * visually hidden ones (1 px, for screen readers) are skipped.
 */
export async function coveredControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    const name = (el: Element) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)
    for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
      const box = el.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue
      const hit = document.elementFromPoint(x, y)
      if (hit && hit !== el && !el.contains(hit)) out.push(`"${name(el)}" is under ${hit.tagName.toLowerCase()} "${name(hit)}"`)
    }
    return out
  })
}

/**
 * Buttons and links on screen that reach into the bottom `inset` pixels of
 * the screen, where the iPhone's home indicator sits. Visually hidden ones
 * are skipped.
 */
export async function controlsInBottomInset(page: Page, inset: number): Promise<string[]> {
  return page.evaluate((bottom) => {
    const out: string[] = []
    const limit = window.innerHeight - bottom
    for (const el of document.querySelectorAll('button, a[href], [role="button"], input, select, textarea, summary')) {
      const box = el.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      if (box.bottom <= limit + 0.5 || box.top >= window.innerHeight) continue
      const text = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)
      out.push(`"${text}" reaches ${Math.round(box.bottom)} px, past ${Math.round(limit)} px`)
    }
    return out
  }, inset)
}

/** A locator's box, or a failure that names it. */
export async function boxOf(locator: Locator, what: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`${what} has no box on screen`)
  return box
}

/** Expect `lower` to sit wholly below `upper` on the page. */
export async function expectBelow(upper: Locator, upperName: string, lower: Locator, lowerName: string): Promise<void> {
  const a = await boxOf(upper, upperName)
  const b = await boxOf(lower, lowerName)
  expect(b.y, `${lowerName} sits below ${upperName}`).toBeGreaterThanOrEqual(a.y + a.height - 1)
}

/** WCAG contrast ratio between two CSS colours ("rgb(…)" or "rgba(…)"; alpha is ignored). */
export function contrastRatio(a: string, b: string): number {
  const lum = (css: string) => {
    const m = css.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
    if (!m) throw new Error(`Not an rgb colour: ${css}`)
    const [r, g, bl] = [m[1], m[2], m[3]].map((v) => {
      const c = Number(v) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** What a back button looks like on screen: its text colour and the first solid background behind it. */
export async function colours(locator: Locator): Promise<{ color: string; background: string }> {
  return locator.evaluate((el) => {
    let background = 'rgb(255, 255, 255)'
    for (let node: Element | null = el; node; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor
      const alpha = bg.startsWith('rgba') ? Number(bg.split(',')[3]?.replace(')', '') ?? '1') : 1
      if (bg !== 'transparent' && alpha > 0.5) {
        background = bg
        break
      }
    }
    return { color: getComputedStyle(el).color, background }
  })
}

/**
 * One tap, the way a finger does it: a touch at the middle of the element,
 * with no waiting for the element to be ready and no retry. Whatever is on
 * top at that point gets the tap.
 */
export async function tapOnce(page: Page, locator: Locator, what: string): Promise<void> {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await boxOf(locator, what)
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
}

// ─── The phone's back button ───────────────────────────────────────────────

const cdpSessions = new WeakMap<Page, Promise<CDPSession>>()

function cdpFor(page: Page): Promise<CDPSession> {
  let session = cdpSessions.get(page)
  if (!session) {
    session = page.context().newCDPSession(page)
    cdpSessions.set(page, session)
  }
  return session
}

/** The browser's own history list for this tab (Chromium's, through CDP): where it is, and every entry's address. */
export async function sessionHistory(page: Page): Promise<{ index: number; urls: string[] }> {
  const cdp = await cdpFor(page)
  const { currentIndex, entries } = (await cdp.send('Page.getNavigationHistory')) as {
    currentIndex: number
    entries: Array<{ url: string }>
  }
  return { index: currentIndex, urls: entries.map((e) => e.url) }
}

/**
 * Wait until the tab stops moving through its history: an app that keeps
 * its own history entries steps back by itself after its on-screen Back
 * (history.go), a moment after the tap.
 */
export async function settleHistory(page: Page): Promise<void> {
  let last = JSON.stringify(await sessionHistory(page))
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(250)
    const now = JSON.stringify(await sessionHistory(page))
    if (now === last) return
    last = now
  }
}

/**
 * The phone's back (Android's back gesture or key, Chrome's back arrow):
 * one step back in the tab's history. ParkProof gets the same `popstate` a
 * phone's back press gives it.
 */
export async function phoneBack(page: Page): Promise<void> {
  await settleHistory(page)
  await page.goBack({ waitUntil: 'commit' })
}

/** A page that isn't ParkProof, to come from: a back past ParkProof's first screen lands here. */
export const ANOTHER_PAGE_TITLE = 'Another page'
export const ANOTHER_PAGE = `data:text/html,<title>${ANOTHER_PAGE_TITLE}</title><p>Not ParkProof</p>`

/** Open ParkProof the way a link from another page does, so the phone's back has somewhere to go. */
export async function openFromAnotherPage(app: ParkProofApp): Promise<'welcome' | 'home'> {
  await app.page.goto(ANOTHER_PAGE)
  return app.open()
}

/** True when the tab shows ParkProof's app (not the page before it). */
export function inParkProof(page: Page): boolean {
  return /\/app\/(?:[?#].*)?$/.test(page.url())
}

// ─── Photos ────────────────────────────────────────────────────────────────

/** A photo as the camera hands it over: a file made just now (ParkProof records a file older than 2 minutes as a library photo). */
export function freshCameraPhoto(file: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name: `camera-${path.basename(file)}`, mimeType: 'image/jpeg', buffer: readFileSync(file) }
}

/** What the file input that a tap opened asks the phone for. */
export interface ChooserAsk {
  /** The input's capture attribute: "environment" opens the rear camera straight away, with no library. */
  capture: string | null
  accept: string | null
  multiple: boolean
}

/**
 * Tap `button`, answer the file chooser it opens with `file`, and say what
 * the input asked for. A path is handed over as it is on disk (an old
 * file, as a photo library gives it); a buffer from freshCameraPhoto as a
 * photo taken just now.
 */
export async function pickWith(
  page: Page,
  button: Locator,
  file: string | { name: string; mimeType: string; buffer: Buffer },
): Promise<ChooserAsk> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  const input = chooser.element()
  const ask: ChooserAsk = {
    capture: await input.getAttribute('capture'),
    accept: await input.getAttribute('accept'),
    multiple: chooser.isMultiple(),
  }
  await chooser.setFiles(file)
  return ask
}

/** Tap `button`, answer its file chooser with a photo taken just now, and say what the input asked for. */
export function takeWithCamera(page: Page, button: Locator, file: string): Promise<ChooserAsk> {
  return pickWith(page, button, freshCameraPhoto(file))
}

/**
 * Keep every text that any status line (role="status") shows from now on,
 * in order, so a state that lasts a moment ("Saving photo…") can be checked
 * after the fact. Read it with statusTexts().
 */
export async function recordStatusTexts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __e2eStatus?: string[]; __e2eStatusObserver?: MutationObserver }
    w.__e2eStatus = []
    w.__e2eStatusObserver?.disconnect()
    const seen = w.__e2eStatus
    const note = () => {
      for (const el of document.querySelectorAll('[role="status"]')) {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (text && seen[seen.length - 1] !== text) seen.push(text)
      }
    }
    w.__e2eStatusObserver = new MutationObserver(note)
    w.__e2eStatusObserver.observe(document.body, { subtree: true, childList: true, characterData: true })
  })
}

export function statusTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __e2eStatus?: string[] }).__e2eStatus ?? [])
}

// ─── Records ───────────────────────────────────────────────────────────────

/**
 * From Home: the scanner, "No sign here? Just log my park →", "Skip: just
 * save GPS + time", and the logger once the location is captured. Ends on
 * the logger ("Log a park with no sign"); nothing is saved yet.
 */
export async function startNoSignRecord(app: ParkProofApp): Promise<void> {
  await app.openScanner()
  await app.tap('scanner.noSignHere')
  await app.tap('scanner.noSignSkip')
  await expect(app.heading('logger.noSignHeader')).toBeVisible()
  await expect(app.text('logger.captured')).toBeVisible({ timeout: 30_000 })
}

/** Save record on the logger, and wait for the reminder screen. Saving signs the record on the live server. */
export async function saveLoggedRecord(app: ParkProofApp): Promise<void> {
  await app.tap('logger.saveSession')
  await expect(app.heading('reminders.header')).toBeVisible({ timeout: 30_000 })
}

/** A no-sign record with no photos, saved, and back on Home. */
export async function quickNoSignRecord(app: ParkProofApp): Promise<void> {
  await startNoSignRecord(app)
  await saveLoggedRecord(app)
  await app.doneWithReminders()
}

/**
 * On a record: wait until SIGNED PARTS OF THIS RECORD says `count` parts
 * signed, the way a patient driver does. The shared app.waitForSignedParts
 * does it now (it nudges ParkProof's signing sweep when the live API's
 * 30-a-minute limit held a part back, and notes it on the report); this
 * name stays for the specs that use it. The plan says the same to a
 * person: "Reopen the record after 60 seconds before you mark it."
 */
export async function waitForSignedPartsPatiently(app: ParkProofApp, count: number): Promise<void> {
  await app.waitForSignedParts(count)
}

/** History's row for a no-sign record ("No posted restrictions captured"). */
export function noSignHistoryRow(page: Page): Locator {
  return page.getByRole('button').filter({ hasText: containing('history.noSignBadge') })
}

/** A Home row (History, Street sweeping and weekly reminders, Settings) by its title. */
export function homeRow(page: Page, key: string): Locator {
  return page.getByRole('button', { name: startsWith(key) })
}

// ─── Record M: condition photos and a proof photo ──────────────────────────

/** The damage note the plan types (IP2). */
export const DAMAGE_NOTE = 'Small scratch on rear bumper'

/** A tile of the condition grid before its photo is taken ("Take a photo: Front"). */
export function angleButton(scope: Page | Locator, angleKey: string): Locator {
  return scope.getByRole('button', { name: exactly('photoGrid.take', { angle: t(angleKey) }) })
}

/** The status line of a tile that has a photo ("Saving photo…", "Saved on your phone"). */
export function tileStatus(scope: Page | Locator, angleKey: string): Locator {
  // A `has` locator is searched inside each list item, so it must start from the page, not from `scope`.
  const page = 'mainFrame' in scope ? scope : scope.page()
  return scope
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: exactly('photoGrid.retake', { angle: t(angleKey) }) }) })
    .getByRole('status')
}

/**
 * On the logger: open "Record the car's condition (optional)" and return
 * its body, the part the toggle controls.
 */
export async function openConditionSection(app: ParkProofApp): Promise<Locator> {
  const toggle = app.button('logger.condition.toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const id = await toggle.getAttribute('aria-controls')
  if (!id) throw new Error('The condition toggle names no section')
  return app.page.locator(`[id="${id}"]`)
}

/**
 * Record M (IP2): a no-sign record with Front and Rear condition photos
 * from the camera and the damage note, saved, and opened from Home's card.
 * With `proof`, also IP8's proof photo from the library (a payment
 * confirmation), added on the record. Ends on the record with every part
 * signed: two, or three with the proof.
 */
export async function makeRecordM(app: ParkProofApp, options: { proof?: boolean } = {}): Promise<void> {
  const page = app.page
  await startNoSignRecord(app)
  const section = await openConditionSection(app)
  await takeWithCamera(page, angleButton(section, 'photoGrid.front'), photos.conditionFront)
  await expect(tileStatus(section, 'photoGrid.front')).toHaveText(exactly('photoGrid.saved'))
  await takeWithCamera(page, angleButton(section, 'photoGrid.rear'), photos.conditionRear)
  await expect(tileStatus(section, 'photoGrid.rear')).toHaveText(exactly('photoGrid.saved'))
  await page.getByLabel(t('logger.condition.noteLabel'), { exact: true }).fill(DAMAGE_NOTE)
  await saveLoggedRecord(app)
  await app.doneWithReminders()
  await app.openActiveRecord()
  await waitForSignedPartsPatiently(app, 2)
  if (!options.proof) return
  const sheet = await openProofSheet(app)
  await pickWith(page, sheet.getByRole('button', { name: exactly('proof.fromLibrary') }), photos.car)
  await expect(sheet.getByRole('status')).toHaveText(exactly('photoGrid.saved'))
  await expect(sheet.getByRole('radio', { name: exactly('complianceType.paymentConfirmation') })).toBeChecked()
  await sheet.getByRole('button', { name: exactly('evidence.addToRecord') }).click()
  await expect(sheet).toHaveCount(0)
  await waitForSignedPartsPatiently(app, 3)
}

/** On a record: "Add a photo of your ticket or permit", and the sheet it opens. */
export async function openProofSheet(app: ParkProofApp): Promise<Locator> {
  await app.button('evidence.addMeterTicketOrPermit').click()
  const sheet = app.page.getByRole('dialog', { name: exactly('evidence.addMeterTicketOrPermit') })
  await expect(sheet).toBeVisible()
  return sheet
}

// ─── The privacy policy's new sentence (L2, IP1) ───────────────────────────

/** The items of the list under "Your rights", in order, as plain text. */
export async function rightsItems(page: Page): Promise<string[]> {
  const header = page.getByRole('heading', { name: exactly('privacy.rightsHeader') })
  await expect(header).toBeVisible()
  return header.evaluate((h) => {
    const section = h.closest('section') ?? h.parentElement
    return [...(section?.querySelectorAll('li') ?? [])].map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
  })
}

/** The start of the sentence only the 15 Nov version has. */
export const DELETION_SENTENCE_START = 'When you delete your account, we keep its random ID and the deletion time for a few days'

/**
 * On the privacy policy: the sentence that only the 15 Nov version has
 * comes straight after the "Delete." line under "Your rights".
 */
export async function expectDeletionSentenceAfterDelete(page: Page): Promise<void> {
  const items = await rightsItems(page)
  const del = items.indexOf(squash(t('privacy.rightsDelete')))
  expect(del, `the "Delete." line under Your rights, in ${JSON.stringify(items)}`).toBeGreaterThanOrEqual(0)
  expect(items[del + 1], 'the line after "Delete."').toBe(squash(t('privacy.rightsDeleteOtherDevices')))
  expect(items[del + 1].startsWith(DELETION_SENTENCE_START)).toBe(true)
  await expect(page.getByText(DELETION_SENTENCE_START)).toBeVisible()
}

// ─── The PDF's text ────────────────────────────────────────────────────────

/** A PDF literal string's bytes, with its escapes undone. `at` is just past the opening bracket. */
function readLiteral(src: string, at: number): { bytes: number[]; end: number } {
  const bytes: number[] = []
  let depth = 1
  let i = at
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') {
      const n = src[i + 1]
      const simple: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 }
      if (n in simple) {
        bytes.push(simple[n])
        i += 2
      } else if (/[0-7]/.test(n)) {
        let digits = ''
        while (digits.length < 3 && /[0-7]/.test(src[i + 1 + digits.length] ?? '')) digits += src[i + 1 + digits.length]
        bytes.push(parseInt(digits, 8) & 0xff)
        i += 1 + digits.length
      } else if (n === '\r' || n === '\n') {
        i += n === '\r' && src[i + 2] === '\n' ? 3 : 2
      } else {
        i += 1
      }
      continue
    }
    if (c === '(') depth += 1
    if (c === ')') {
      depth -= 1
      if (depth === 0) return { bytes, end: i + 1 }
    }
    bytes.push(src.charCodeAt(i) & 0xff)
    i += 1
  }
  return { bytes, end: i }
}

const WINANSI = new TextDecoder('windows-1252')

/**
 * The text a PDF shows, in drawing order, from its uncompressed content
 * streams (jsPDF writes them that way, with WinAnsi text for the built-in
 * fonts English uses). Each drawn string is joined to the next with a
 * space and runs of white space become one, so a line the PDF wrapped
 * reads as one sentence again. Images and other filtered streams are
 * skipped.
 */
export function pdfText(pdf: Buffer): string {
  const src = pdf.toString('latin1')
  const parts: string[] = []
  const streamRe = /stream\r?\n/g
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(src))) {
    const dictStart = src.lastIndexOf('<<', match.index)
    const dict = src.slice(dictStart, match.index)
    const start = match.index + match[0].length
    const end = src.indexOf('endstream', start)
    if (end < 0) break
    streamRe.lastIndex = end + 'endstream'.length
    if (/\/Filter|\/Subtype\s*\/Image/.test(dict)) continue
    const body = src.slice(start, end)
    // An operator: the two letters with white space (or the stream's edge) on both sides.
    const operatorAt = (i: number, op: string) =>
      body.startsWith(op, i) && (i === 0 || /\s/.test(body[i - 1])) && (i + op.length >= body.length || /\s/.test(body[i + op.length]))
    let inText = false
    for (let i = 0; i < body.length; i++) {
      const c = body[i]
      if (!inText) {
        if (operatorAt(i, 'BT')) inText = true
        continue
      }
      if (c === '(') {
        const { bytes, end: after } = readLiteral(body, i + 1)
        parts.push(WINANSI.decode(Uint8Array.from(bytes)))
        i = after - 1
      } else if (c === '<' && body[i + 1] !== '<') {
        const close = body.indexOf('>', i)
        if (close < 0) break
        const hex = body.slice(i + 1, close).replace(/\s+/g, '')
        if (/^[0-9a-f]*$/i.test(hex)) parts.push(WINANSI.decode(Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex')))
        i = close
      } else if (operatorAt(i, 'ET')) {
        inText = false
      }
    }
  }
  return squash(parts.join(' '))
}

/** White space runs as one space, trimmed: for comparing text that wraps differently. */
export function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// ─── Calendar files ────────────────────────────────────────────────────────

export interface IcsProperty {
  name: string
  params: Record<string, string>
  /** The raw value, still escaped. */
  value: string
}

export interface IcsComponent {
  name: string
  props: IcsProperty[]
  children: IcsComponent[]
}

/** Read a calendar file (RFC 5545): unfold its lines and build the component tree. Returns the outermost VCALENDAR. */
export function parseIcs(text: string): IcsComponent {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l !== '')
  const root: IcsComponent = { name: '', props: [], children: [] }
  const stack: IcsComponent[] = [root]
  for (const line of lines) {
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    if (colon < 0) throw new Error(`Not a calendar line: ${line}`)
    const [name, ...rawParams] = line.slice(0, colon).split(';')
    const value = line.slice(colon + 1)
    const top = stack[stack.length - 1]
    if (name === 'BEGIN') {
      const child: IcsComponent = { name: value, props: [], children: [] }
      top.children.push(child)
      stack.push(child)
    } else if (name === 'END') {
      if (top.name !== value) throw new Error(`END:${value} closes ${top.name || 'nothing'}`)
      stack.pop()
    } else {
      const params: Record<string, string> = {}
      for (const p of rawParams) {
        const eq = p.indexOf('=')
        params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1)
      }
      top.props.push({ name: name.toUpperCase(), params, value })
    }
  }
  if (stack.length !== 1) throw new Error(`${stack[stack.length - 1].name} is never closed`)
  const calendar = root.children[0]
  if (!calendar || calendar.name !== 'VCALENDAR') throw new Error('No VCALENDAR in the file')
  return calendar
}

/** Every value of a property on a component. */
export function icsValues(component: IcsComponent, name: string): string[] {
  return component.props.filter((p) => p.name === name).map((p) => p.value)
}

/** A TEXT value with its escapes undone (\n, \, \; \\). */
export function icsText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

// ─── Melbourne's clock ─────────────────────────────────────────────────────

const WEEKDAY_CODES: Record<string, string> = { Mon: 'MO', Tue: 'TU', Wed: 'WE', Thu: 'TH', Fri: 'FR', Sat: 'SA', Sun: 'SU' }

/** The date, weekday (MO...SU) and time in Melbourne, where every test device stands. */
export function melbourneNow(at: Date = new Date()): { date: string; weekday: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Australia/Melbourne',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY_CODES[parts.weekday],
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  }
}

/** Minutes after midnight as "HH:MM", wrapping past midnight. */
export function hhmm(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** The day after a "YYYY-MM-DD" date. */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** The weekday codes in the editor's order. */
export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const

/**
 * In the weekly reminder editor: tick exactly `days` (MO...SU). Each day
 * is a chip around a hidden checkbox named by the full day ("Monday"), so
 * the chip is tapped, as a finger does.
 */
export async function chooseDays(page: Page, days: readonly string[]): Promise<void> {
  for (const day of WEEKDAYS) {
    const box = page.getByRole('checkbox', { name: exactly(`recurring.days.${day}`) })
    const want = days.includes(day)
    if ((await box.isChecked()) !== want) await page.locator('label').filter({ has: box }).click()
    if (want) await expect(box).toBeChecked()
    else await expect(box).not.toBeChecked()
  }
}
