// @vitest-environment happy-dom
//
// Only English is in the app's main chunk. The other eight languages are a
// chunk each, downloaded when needed (design audit PERF-02: nine inline made
// a first visit about 2.3 times heavier than one language needs).
// - At startup the language found (?lng=, the saved choice, the browser's)
//   downloads before the first render, and the app shows English until it
//   lands, with the choice kept. A slow chunk can't keep the screen blank:
//   main.tsx renders after waitForStartupLanguage, which gives up waiting at
//   a deadline, and the chunk still switches the app over when it lands.
// - A pick downloads first and switches after, saving the choice. A
//   download that fails changes nothing, and the next try downloads again.
// - Vite reloads the page when a chunk fails (main.tsx), to pick up a new
//   deploy. For a language that would put the browser's error page where the
//   app was, so the reload is called off while a language downloads.
//
// Here bundled-locales holds English alone, as in the app, instead of the
// nine the test setup gives every other test file (test-support/all-locales.ts).
// Each language chunk is a mock that can be held back or made to fail.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mainSource from '../main.tsx?raw'

const chunks = vi.hoisted(() => {
  interface Chunk {
    gate: Promise<void> | null
    release: (() => void) | null
    failures: number
    empty: boolean
    loads: number
  }
  const state = new Map<string, Chunk>()
  const of = (code: string): Chunk => {
    let chunk = state.get(code)
    if (!chunk) {
      chunk = { gate: null, release: null, failures: 0, empty: false, loads: 0 }
      state.set(code, chunk)
    }
    return chunk
  }
  const release = (code: string) => {
    const chunk = of(code)
    chunk.release?.()
    chunk.gate = null
    chunk.release = null
  }
  return {
    of,
    release,
    /** Holds the chunk back until release(). */
    hold(code: string) {
      const chunk = of(code)
      chunk.gate = new Promise<void>((resolve) => {
        chunk.release = resolve
      })
    },
    /** The next download fails, as with no connection. */
    failNext(code: string) {
      of(code).failures = 1
    },
    releaseAll() {
      for (const code of state.keys()) release(code)
    },
    reset() {
      state.clear()
    },
    async serve(code: string, original: () => Promise<unknown>) {
      const chunk = of(code)
      chunk.loads++
      if (chunk.gate) await chunk.gate
      if (chunk.failures > 0) {
        chunk.failures--
        throw new TypeError('Failed to fetch dynamically imported module')
      }
      // No strings: what reaches the loader from Vite's helper for a failed
      // chunk once its reload is called off (the helper resolves undefined).
      if (chunk.empty) return { default: undefined }
      return original()
    },
  }
})

vi.mock('./bundled-locales', async () => ({ BUNDLED_LOCALES: { en: (await import('../locales/en.json')).default } }))

type I18nModule = typeof import('./i18n')
const SAVED = 'parkproof.language'
const saved = () => localStorage.getItem(SAVED)

/** A fresh start of the app's i18n: a saved language, an address, and English on the page. */
async function start({ savedLanguage, url = '/app/' }: { savedLanguage?: string; url?: string } = {}): Promise<I18nModule> {
  localStorage.clear()
  if (savedLanguage) localStorage.setItem(SAVED, savedLanguage)
  window.history.replaceState(null, '', url)
  document.documentElement.lang = 'en'
  vi.resetModules()
  // Registered again for each start: a mock keeps the module it first made
  // for the whole file, even across resetModules, and a chunk held back or
  // failed here must be asked for afresh.
  vi.doMock('../locales/hi.json', (importOriginal) => chunks.serve('hi', importOriginal))
  vi.doMock('../locales/ko.json', (importOriginal) => chunks.serve('ko', importOriginal))
  vi.doMock('../locales/it.json', (importOriginal) => chunks.serve('it', importOriginal))
  return (await import('./i18n')) as I18nModule
}

