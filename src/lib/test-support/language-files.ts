// A stand-in for the network the language files come from: src/lib/i18n.ts
// fetches each language but English from a file of its own. It serves the
// real files from src/locales, and any of them can be held back, made to
// fail once as with no connection, or answered with an HTTP error. Every
// fetch is counted. For tests that bundle English alone (the test setup
// gives every other file all nine languages, all-locales.ts).
import { vi } from 'vitest'

// The files as they are on disk, by path.
const FILES = import.meta.glob<string>('../../locales/*.json', { eager: true, query: '?raw', import: 'default' })

interface LanguageFile {
  gate: Promise<void> | null
  release: (() => void) | null
  failures: number
  status: number
  fetches: number
}

export interface LanguageFiles {
  /** The state of one language's file: how often it was fetched, and how it will answer. */
  of(code: string): LanguageFile
  /** Holds the file back until release(). */
  hold(code: string): void
  release(code: string): void
  releaseAll(): void
  /** The next fetch fails, as with no connection. */
  failNext(code: string): void
}

/** Puts the stand-in in place of fetch. vi.unstubAllGlobals() takes it away. */
export function stubLanguageFiles(): LanguageFiles {
  const state = new Map<string, LanguageFile>()
  const of = (code: string): LanguageFile => {
    let file = state.get(code)
    if (!file) {
      file = { gate: null, release: null, failures: 0, status: 200, fetches: 0 }
      state.set(code, file)
    }
    return file
  }
  const release = (code: string) => {
    const file = of(code)
    file.release?.()
    file.gate = null
    file.release = null
  }
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input)
    const code = url.match(/\/locales\/([\w-]+)\.json(?:$|\?)/)?.[1]
    if (!code) throw new TypeError(`Failed to fetch: ${url} is not a language file`)
    const file = of(code)
    file.fetches++
    if (file.gate) await file.gate
    if (file.failures > 0) {
      file.failures--
      throw new TypeError('Failed to fetch')
    }
    if (file.status !== 200) return new Response('Not found', { status: file.status })
    const body = FILES[`../../locales/${code}.json`]
    if (body === undefined) return new Response('Not found', { status: 404 })
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  return {
    of,
    hold(code) {
      const file = of(code)
      file.gate = new Promise<void>((resolve) => {
        file.release = resolve
      })
    },
    release,
    releaseAll() {
      for (const code of state.keys()) release(code)
    },
    failNext(code) {
      of(code).failures = 1
    },
  }
}
