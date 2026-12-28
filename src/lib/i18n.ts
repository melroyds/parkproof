import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import { BUNDLED_LOCALES, type LocaleMessages } from './bundled-locales'
import zhCNFile from '../locales/zh-CN.json?url'
import viFile from '../locales/vi.json?url'
import idFile from '../locales/id.json?url'
import koFile from '../locales/ko.json?url'
import itFile from '../locales/it.json?url'
import elFile from '../locales/el.json?url'
import hiFile from '../locales/hi.json?url'
import paFile from '../locales/pa.json?url'

/**
 * Supported languages — the source of truth that the LanguageSelector
 * iterates over and that i18next initialises resources for. Adding a new
 * language is: drop the locale JSON, append the entry here, and give it a
 * file in LANGUAGE_FILES below (TypeScript asks for one).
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
 * 'zh-Hans-CN' are 'zh-CN', the same way i18next picks one), else null.
 */
function supportedMatch(lng: string | null | undefined): LanguageCode | null {
  const exact = SUPPORTED_LANGUAGES.find((l) => l.code === lng)
  if (exact) return exact.code
  const base = (lng ?? '').toLowerCase().split(/[-_]/)[0]
  const sameBase = base ? SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase().split('-')[0] === base) : undefined
  return sameBase?.code ?? null
}

/** supportedMatch, else English. */
export function supportedLanguageFor(lng: string | null | undefined): LanguageCode {
  return supportedMatch(lng) ?? 'en'
}

/**
 * The app's code for a language the detector found (?lng=, the saved
 * choice, the browser's list, index.html's lang), or null to leave it as it
 * is. Safari on an iPhone lists region tags only (['ko-KR'], or ['ko-KR',
 * 'en-AU']), and the detector adds index.html's 'en' at the end, so
 * i18next, which takes the first exact match anywhere in the list before it
 * tries base languages, opened every such visit in English and saved it
 * (review R5-01). Mapped here, 'ko-KR' is 'ko' before i18next looks.
 *
 * Unlike supportedLanguageFor, it leaves Traditional Chinese (zh-TW, zh-HK,
 * zh-MO, zh-Hant and zh-Hant-*), Shahmukhi Punjabi (pa-Arab, pa-Arab-*,
 * pa-PK) and a bare 'zh' alone: the app has only Simplified characters and
 * Gurmukhi, which those readers didn't ask for, and Chrome lists a bare 'zh'
 * after 'zh-TW'. They open in English, as before, and can pick 简体中文 or
 * ਪੰਜਾਬੀ. An explicit script wins over the region ('zh-Hans-HK' is
 * Simplified). A language the app hasn't got is left as it is too, so it
 * can't pre-empt a later one it has (['pt-BR', 'el-GR'] opens in Greek).
 */
export function detectedMatch(lng: string): LanguageCode | null {
  const [base = '', ...rest] = lng.toLowerCase().split(/[-_]/)
  // Subtags after a singleton ('u', 'x' and the like) are extensions, not a script or region.
  const singleton = rest.findIndex((part) => part.length === 1)
  const subtags = singleton >= 0 ? rest.slice(0, singleton) : rest
  const script = subtags.find((part) => /^[a-z]{4}$/.test(part))
  const region = subtags.find((part) => /^(?:[a-z]{2}|\d{3})$/.test(part))
  if (base === 'zh') {
    if (subtags.length === 0 || script === 'hant') return null
    if (!script && (region === 'tw' || region === 'hk' || region === 'mo')) return null
  }
  if (base === 'pa' && (script === 'arab' || (!script && region === 'pk'))) return null
  return supportedMatch(lng)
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
 * English): a file each, downloaded when needed (design audit PERF-02), and
 * minified by the build (vite.config.ts). The service worker precaches all
 * eight, so once the app is saved on the phone, switching works with no
 * connection.
 *
 * Fetched, never import()ed: a browser keeps a failed import() for the rest
 * of the page's life without asking again (Chromium did, 28 Dec 2026), so
 * after a dropped connection a second try could never download. A fetch
 * tries again, and a failed one fires no vite:preloadError reload.
 */
const LANGUAGE_FILES: Record<Exclude<LanguageCode, 'en'>, string> = {
  'zh-CN': zhCNFile,
  vi: viFile,
  id: idFile,
  ko: koFile,
  it: itFile,
  el: elFile,
  hi: hiFile,
  pa: paFile,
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
      // Each code found becomes the app's own first ('ko-KR' is 'ko'), so
      // index.html's 'en' at the end of the list can't win over a
      // region-tagged browser language (detectedMatch).
      convertDetectedLanguage: (lng: string) => detectedMatch(lng) ?? lng,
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

/**
 * Downloads a language's file and adds its strings, unless they are here.
 * Rejects when the file can't be fetched or read; the next call tries again.
 */
export function loadLanguage(lng: string): Promise<void> {
  const code = supportedLanguageFor(lng)
  if (code === 'en' || isLanguageLoaded(code)) return Promise.resolve()
  let load = loading.get(code)
  if (!load) {
    load = fetch(LANGUAGE_FILES[code])
      .then((response) => {
        if (!response.ok) throw new Error('ERR_LANGUAGE_LOAD')
        return response.json() as Promise<unknown>
      })
      .then((messages) => {
        if (!messages || typeof messages !== 'object') throw new Error('ERR_LANGUAGE_LOAD')
        i18n.addResourceBundle(code, 'translation', messages as LocaleMessages, true, true, { silent: false, skipCopy: true })
      })
      .finally(() => loading.delete(code))
    loading.set(code, load)
  }
  return load
}

/**
 * The language the driver wants: the one found at startup, then each pick.
 * It runs ahead of the one on screen while its file downloads.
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
 * whichever is first, so a slow download can't keep the screen blank (main.tsx
 * renders after it). A later file still switches the app over when it
 * lands, unless the driver has picked a language by then. Never rejects: a
 * download that fails leaves the app in English, and the choice kept for the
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
 * file can't be fetched, and resolves without switching when a later pick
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