/** A vite:preloadError as Vite fires it for a chunk that failed: whether something called the reload off. */
function preloadErrorCalledOff(): boolean {
  const event = new Event('vite:preloadError', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

beforeEach(() => {
  chunks.reset()
})
afterEach(async () => {
  // Before the setup file waits for every import to settle.
  chunks.releaseAll()
  await vi.dynamicImportSettled()
  vi.restoreAllMocks()
})

describe('at startup', () => {
  it('a saved language that is not here yet: English until its chunk lands, then that language, with the choice kept', async () => {
    chunks.hold('hi')
    const { default: i18n } = await start({ savedLanguage: 'hi' })
    expect(i18n.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(i18n.t('language.title')).toBe('Language')
    expect(saved(), 'the choice is kept while it downloads').toBe('hi')

    chunks.release('hi')
    await vi.waitFor(() => expect(i18n.language).toBe('hi'))
    expect(document.documentElement.lang).toBe('hi')
    expect(i18n.t('language.title')).toBe('भाषा')
    expect(saved()).toBe('hi')
  })

  it('?lng= from the landing page: downloaded the same way, and saved for the next start', async () => {
    chunks.hold('ko')
    const { default: i18n } = await start({ url: '/app/?lng=ko' })
    expect(i18n.language).toBe('en')
    expect(saved()).toBe('ko')
    chunks.release('ko')
    await vi.waitFor(() => expect(i18n.language).toBe('ko'))
    expect(document.documentElement.lang).toBe('ko')
  })

  it('English downloads nothing and needs no wait', async () => {
    const mod = await start()
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect([chunks.of('hi').loads, chunks.of('ko').loads, chunks.of('it').loads]).toEqual([0, 0, 0])
  })

  it('the first render waits for a quick chunk, so the app opens in the language', async () => {
    const mod = await start({ savedLanguage: 'it' })
    // A minute: only the chunk landing can end the wait inside the test's time.
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('it')
    expect(document.documentElement.lang).toBe('it')
  })

  it("a slow chunk can't keep the screen blank: the wait ends at its deadline in English, and the chunk switches the app when it lands", async () => {
    chunks.hold('hi')
    const mod = await start({ savedLanguage: 'hi' })
    const started = Date.now()
    await mod.waitForStartupLanguage(40)
    expect(Date.now() - started).toBeGreaterThanOrEqual(30)
    expect(mod.default.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')

    chunks.release('hi')
    await vi.waitFor(() => expect(mod.default.language).toBe('hi'))
  })

  it('a chunk that fails leaves the app in English, without rejecting, and keeps the choice for the next start', async () => {
    chunks.failNext('hi')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mod = await start({ savedLanguage: 'hi' })
    await mod.waitForStartupLanguage(60_000)
    expect(mod.default.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(saved()).toBe('hi')
    expect(warn).toHaveBeenCalled()
  })

  it('a pick while the startup language downloads wins: the late chunk does not take over', async () => {
    chunks.hold('hi')
    const mod = await start({ savedLanguage: 'hi' })
    await mod.switchLanguage('it')
    expect(mod.default.language).toBe('it')

    chunks.release('hi')
    await vi.waitFor(() => expect(mod.isLanguageLoaded('hi')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
  })
})

describe('a pick', () => {
  it('downloads first, keeping the app as it is meanwhile, then switches and saves the choice', async () => {
    const mod = await start()
    chunks.hold('ko')
    const pick = mod.switchLanguage('ko')
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')

    chunks.release('ko')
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
  })

  it('a download that fails changes nothing and rejects; the next try downloads again', async () => {
    const mod = await start()
    chunks.failNext('ko')
    await expect(mod.switchLanguage('ko')).rejects.toThrow()
    expect(mod.default.language).toBe('en')
    expect(saved()).toBe('en')
    expect(mod.isLanguageLoaded('ko')).toBe(false)

    await mod.switchLanguage('ko')
    expect(mod.default.language).toBe('ko')
    expect(saved()).toBe('ko')
    expect(chunks.of('ko').loads).toBe(2)
  })

  it('a chunk that comes back without its strings, as Vite answers once its reload is called off, counts as failed', async () => {
    const mod = await start()
    chunks.of('ko').empty = true
    await expect(mod.switchLanguage('ko')).rejects.toThrow('ERR_LANGUAGE_LOAD')
    expect(mod.default.language).toBe('en')
    expect(mod.isLanguageLoaded('ko')).toBe(false)
  })

  it('the later of two picks wins, however the downloads finish', async () => {
    const mod = await start()
    chunks.hold('ko')
    const first = mod.switchLanguage('ko')
    await mod.switchLanguage('it')
    expect(mod.default.language).toBe('it')

    chunks.release('ko')
    await first
    expect(mod.default.language).toBe('it')
    expect(saved()).toBe('it')
  })

  it('two asks for one language share one download', async () => {
    const mod = await start()
    chunks.hold('it')
    const a = mod.loadLanguage('it')
    const b = mod.loadLanguage('it')
    expect(b).toBe(a)
    chunks.release('it')
    await a
    expect(chunks.of('it').loads).toBe(1)
    expect(mod.isLanguageLoaded('it')).toBe(true)
  })
})

describe("Vite's reload after a failed chunk", () => {
  it('is called off while a language downloads on a page no service worker controls (a first visit), and only then', async () => {
    const mod = await start()
    expect(navigator.serviceWorker?.controller ?? null).toBeNull()
    expect(preloadErrorCalledOff(), 'no download: the reload goes ahead').toBe(false)
    chunks.hold('ko')
    const load = mod.loadLanguage('ko')
    expect(preloadErrorCalledOff(), 'a language downloading: called off').toBe(true)
    chunks.release('ko')
    await load
    expect(preloadErrorCalledOff(), 'done: the reload goes ahead again').toBe(false)
  })

  it('goes ahead on a page the service worker controls: it has every language, so a failed one means the page is older than the worker', async () => {
    const mod = await start()
    const had = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    Object.defineProperty(navigator, 'serviceWorker', { value: { controller: {} }, configurable: true })
    try {
      chunks.hold('ko')
      const load = mod.loadLanguage('ko')
      expect(preloadErrorCalledOff()).toBe(false)
      chunks.release('ko')
      await load
    } finally {
      if (had) Object.defineProperty(navigator, 'serviceWorker', had)
      else Reflect.deleteProperty(navigator, 'serviceWorker')
    }
  })

  it('main.tsx reloads only when nothing called the reload off', () => {
    const listener = mainSource.slice(mainSource.indexOf("addEventListener('vite:preloadError'"))
    expect(listener).toMatch(/^addEventListener\('vite:preloadError', \(event\) => \{\s+if \(event\.defaultPrevented\) return\s/)
    expect(listener.indexOf('event.defaultPrevented')).toBeLessThan(listener.indexOf('window.location.reload()'))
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

  it('no app file imports a language but English statically: each would land in the main chunk', () => {
    const files = Object.keys(SOURCES)
    expect(files.length).toBeGreaterThan(100)
    const offenders: string[] = []
    for (const [file, text] of Object.entries(SOURCES)) {
      for (const m of text.matchAll(/^\s*import\s[^'"\n]*from\s+['"][^'"]*\/locales\/([\w-]+)\.json['"]/gm)) {
        if (m[1] !== 'en') offenders.push(`${file}: ${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('i18n.ts downloads each of the other eight languages as a chunk of its own', () => {
    const i18nSource = SOURCES['./i18n.ts']
    expect(i18nSource).toBeTypeOf('string')
    for (const code of OTHERS) expect(i18nSource).toContain(`() => import('../locales/${code}.json')`)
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
