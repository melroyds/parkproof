// @vitest-environment happy-dom
//
// The user agent checks the install offers rest on (platform.ts): Samsung
// Internet gets neither the Android install card nor the menu hint
// (src/lib/install-offer.ts says why), so isSamsungInternet must catch every
// user agent it sends and nothing else. An app's own browser (a WebView)
// can't install a site, so isAndroidWebView must catch it and no real
// browser. The menu hint is only for Android browsers that make no offer of
// their own (isMenuInstallBrowser): never Chrome, where no offer means an
// incognito tab whose menu has no install item.
import { afterEach, describe, expect, it } from 'vitest'
import { isAndroid, isAndroidWebView, isMenuInstallBrowser, isSamsungInternet } from './platform'

const CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36'
const UA = {
  /** Samsung Internet 30, with the reduced user agent ("Android 10; K"). */
  samsung30:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  /** Samsung Browser, the 2026 rename: the token stays. */
  samsungRenamed:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36',
  /** Samsung Internet asking for the desktop site: no "Android". */
  samsungDesktopMode:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/30.0 Chrome/143.0.0.0 Safari/537.36',
  chrome: CHROME,
  edge: `${CHROME} EdgA/148.0.0.0`,
  opera: `${CHROME} OPR/90.0.0.0`,
  firefox: 'Mozilla/5.0 (Android 16; Mobile; rv:155.0) Gecko/155.0 Firefox/155.0',
  duckDuckGo:
    'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/148.0.0.0 Mobile DuckDuckGo/5 Safari/537.36',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101 Firefox/155.0',
  desktopEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 Edg/148.0.0.0',
  desktopOpera:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 OPR/120.0.0.0',
  /** Facebook's own browser: an Android WebView. */
  webView:
    'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/148.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.40.109;]',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  desktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
}

const realUserAgent = navigator.userAgent

function useUserAgent(ua: string): void {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
}

afterEach(() => {
  useUserAgent(realUserAgent)
})

describe('isSamsungInternet', () => {
  it.each([
    ['Samsung Internet 30, reduced user agent', UA.samsung30],
    ['Samsung Browser, after the 2026 rename', UA.samsungRenamed],
    ["Samsung Internet's desktop mode", UA.samsungDesktopMode],
  ])('is true for %s', (_, ua) => {
    useUserAgent(ua)
    expect(isSamsungInternet()).toBe(true)
  })

  it.each([
    ['Chrome on Android', UA.chrome],
    ['Edge on Android', UA.edge],
    ['Opera on Android', UA.opera],
    ['Firefox on Android', UA.firefox],
    ["an app's own browser", UA.webView],
    ['an iPhone', UA.iphone],
    ['a desktop browser', UA.desktop],
    ['an empty user agent', ''],
  ])('is false for %s', (_, ua) => {
    useUserAgent(ua)
    expect(isSamsungInternet()).toBe(false)
  })
})

describe('isAndroidWebView', () => {
  it("is true for an app's own browser", () => {
    useUserAgent(UA.webView)
    expect(isAndroidWebView()).toBe(true)
    expect(isAndroid()).toBe(true)
  })

  it.each([
    ['Chrome', UA.chrome],
    ['Samsung Internet', UA.samsung30],
    ['Edge', UA.edge],
    ['Opera', UA.opera],
    ['Firefox', UA.firefox],
  ])('is false for %s, an Android browser that can install', (_, ua) => {
    useUserAgent(ua)
    expect(isAndroidWebView()).toBe(false)
    expect(isAndroid()).toBe(true)
  })
})

describe('isMenuInstallBrowser', () => {
  it.each([
    ['Firefox on Android', UA.firefox],
    ['Edge on Android', UA.edge],
    ['Opera on Android', UA.opera],
    ['DuckDuckGo on Android', UA.duckDuckGo],
  ])('is true for %s: no offer of its own, the item in its menu', (_, ua) => {
    useUserAgent(ua)
    expect(isMenuInstallBrowser()).toBe(true)
  })

  it.each([
    ['Chrome on Android (it offers on a first visit; no offer means incognito, with no item)', UA.chrome],
    ['Samsung Internet', UA.samsung30],
    ['Samsung Browser, after the rename', UA.samsungRenamed],
    ["Samsung Internet's desktop mode", UA.samsungDesktopMode],
    ["an app's own browser", UA.webView],
    ['an iPhone', UA.iphone],
    ['Chrome on a desktop', UA.desktop],
    ['Firefox on a desktop', UA.desktopFirefox],
    ['Edge on a desktop', UA.desktopEdge],
    ['Opera on a desktop', UA.desktopOpera],
    ['an empty user agent', ''],
  ])('is false for %s', (_, ua) => {
    useUserAgent(ua)
    expect(isMenuInstallBrowser()).toBe(false)
  })
})
