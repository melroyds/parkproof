// @vitest-environment happy-dom
//
// Where focus goes when the language list on Home closes (accessibility).
// The options leave the page with the list, so when focus is on one of them,
// picking a language, Escape and a back press give it back to the list's
// trigger, instead of dropping it to the page. A tap outside is the
// exception: focus goes where that tap puts it. Each tap focuses its button
// first, as a tap does in Chrome on Android.
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { levelOf } from '../lib/back-nav'
import { useBackNavigation } from '../lib/use-back-nav'
import LanguageSelector from './LanguageSelector'

/** The app: system back runs, so a press closes the list as it does on Home. */
function Shell({ children }: { children: ReactNode }) {
  useBackNavigation(0, () => {}, 'home')
  return <>{children}</>
}

/** Runs the reconcile that a tap queued. */
const settle = () => act(async () => {})
const level = () => levelOf(window.history.state)

/** A tap, focusing the button first as Chrome on Android does. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

/** The list open, with focus on `name`'s option: a tap there, or Tab from a keyboard, puts it there. */
async function openOn(name: string) {
  render(
    <Shell>
      <LanguageSelector />
      <button>Elsewhere</button>
    </Shell>,
  )
  const trigger = screen.getByRole('button', { name: i18n.t('language.title') })
  tap(trigger)
  await settle()
  expect(level()).toBe(1)
  const option = within(screen.getByRole('listbox')).getByRole('button', { name })
  option.focus()
  return { trigger, option }
}

/** The list has closed, and the last focus() call was the trigger's, without scrolling the page. */
function expectFocusBackOn(trigger: HTMLElement, focus: { mock: { contexts: unknown[]; calls: unknown[][] } }) {
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(focus.mock.contexts.at(-1)).toBe(trigger)
  expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  window.history.replaceState({}, '', '/app/')
})
afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('The language list gives focus back to its trigger when it closes', () => {
  it('picking a language: focus goes back to the trigger, now in the new language', async () => {
    const { trigger, option } = await openOn('Italiano')
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    tap(option)
    await settle()
    expect(i18n.resolvedLanguage).toBe('it')
    expectFocusBackOn(trigger, focus)
    expect(trigger.getAttribute('aria-label')).toBe(i18n.t('language.title'))
    expect(trigger.textContent).toContain('Italiano')
  })

  it('Escape: focus goes back to the trigger, and the language stays', async () => {
    const { trigger } = await openOn('Italiano')
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expectFocusBackOn(trigger, focus)
    expect(i18n.resolvedLanguage).toBe('en')
  })

  it('a back press: focus goes back to the trigger', async () => {
    const { trigger } = await openOn('Italiano')
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    act(() => {
      window.history.back()
    })
    expectFocusBackOn(trigger, focus)
    expect(level()).toBe(0)
  })

  it('Escape with focus outside the list (Tab moved on past it): focus stays there', async () => {
    await openOn('Italiano')
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    elsewhere.focus()
    fireEvent.keyDown(elsewhere, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('a tap outside: the list closes and focus goes where the tap put it, never to the trigger', async () => {
    const { trigger } = await openOn('Italiano')
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    // The mousedown closes the list; the browser then focuses the tapped button.
    fireEvent.mouseDown(elsewhere)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).not.toBe(trigger)
    elsewhere.focus()
    expect(document.activeElement).toBe(elsewhere)
  })
})
