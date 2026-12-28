// @vitest-environment happy-dom
//
// The language list when the language picked isn't here yet (design audit
// PERF-02: only English is in the main chunk, and each other language is a
// chunk of its own). The list closes on the pick as always, and focus goes
// back to the button, which says it's busy until the language is on screen.
// When the download fails (no connection before the app is saved on the
// phone), the language stays as it was and a line under the button says so,
// read out from an alert region that came with the list, so it was on the
// page before its words (audit A11Y-04). The line goes when the list opens
// again or on a tap elsewhere, and a slower, earlier pick never reports over
// a later one.
//
// bundled-locales holds English alone here, as in the app; the test setup
// gives every other test file all nine (test-support/all-locales.ts).
import type { ComponentType, ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const chunks = vi.hoisted(() => {
  interface Chunk {
    gate: Promise<void> | null
    release: (() => void) | null
    failures: number
  }
  const state = new Map<string, Chunk>()
  const of = (code: string): Chunk => {
    let chunk = state.get(code)
    if (!chunk) {
      chunk = { gate: null, release: null, failures: 0 }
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
    release,
    hold(code: string) {
      const chunk = of(code)
      chunk.gate = new Promise<void>((resolve) => {
        chunk.release = resolve
      })
    },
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
      if (chunk.gate) await chunk.gate
      if (chunk.failures > 0) {
        chunk.failures--
        throw new TypeError('Failed to fetch dynamically imported module')
      }
      return original()
    },
  }
})

vi.mock('../lib/bundled-locales', async () => ({ BUNDLED_LOCALES: { en: (await import('../locales/en.json')).default } }))

const SAVED = 'parkproof.language'
const FAILED_EN = "Couldn't load this language. Check your connection and try again."

interface App {
  i18n: (typeof import('../lib/i18n'))['default']
  LanguageSelector: ComponentType
}

/** A fresh start in English, with the language chunks as mocks that can be held back or made to fail. */
async function start(): Promise<App> {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  vi.resetModules()
  // Again for each start: a mock keeps the module it first made for the whole file.
  vi.doMock('../locales/ko.json', (importOriginal) => chunks.serve('ko', importOriginal))
  vi.doMock('../locales/it.json', (importOriginal) => chunks.serve('it', importOriginal))
  const { default: i18n } = await import('../lib/i18n')
  const { useBackNavigation } = await import('../lib/use-back-nav')
  const { default: Selector } = await import('./LanguageSelector')
  function Shell({ children }: { children: ReactNode }) {
    useBackNavigation(0, () => {}, 'home')
    return <>{children}</>
  }
  function LanguageSelector() {
    return (
      <Shell>
        <Selector />
        <p>Elsewhere</p>
      </Shell>
    )
  }
  return { i18n, LanguageSelector }
}

const trigger = (name: string) => screen.getByRole('button', { name })
const list = () => screen.queryByRole('list')
/** Runs what a tap queued, and the promises after it. */
const settle = () => act(async () => {})

/** Tap the button for `current`, then `language` in the list, focusing each first as a tap does in Chrome on Android. */
async function pick(current: string, language: string) {
  const button = trigger(current)
  button.focus()
  fireEvent.click(button)
  await settle()
  const option = within(list()!).getByRole('button', { name: language })
  option.focus()
  fireEvent.click(option)
}

beforeEach(() => {
  chunks.reset()
})
afterEach(async () => {
  chunks.releaseAll()
  await settle()
  cleanup()
  await vi.dynamicImportSettled()
})

describe('A language that downloads when picked', () => {
  it('the list closes at once, the button keeps the language on screen and says it is busy, then names the new one', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    chunks.hold('ko')
    await pick('English Language', '한국어')
    await settle()

    expect(list()).toBeNull()
    const button = trigger('English Language')
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(i18n.language).toBe('en')

    chunks.release('ko')
    await settle()
    await vi.waitFor(() => expect(i18n.language).toBe('ko'))
    const korean = trigger('한국어 언어')
    expect(korean).toBe(button)
    expect(korean.hasAttribute('aria-busy')).toBe(false)
    expect(localStorage.getItem(SAVED)).toBe('ko')
  })

  it('a failed download: the language stays, and a line under the button says so in it, in the region that came with the list', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    chunks.failNext('ko')
    const button = trigger('English Language')
    button.focus()
    fireEvent.click(button)
    await settle()
    // The region is on the page, empty, before anything is picked.
    const region = screen.getByRole('alert')
    expect(region.textContent).toBe('')

    const option = within(list()!).getByRole('button', { name: '한국어' })
    option.focus()
    fireEvent.click(option)
    await settle()
    await vi.waitFor(() => expect(region.textContent).toBe(FAILED_EN))
    expect(screen.getByRole('alert')).toBe(region)
    expect(i18n.language).toBe('en')
    expect(localStorage.getItem(SAVED)).toBe('en')
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(document.activeElement).toBe(button)
  })

  it('opening the list again takes the line away, and a second try switches', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    chunks.failNext('ko')
    await pick('English Language', '한국어')
    await settle()
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(FAILED_EN))

    await pick('English Language', '한국어')
    expect(screen.queryByText(FAILED_EN)).toBeNull()
    await settle()
    await vi.waitFor(() => expect(i18n.language).toBe('ko'))
    expect(screen.queryByText(FAILED_EN)).toBeNull()
  })

  it('a tap elsewhere takes the line away', async () => {
    const { LanguageSelector } = await start()
    render(<LanguageSelector />)
    chunks.failNext('ko')
    await pick('English Language', '한국어')
    await settle()
    await vi.waitFor(() => expect(screen.getByText(FAILED_EN)).toBeTruthy())

    fireEvent.mouseDown(screen.getByText('Elsewhere'))
    await settle()
    expect(screen.queryByText(FAILED_EN)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a slower, earlier pick that fails never reports over a later one that worked', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    chunks.hold('ko')
    chunks.failNext('ko')
    await pick('English Language', '한국어')
    await settle()
    await pick('English Language', 'Italiano')
    await settle()
    await vi.waitFor(() => expect(i18n.language).toBe('it'))

    chunks.release('ko')
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await settle()
    expect(i18n.language).toBe('it')
    // No line in any language: the list is closed, nothing downloads and nothing failed.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(trigger('Italiano Lingua').hasAttribute('aria-busy')).toBe(false)
  })
})
