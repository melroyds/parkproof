import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import { BUNDLED_LOCALES, type LocaleMessages } from './bundled-locales'

/**
 * Supported languages — the source of truth that the LanguageSelector
 * iterates over and that i18next initialises resources for. Adding a new
 * language is: drop the locale JSON, append the entry here, and give it a
 * chunk in LANGUAGE_CHUNKS below (TypeScript asks for one).
 *
 * Picks based on the 2021 ABS Census for the City of Melbourne LGA, top
 * non-English languages spoken at home:
 *   Mandarin (#1) · Cantonese (#2) · Indonesian (#3) · Vietnamese (#4) ·
 *   Hindi (#5) · Korean (#6) · Thai · Spanish · Arabic · Malay …
 * Italian + Greek + Punjabi are kept for Melbourne cultural identity
 * (Lygon St, the Greek community, the outer-Melbourne Punjabi community)
 * even though they're further down the LGA-specific stats.
 *
 * Note on the flag for Hindi + Punjabi: both use the India flag. Hindi is
 * written in Devanagari, Punjabi (in India) in Gurmukhi — they look very
 * different so the native-name column in the dropdown disambiguates them
 * cleanly even though the flag's the same.
 *
 * `dir` is the writing direction set on <html dir> with the language: all
 * nine are left to right. A right-to-left language (Arabic, say) would set
 * 'rtl' here.
 */
export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', native: 'English', country: 'AU', dir: 'ltr' },
  { code: 'zh-CN', label: 'Chinese (Simplified)', native: '简体中文', country: 'CN', dir: 'ltr' },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt', country: 'VN', dir: 'ltr' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', country: 'ID', dir: 'ltr' },
  { code: 'ko', label: 'Korean', native: '한국어', country: 'KR', dir: 'ltr' },
  { code: 'it', label: 'Italian', native: 'Italiano', country: 'IT', dir: 'ltr' },
  { code: 'el', label: 'Greek', native: 'Ελληνικά', country: 'GR', dir: 'ltr' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', country: 'IN', dir: 'ltr' },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', country: 'IN', dir: 'ltr' },
] as const

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code']

/**
 * The supported code for a language tag: an exact match, else the first
 * supported code with the same base language ('en-AU' is 'en', 'zh' and
 * 'zh-Hans-CN' are 'zh-CN', the same way i18next picks one), else English.
 */
export function supportedLanguageFor(lng: string | null | undefined): LanguageCode {
  const exact = SUPPORTED_LANGUAGES.find((l) => l.code === lng)
  if (exact) return exact.code
  const base = (lng ?? '').toLowerCase().split(/[-_]/)[0]
  const sameBase = base ? SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase().split('-')[0] === base) : undefined
  return sameBase?.code ?? 'en'
}

/**
 * Set <html lang> and <html dir> to the language on screen. Screen readers
 * pick their voice from lang: left at index.html's "en", Greek and Hindi
 * were read with an English voice (fix list, after the overnight build).
 * Codes are the app's own, so zh-CN stays zh-CN.
 */
export function applyDocumentLanguage(lng: string | null | undefined): void {
  if (typeof document === 'undefined') return
  const code = supportedLanguageFor(lng)
  const root = document.documentElement
  root.lang = code
  root.dir = SUPPORTED_LANGUAGES.find((l) => l.code === code)?.dir ?? 'ltr'
}

// Every language change, including the first one i18next makes while it
// starts up (from ?lng=, the saved choice or the browser's language).
i18n.on('languageChanged', (lng: string) => applyDocumentLanguage(i18n.resolvedLanguage ?? lng))

/** Where the driver's language is kept. The detector reads it back at startup. */
const SAVED_LANGUAGE_KEY = 'parkproof.language'

/**
 * The eight languages that aren't in the main chunk (BUNDLED_LOCALES has only
 * English), a chunk each, downloaded when needed (design audit PERF-02). The
 * service worker precaches all eight, so once the app is saved on the phone,
 * switching works with no connection.
 */
const LANGUAGE_CHUNKS: Record<Exclude<LanguageCode, 'en'>, () => Promise<{ default: LocaleMessages }>> = {
  'zh-CN': () => import('../locales/zh-CN.json'),
  vi: () => import('../locales/vi.json'),
  id: () => import('../locales/id.json'),
  ko: () => import('../locales/ko.json'),
  it: () => import('../locales/it.json'),
  el: () => import('../locales/el.json'),
  hi: () => import('../locales/hi.json'),
  pa: () => import('../locales/pa.json'),
}

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: Object.fromEntries(
      Object.entries(BUNDLED_LOCALES).map(([code, messages]) => [code, { translation: messages }]),
    ),
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES.map((l) => l.code),
    interpolation: {
      // React already escapes; double-escaping breaks legitimate symbols like →.
      escapeValue: false,
    },
    detection: {
      // querystring FIRST — `?lng=ko` is how the marketing landing's
      // auto-detect chip hands off the user's stated language to the
      // React app. Without this entry, i18next ignores the URL param and
      // falls through to localStorage (which holds the user's PREVIOUS
      // choice, typically English), and the Korean / Mandarin / etc.
      // visitor lands in English despite explicitly clicking the chip.
      // Default lookup param is 'lng' — matches what the landing emits.
      //
      // localStorage second so a user's subsequent in-app pick still wins
      // on reload; browser language third for first-time visitors with
      // no querystring; HTML lang last as the ultimate fallback.
      order: ['querystring', 'localStorage', 'navigator', 'htmlTag'],
      // The language found is saved back by saveLanguage() below, not by
      // the detector: the detector saves every language i18next switches
      // to, so it would write English over the driver's choice whenever the
      // app shows English while that language downloads, or can't.
      caches: [],
      lookupLocalStorage: SAVED_LANGUAGE_KEY,
    },
    returnNull: false,
  })

