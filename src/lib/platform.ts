/**
 * Small platform checks for the reminder screens and the install offers.
 * Each one guards for a missing window or navigator (tests, prerender) and
 * answers false there.
 */

/** iPhone, iPad or iPod, in any browser (they all run WebKit). */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return (
    /iP(hone|ad|od)/.test(ua) ||
    // iPadOS 13+ reports as a Mac but is touch-capable.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

/** Android, in any browser. */
export function isAndroid(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android/i.test(navigator.userAgent || '')
}

/**
 * Samsung Internet (renamed Samsung Browser in 2026), the default browser on
 * Galaxy phones. Every user agent it sends carries the `SamsungBrowser/`
 * token: the reduced one ("Linux; Android 10; K ... SamsungBrowser/30.0
 * Chrome/143.0.0.0"), the one after the rename, and its desktop mode's,
 * which says no "Android". It also says `Chrome/`, so check this before
 * anything that looks for Chrome.
 */
export function isSamsungInternet(): boolean {
  if (typeof navigator === 'undefined') return false
  return /SamsungBrowser\//.test(navigator.userAgent || '')
}

/**
 * An Android browser that makes no install offer of its own (no
 * `beforeinstallprompt`) while its menu adds a site to the Home screen.
 * Firefox (`Firefox/`) never fires the event, Edge (`EdgA/`) and Opera
 * (`OPR/`) are reported not to on Android, and DuckDuckGo (`DuckDuckGo/`)
 * runs on Android's WebView, which has no install offer. Not Chrome, nor a
 * browser whose user agent reads as Chrome's: Chrome offers the install on
 * a first visit, so a Chrome tab with no offer is one where installing
 * can't work (an incognito tab, whose menu has no install item) or isn't
 * needed (ParkProof is installed already).
 */
export function isMenuInstallBrowser(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /Android/i.test(ua) && /(?:Firefox|EdgA|OPR|DuckDuckGo)\//.test(ua)
}

/**
 * An app's own browser on Android (Facebook, Instagram, LinkedIn and the
 * like): a WebView, which says "wv" in its user agent. It can't install a
 * site, and its menu has no install item.
 */
export function isAndroidWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return /;\s*wv\)/.test(navigator.userAgent || '')
}

/** Running as an installed app (Home Screen on iOS, installed PWA elsewhere). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return (
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
    )
  } catch {
    return false
  }
}

/**
 * An iPhone or iPad browser tab. Apple only allows web notifications (in-tab
 * or push) for a site added to the Home Screen and opened from there.
 */
export function isIosBrowserTab(): boolean {
  return isIos() && !isStandalone()
}
