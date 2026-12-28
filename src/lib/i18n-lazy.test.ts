// @vitest-environment happy-dom
//
// Only English is in the app's main chunk. The other eight languages are a
// file each, downloaded when needed (design audit PERF-02: nine inline made a
// first visit about 2.3 times heavier than one language needs).
// - At startup the language found (?lng=, the saved choice, the browser's)
//   downloads before the first render, and the app shows English until it
//   lands, with the choice kept. A slow download can't keep the screen
//   blank: main.tsx renders after waitForStartupLanguage, which gives up
//   waiting at a deadline, and the file still switches the app over when it
//   lands.
// - A pick downloads first and switches after, saving the choice. A
//   download that fails changes nothing, and the next try downloads again.
// - Files are fetched, never import()ed: Chromium keeps a failed import()
//   for the rest of the page's life and never asks the network again, so a
//   language that failed with the connection gone could not load later on
//   that page (checked in Chromium, 28 Dec 2026).
//
// Here bundled-locales holds English alone, as in the app, instead of the
// nine the test setup gives every other test file (test-support/all-locales.ts),
// and the network is a stand-in (test-support/language-files.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mainSource from '../main.tsx?raw'
import { stubLanguageFiles, type LanguageFiles } from './test-support/language-files'

vi.mock('./bundled-locales', async () => ({ BUNDLED_LOCALES: { en: (await import('../locales/en.json')).default } }))

type I18nModule = typeof import('./i18n')
const SAVED = 'parkproof.language'
const saved = () => localStorage.getItem(SAVED)
let files: LanguageFiles

/**
 * A fresh start of the app's i18n: a saved language, an address, English on
 * the page, and the browser's language list when given (navigator.languages,
 * with navigator.language its first entry).
 */
async function start({
  savedLanguage,
  url = '/app/',
  browser,
}: { savedLanguage?: string; url?: string; browser?: string[] } = {}): Promise<I18nModule> {
  localStorage.clear()
  if (savedLanguage) localStorage.setItem(SAVED, savedLanguage)
  window.history.replaceState(null, '', url)
  document.documentElement.lang = 'en'
  if (browser) {
    vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(browser)
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(browser[0])
  }
  vi.resetModules()
  return (await import('./i18n')) as I18nModule
}

/** Every language file fetched so far, all eight together. */
const fetchesOfAll = () => ['zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa'].reduce((sum, code) => sum + files.of(code).fetches, 0)

