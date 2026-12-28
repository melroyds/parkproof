import en from '../locales/en.json'

/** One language's strings: the shape of a src/locales/<code>.json file. */
export type LocaleMessages = Record<string, unknown>

/**
 * The languages inside the app's main chunk: English only, the fallback that
 * every other language falls back to, key by key. The other eight are a file
 * each, downloaded when they are needed (`loadLanguage` in i18n.ts, design audit
 * PERF-02): all nine inline made a first visit about 2.3 times heavier than
 * one language needs.
 *
 * The test setup (test-support/all-locales.ts) puts all nine here, so a test
 * switches language at once, as tests always have.
 */
export const BUNDLED_LOCALES: Readonly<Record<string, LocaleMessages>> = { en }