/** Whether a language's strings are here: bundled, or loaded since. */
export function isLanguageLoaded(lng: string): boolean {
  return i18n.hasResourceBundle(supportedLanguageFor(lng), 'translation')
}

/** Keeps the driver's language for the next start. */
function saveLanguage(code: LanguageCode): void {
  try {
    localStorage.setItem(SAVED_LANGUAGE_KEY, code)
  } catch {
    // Storage off (a private window) or full: the choice lasts this visit.
  }
}

/** Downloads under way, by language, so a second ask waits for the same one. */
const loading = new Map<LanguageCode, Promise<void>>()

// A chunk that fails to load makes Vite fire vite:preloadError, and main.tsx
// reloads the page on it, to pick up a new deploy's chunks. On a page no
// service worker controls yet (a first visit), a language chunk comes from
// the network and fails when the connection drops, and a reload then would
// put the browser's error page where the app was. So there, while a language
// downloads, this calls the reload off and the app stays in the language it
// shows. A page the worker controls has every language precached: a chunk
// that fails there means the page is older than the worker, and the reload
// is what fixes it. Registered before the first download starts.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (loading.size > 0 && !navigator.serviceWorker?.controller) event.preventDefault()
  })
}

/**
 * Downloads a language's chunk and adds its strings, unless they are here.
 * Rejects when the chunk can't be fetched; the next call tries again.
 */
export function loadLanguage(lng: string): Promise<void> {
  const code = supportedLanguageFor(lng)
  if (code === 'en' || isLanguageLoaded(code)) return Promise.resolve()
  let load = loading.get(code)
  if (!load) {
    load = LANGUAGE_CHUNKS[code]()
      .then((chunk) => {
        // With the reload called off, Vite hands back nothing for a chunk
        // that failed.
        if (!chunk?.default) throw new Error('ERR_LANGUAGE_LOAD')
        i18n.addResourceBundle(code, 'translation', chunk.default, true, true, { silent: false, skipCopy: true })
      })
      .finally(() => loading.delete(code))
    loading.set(code, load)
  }
  return load
}

/**
 * The language the driver wants: the one found at startup, then each pick.
 * It runs ahead of the one on screen while its chunk downloads.
 */
let wanted: LanguageCode = supportedLanguageFor(i18n.language)
saveLanguage(wanted)
// Until its strings arrive the app shows English, and says so to i18next, so
// that what reads the language (dates, PDFs, the /verify link, the language
// the sign reader writes in) matches the words on screen.
if (!isLanguageLoaded(wanted)) void i18n.changeLanguage('en')

/** Saves a language and puts it on screen. Its strings are here. */
function apply(code: LanguageCode): Promise<void> {
  saveLanguage(code)
  return i18n.changeLanguage(code).then(() => undefined)
}

/** The startup language's download, put on screen when it lands unless the driver picked another since. */
const startupCode = wanted
const startupLanguage: Promise<void> = loadLanguage(startupCode).then(
  async () => {
    if (wanted === startupCode && i18n.language !== startupCode) await i18n.changeLanguage(startupCode)
  },
  (err: unknown) => {
    console.warn(`[i18n] ${startupCode} didn't load, so the app shows English:`, err)
  },
)

/**
 * Resolves once the language found at startup is on screen, or after `ms`,
 * whichever is first, so a slow chunk can't keep the screen blank (main.tsx
 * renders after it). A later chunk still switches the app over when it
 * lands, unless the driver has picked a language by then. Never rejects: a
 * chunk that fails leaves the app in English, and the choice kept for the
 * next start.
 */
export function waitForStartupLanguage(ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  return Promise.race([startupLanguage, late]).finally(() => clearTimeout(timer))
}

/**
 * The driver's pick. A language that is here switches at once, as it always
 * has; one that isn't downloads first, and the app stays as it is meanwhile.
 * Saves the choice for the next start. Rejects, changing nothing, when the
 * chunk can't be fetched, and resolves without switching when a later pick
 * has taken its place.
 */
export function switchLanguage(lng: string): Promise<void> {
  const code = supportedLanguageFor(lng)
  wanted = code
  if (isLanguageLoaded(code)) return apply(code)
  return loadLanguage(code).then(
    () => (wanted === code ? apply(code) : undefined),
    (err: unknown) => {
      if (wanted === code) wanted = supportedLanguageFor(i18n.language)
      throw err
    },
  )
}

// English is bundled, so init has settled a language by here (English while
// the one found downloads). Set it again in case the startup change was missed.
if (i18n.isInitialized) applyDocumentLanguage(i18n.resolvedLanguage ?? i18n.language)

// Expose the i18n instance on globalThis so non-React modules (e.g.
// src/lib/api.ts, which builds error messages from the fetch layer outside
// any component tree) can pull localised strings without importing React or
// useTranslation. Kept narrow: only the .t() function and language code are
// stable across i18next versions, so callers should only rely on those.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(globalThis as any).__parkproof_i18n = i18n

export default i18n
