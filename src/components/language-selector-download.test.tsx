// @vitest-environment happy-dom
//
// The language list when the language picked isn't here yet (design audit
// PERF-02: only English is in the main chunk, and each other language is a
// file of its own). The list closes on the pick as always, and focus goes
// back to the button, which says it's busy until the language is on screen.
// When the download fails (no connection before the app is saved on the
// phone), the language stays as it was and a line under the button says so,
// read out from an alert region that came with the list, so it was on the
// page before its words (audit A11Y-04). The line goes when the list opens
// again or on a tap elsewhere, and a slower, earlier pick never reports over
// a later one.
//
// bundled-locales holds English alone here, as in the app; the test setup
// gives every other test file all nine (test-support/all-locales.ts). The
// network is a stand-in (test-support/language-files.ts).
import type { ComponentType, ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubLanguageFiles, type LanguageFiles } from '../lib/test-support/language-files'

vi.mock('../lib/bundled-locales', async () => ({ BUNDLED_LOCALES: { en: (await import('../locales/en.json')).default } }))

const SAVED = 'parkproof.language'
const FAILED_EN = "Couldn't load this language. Check your connection and try again."

interface App {
  i18n: (typeof import('../lib/i18n'))['default']
  LanguageSelector: ComponentType<{ align?: 'center' | 'end' }>
}

let files: LanguageFiles

/** A fresh start in English. */
async function start(): Promise<App> {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  vi.resetModules()
  const { default: i18n } = await import('../lib/i18n')
  const { useBackNavigation } = await import('../lib/use-back-nav')
  const { default: Selector } = await import('./LanguageSelector')
  function Shell({ children }: { children: ReactNode }) {
    useBackNavigation(0, () => {}, 'home')
    return <>{children}</>
  }
  function LanguageSelector({ align }: { align?: 'center' | 'end' }) {
    return (
      <Shell>
        <Selector align={align} />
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
  files = stubLanguageFiles()
})
afterEach(async () => {
  files.releaseAll()
  await settle()
  cleanup()
  vi.unstubAllGlobals()
})

describe('A language that downloads when picked', () => {
  it('the list closes at once, the button keeps the language on screen and says it is busy, then names the new one', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    files.hold('ko')
    await pick('English Language', '한국어')
    await settle()

    expect(list()).toBeNull()
    const button = trigger('English Language')
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(i18n.language).toBe('en')

    files.release('ko')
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
    files.failNext('ko')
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

  // The line hangs from the button as the list does, and like the list it is never wider than the screen
  // less 24 px each side (audit RESP-05): its region is on the page while the list is open, empty, and at
  // 200% text a box as wide as the list pushed the page sideways.
  it.each([
    ['center', 'left-1/2'],
    ['end', 'right-0'],
  ] as const)('the line and its region are never wider than the screen, and hang from the same side as the list (align %s)', async (align, side) => {
    const { LanguageSelector } = await start()
    render(<LanguageSelector align={align} />)
    files.failNext('ko')
    fireEvent.click(trigger('English Language'))
    await settle()
    const region = screen.getByRole('alert')
    expect(region.className.split(/\s+/)).toContain('max-w-[calc(100vw-3rem)]')
    expect(region.className.split(/\s+/)).toContain(side)
    expect(list()!.className.split(/\s+/)).toContain(side)

    fireEvent.click(within(list()!).getByRole('button', { name: '한국어' }))
    await settle()
    await vi.waitFor(() => expect(region.textContent).toBe(FAILED_EN))
    expect(region.className.split(/\s+/)).toContain('max-w-[calc(100vw-3rem)]')
    expect(region.className.split(/\s+/)).toContain(side)
  })

  it('opening the list again takes the line away, and a second try switches', async () => {
    const { i18n, LanguageSelector } = await start()
    render(<LanguageSelector />)
    files.failNext('ko')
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
    files.failNext('ko')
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
    files.hold('ko')
    files.failNext('ko')
    await pick('English Language', '한국어')
    await settle()
    await pick('English Language', 'Italiano')
    await settle()
    await vi.waitFor(() => expect(i18n.language).toBe('it'))

    files.release('ko')
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await settle()
    expect(i18n.language).toBe('it')
    // No line in any language: the list is closed, nothing downloads and nothing failed.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(trigger('Italiano Lingua').hasAttribute('aria-busy')).toBe(false)
  })
})