beforeEach(() => {
  files = stubLanguageFiles()
})
afterEach(async () => {
  files.releaseAll()
  await new Promise((resolve) => setTimeout(resolve, 0))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('at startup', () => {
  it('a saved language that is not here yet: English until its file lands, then that language, with the choice kept', async () => {
    files.hold('hi')
    const { default: i18n } = await start({ savedLanguage: 'hi' })
    expect(i18n.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(i18n.t('language.title')).toBe('Language')
    expect(saved(), 'the choice is kept while it downloads').toBe('hi')

    files.release('hi')
    await vi.waitFor(() => expect(i18n.language).toBe('hi'))
    expect(document.documentElement.lang).toBe('hi')
    expect(i18n.t('language.title')).toBe('भाषा')
    expect(saved()).toBe('hi')
  })

  it('?lng= from the landing page: downloaded the same way, and saved for the next start', async () => {
    files.hold('ko')
    const { default: i18n } = await start({ url: '/app/?lng=ko' })
    expect(i18n.language).toBe('en')
    expect(saved()).toBe('ko')
    files.release('ko')
    await vi.waitFor(() => expect(i18n.language).toBe('ko'))
    expect(document.documentElement.lang).toBe('ko')
  })

  it('English downloads nothing and needs no wait', async () => {
    const mod = await start()
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect([files.of('hi').fetches, files.of('ko').fetches, files.of('it').fetches]).toEqual([0, 0, 0])
  })

  it('the first render waits for a quick file, so the app opens in the language', async () => {
    const mod = await start({ savedLanguage: 'it' })
    // A minute: only the file landing can end the wait inside the test's time.
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('it')
    expect(document.documentElement.lang).toBe('it')
  })

  it("a slow download can't keep the screen blank: the wait ends at its deadline in English, and the file switches the app when it lands", async () => {
    files.hold('hi')
    const mod = await start({ savedLanguage: 'hi' })
    const started = Date.now()
    await mod.waitForStartupLanguage(40)
    expect(Date.now() - started).toBeGreaterThanOrEqual(30)
    expect(mod.default.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')

    files.release('hi')
    await vi.waitFor(() => expect(mod.default.language).toBe('hi'))
  })

  it('a download that fails leaves the app in English, without rejecting, and keeps the choice for the next start', async () => {
    files.failNext('hi')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mod = await start({ savedLanguage: 'hi' })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(saved()).toBe('hi')
    expect(warn).toHaveBeenCalled()
  })

  it('a pick while the startup language downloads wins: the late file does not take over', async () => {
    files.hold('hi')
    const mod = await start({ savedLanguage: 'hi' })
    await mod.switchLanguage('it')
    expect(mod.default.language).toBe('it')

    files.release('hi')
    await vi.waitFor(() => expect(mod.isLanguageLoaded('hi')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
  })
})

// Safari on an iPhone lists region tags only (['ko-KR'], or ['ko-KR', 'en-AU']),
// and the detector adds index.html's 'en' at the end. i18next takes the first
// exact match anywhere in the list before it tries base languages, so every
// such first visit opened in English and saved it for good (review R5-01).
describe("a first visit, by the browser's language list", () => {
  it("Safari's ['ko-KR', 'en-AU'], with no bare code: Korean downloads and shows, and is saved", async () => {
    files.hold('ko')
    const mod = await start({ browser: ['ko-KR', 'en-AU'] })
    expect(saved(), 'saved while it downloads').toBe('ko')
    expect(mod.default.language).toBe('en')
    files.release('ko')
    await vi.waitFor(() => expect(mod.default.language).toBe('ko'))
    expect(document.documentElement.lang).toBe('ko')
    expect(mod.default.t('language.title')).toBe('언어')
    expect(files.of('ko').fetches).toBe(1)
  })

  it("a language the app hasn't got can't pre-empt a later one it has: ['pt-BR', 'el-GR'] opens in Greek", async () => {
    const mod = await start({ browser: ['pt-BR', 'el-GR'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('el')
    expect(mod.default.t('language.title')).toBe('Γλώσσα')
    expect(saved()).toBe('el')
  })

  it("none of the app's languages: ['pt-BR'] opens in English, saves 'en' and downloads nothing", async () => {
    const mod = await start({ browser: ['pt-BR'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect(fetchesOfAll()).toBe(0)
  })

  it("Traditional Chinese stays English, Chrome's bare 'zh' with it: ['zh-TW', 'zh', 'en-US', 'en']", async () => {
    const mod = await start({ browser: ['zh-TW', 'zh', 'en-US', 'en'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect(fetchesOfAll()).toBe(0)
  })

  it("Shahmukhi Punjabi stays English: ['pa-Arab-PK']", async () => {
    const mod = await start({ browser: ['pa-Arab-PK'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect(fetchesOfAll()).toBe(0)
  })

  it("Simplified Chinese as an iPhone writes it: ['zh-Hans-AU', 'en-AU'] opens in Simplified Chinese", async () => {
    const mod = await start({ browser: ['zh-Hans-AU', 'en-AU'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(mod.default.t('language.title')).toBe('语言')
    expect(saved()).toBe('zh-CN')
  })

  it("a saved language still wins over the browser's", async () => {
    const mod = await start({ savedLanguage: 'it', browser: ['ko-KR', 'en-AU'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
    expect(files.of('ko').fetches).toBe(0)
  })

  it("the landing chip's ?lng= still comes first, over a saved language and the browser's", async () => {
    const mod = await start({ url: '/app/?lng=ko', savedLanguage: 'en', browser: ['el-GR'] })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('ko')
    expect(saved()).toBe('ko')
    expect(files.of('el').fetches).toBe(0)
  })

  it('detectedMatch maps each tag to the app code, and leaves Traditional Chinese, Shahmukhi and a bare zh alone', async () => {
    const { detectedMatch } = await start()
    const cases: Array<[string, string | null]> = [
      ['ko-KR', 'ko'],
      ['ko', 'ko'],
      ['el-GR', 'el'],
      ['hi-IN', 'hi'],
      ['vi-VN', 'vi'],
      ['id-ID', 'id'],
      ['it-IT', 'it'],
      ['en-AU', 'en'],
      ['en_US', 'en'],
      ['pa', 'pa'],
      ['pa-IN', 'pa'],
      ['pa-Guru-IN', 'pa'],
      ['pa-Guru-PK', 'pa'],
      ['zh-CN', 'zh-CN'],
      ['zh-cn', 'zh-CN'],
      ['zh-SG', 'zh-CN'],
      ['zh-Hans', 'zh-CN'],
      ['zh-Hans-CN', 'zh-CN'],
      ['zh-Hans-AU', 'zh-CN'],
      ['zh-Hans-HK', 'zh-CN'],
      ['zh', null],
      ['zh-TW', null],
      ['zh-tw', null],
      ['zh-HK', null],
      ['zh-MO', null],
      ['zh-Hant', null],
      ['zh-Hant-TW', null],
      ['zh-Hant-HK', null],
      ['zh-Hant-AU', null],
      ['zh-TW-u-ca-roc', null],
      ['pa-Arab', null],
      ['pa-Arab-PK', null],
      ['pa-Arab-IN', null],
      ['pa-PK', null],
      ['pt-BR', null],
      ['xx', null],
      ['', null],
    ]
    expect(cases.map(([tag]) => [tag, detectedMatch(tag)])).toEqual(cases)
  })
})

describe('a pick', () => {
  it('downloads first, keeping the app as it is meanwhile, then switches and saves the choice', async () => {
    const mod = await start()
    files.hold('ko')
    const pick = mod.switchLanguage('ko')
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')

    files.release('ko')
    await pick
    expect(mod.default.language).toBe('ko')
    expect(document.documentElement.lang).toBe('ko')
    expect(saved()).toBe('ko')
  })

  it('a language already here switches at once, in the same tap, as before', async () => {
    const mod = await start({ savedLanguage: 'it' })
    await mod.waitForStartupLanguage(60_000)
    await mod.switchLanguage('en')
    void mod.switchLanguage('it')
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
    expect(files.of('it').fetches).toBe(1)
  })

  it('a download that fails changes nothing and rejects; the next try downloads again', async () => {
    const mod = await start()
    files.failNext('ko')
    await expect(mod.switchLanguage('ko')).rejects.toThrow()
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect(mod.isLanguageLoaded('ko')).toBe(false)

    await mod.switchLanguage('ko')
    expect(mod.default.language).toBe('ko')
    expect(saved()).toBe('ko')
    expect(files.of('ko').fetches, 'the second try asked the network again').toBe(2)
  })

  it('a file the server refuses (a 404) counts as failed', async () => {
    const mod = await start()
    files.of('ko').status = 404
    await expect(mod.switchLanguage('ko')).rejects.toThrow('ERR_LANGUAGE_LOAD')
    expect(mod.default.language).toBe('en')
    expect(mod.isLanguageLoaded('ko')).toBe(false)
  })

  it('the later of two picks wins, however the downloads finish', async () => {
    const mod = await start()
    files.hold('ko')
    const first = mod.switchLanguage('ko')
    await mod.switchLanguage('it')
    expect(mod.default.language).toBe('it')

    files.release('ko')
    await first
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
  })

  it('two asks for one language share one download', async () => {
    const mod = await start()
    files.hold('it')
    const a = mod.loadLanguage('it')
    const b = mod.loadLanguage('it')
    expect(b).toBe(a)
    files.release('it')
    await a
    expect(files.of('it').fetches).toBe(1)
    expect(mod.isLanguageLoaded('it')).toBe(true)
  })
})

describe('what ships', () => {
  // Every source file in src but the tests and their helpers, as text.
  const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../**/test-support/**'], {
    eager: true,
    query: '?raw',
    import: 'default',
  })
  const OTHERS = ['zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa']

  it("no app file imports a language's strings but English's: each would land in the main chunk", () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100)
    const offenders: string[] = []
    for (const [file, text] of Object.entries(SOURCES)) {
      // A static import of the JSON itself; "?url" imports only its address.
      for (const m of text.matchAll(/^\s*import\s[^'"\n]*from\s+['"][^'"]*\/locales\/([\w-]+)\.json['"]/gm)) {
        if (m[1] !== 'en') offenders.push(`${file}: ${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("i18n.ts takes each other language's file address and fetches it: never import(), which a browser won't try again", () => {
    const i18nSource = SOURCES['./i18n.ts']
    expect(i18nSource).toBeTypeOf('string')
    for (const code of OTHERS) expect(i18nSource).toMatch(new RegExp(`from '\\.\\./locales/${code}\\.json\\?url'`))
    expect(i18nSource).not.toMatch(/import\(\s*['"`][^'"`]*locales\//)
    expect(i18nSource).toMatch(/fetch\(LANGUAGE_FILES\[code\]\)/)
  })

  it('main.tsx renders once the startup language is in, or its wait is over', () => {
    expect(mainSource).toMatch(/\bwaitForStartupLanguage\(STARTUP_LANGUAGE_WAIT_MS\)\.then\(renderApp\)/)
    const wait = Number(mainSource.match(/const STARTUP_LANGUAGE_WAIT_MS = (\d+)/)?.[1])
    // Short: past it the app opens in English rather than stay blank.
    expect(wait).toBeGreaterThan(0)
    expect(wait).toBeLessThanOrEqual(3000)
    const render = mainSource.indexOf('createRoot(')
    expect(render).toBeGreaterThan(mainSource.indexOf('function renderApp()'))
  })
})
