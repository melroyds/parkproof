// @vitest-environment happy-dom
//
// The language list on Home (accessibility).
// - What a screen reader and speech control get (audit A11Y-07): a button
//   named by the language it shows, then a hidden "Language" in the app's
//   language, so "tap English" works; it says whether its list is open and
//   which list that is; the list is a plain list of buttons with the
//   language in use marked current, not a listbox with options inside.
//   Each native name carries its own lang (A11Y-06), and the flags are
//   hidden.
// - Where focus goes when the list closes. The options leave the page with
//   the list, so when focus is on one of them, picking a language, Escape
//   and a back press give it back to the list's trigger, instead of
//   dropping it to the page. A tap outside is the exception: focus goes
//   where that tap puts it.
// Each tap focuses its button first, as a tap does in Chrome on Android.
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n, { SUPPORTED_LANGUAGES } from '../lib/i18n'
import { levelOf } from '../lib/back-nav'
import { useBackNavigation } from '../lib/use-back-nav'
import LanguageSelector from './LanguageSelector'
import appSource from '../App.tsx?raw'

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

/** The trigger's name: the language on screen in its own words, then "Language" in the app's language. */
const triggerName = (native: string) => `${native} ${i18n.t('language.title')}`
/** The open list, by its name. */
const list = () => screen.getByRole('list', { name: i18n.t('language.title') })

function renderSelector() {
  render(
    <Shell>
      <LanguageSelector />
      <button>Elsewhere</button>
    </Shell>,
  )
  return screen.getByRole('button', { name: triggerName('English') })
}

/** The list open, with focus on `name`'s option: a tap there, or Tab from a keyboard, puts it there. */
async function openOn(name: string) {
  const trigger = renderSelector()
  tap(trigger)
  await settle()
  expect(level()).toBe(1)
  const option = within(list()).getByRole('button', { name })
  option.focus()
  return { trigger, option }
}

/** The list has closed, and the last focus() call was the trigger's, without scrolling the page. */
function expectFocusBackOn(trigger: HTMLElement, focus: { mock: { contexts: unknown[]; calls: unknown[][] } }) {
  expect(screen.queryByRole('list')).toBeNull()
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
    // It now names the language picked, and its hidden word is Italian.
    expect(screen.getByRole('button', { name: 'Italiano Lingua' })).toBe(trigger)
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
    expect(screen.queryByRole('list')).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('a tap outside: the list closes and focus goes where the tap put it, never to the trigger', async () => {
    const { trigger } = await openOn('Italiano')
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    // The mousedown closes the list; the browser then focuses the tapped button.
    fireEvent.mouseDown(elsewhere)
    expect(screen.queryByRole('list')).toBeNull()
    expect(document.activeElement).not.toBe(trigger)
    elsewhere.focus()
    expect(document.activeElement).toBe(elsewhere)
  })
})

describe('What a screen reader and speech control get from the language list', () => {
  it('the button is named by the language it shows, then a hidden "Language": no label over the top, no popup claim', () => {
    const trigger = renderSelector()
    // Found by that name above. The visible text comes first, so saying "tap English" finds it.
    expect(trigger.getAttribute('aria-label')).toBeNull()
    expect(trigger.hasAttribute('aria-haspopup')).toBe(false)
    const [native, hidden] = trigger.querySelectorAll('span')
    expect(native.textContent).toBe('English')
    expect(hidden.textContent).toBe(i18n.t('language.title'))
    expect(hidden.className).toContain('sr-only')
  })

  it('says whether its list is open, and which list it opens', async () => {
    const trigger = renderSelector()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    // Nothing to point at while the list is off the page.
    expect(trigger.hasAttribute('aria-controls')).toBe(false)
    tap(trigger)
    await settle()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBe(list().id)
    expect(list().id).not.toBe('')
    tap(trigger)
    await settle()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('the list is a plain list of buttons, the language in use marked current: no listbox, no options', async () => {
    tap(renderSelector())
    await settle()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryAllByRole('option')).toEqual([])
    const items = within(list()).getAllByRole('listitem')
    expect(items).toHaveLength(SUPPORTED_LANGUAGES.length)
    const buttons = items.map((item) => within(item).getByRole('button'))
    expect(buttons.map((b) => b.textContent)).toEqual(SUPPORTED_LANGUAGES.map((l) => l.native))
    expect(buttons.map((b) => b.getAttribute('aria-current'))).toEqual(
      SUPPORTED_LANGUAGES.map((l) => (l.code === 'en' ? 'true' : null)),
    )
  })

  it('every native name carries its own lang, and the flags are hidden from screen readers', async () => {
    const trigger = renderSelector()
    expect(trigger.querySelector('span')!.getAttribute('lang')).toBe('en')
    tap(trigger)
    await settle()
    for (const lang of SUPPORTED_LANGUAGES) {
      const option = within(list()).getByRole('button', { name: lang.native })
      expect(within(option).getByText(lang.native).getAttribute('lang')).toBe(lang.code)
    }
    const svgs = [...document.querySelectorAll('svg')]
    // Two flags on the button and in each row, the chevron and the tick.
    expect(svgs.length).toBe(SUPPORTED_LANGUAGES.length + 3)
    for (const svg of svgs) expect(svg.getAttribute('aria-hidden')).toBe('true')
  })

  it('in Hindi: the button names हिन्दी in Hindi, and the current mark follows the language', async () => {
    await act(async () => {
      await i18n.changeLanguage('hi')
    })
    render(
      <Shell>
        <LanguageSelector />
      </Shell>,
    )
    const trigger = screen.getByRole('button', { name: `हिन्दी ${i18n.t('language.title')}` })
    expect(i18n.t('language.title')).toBe('भाषा')
    expect(trigger.querySelector('span')!.getAttribute('lang')).toBe('hi')
    tap(trigger)
    await settle()
    expect(within(list()).getByRole('button', { name: 'हिन्दी' }).getAttribute('aria-current')).toBe('true')
    expect(within(list()).getByRole('button', { name: 'English' }).hasAttribute('aria-current')).toBe(false)
  })
})

// The delta review of the audit fixes (UI-S2): on the welcome screen the button sits at the right of the
// header, and the list, centred under it, ran 29 px off the screen at 390 px (and 29 px at 320 px), cutting off
// its right border, the focus ring's right side and the check mark, with a sideways scroll. The real layout is
// checked in e2e (a11y.android.spec.ts); here, which edge the list hangs from.
describe('Where the list opens', () => {
  async function openWith(align?: 'center' | 'end') {
    render(<Shell>{align ? <LanguageSelector align={align} /> : <LanguageSelector />}</Shell>)
    tap(screen.getByRole('button', { name: triggerName('English') }))
    await settle()
    return list().className.split(/\s+/)
  }

  it('centred under the button by default, as on Home with records', async () => {
    const classes = await openWith()
    expect(classes).toEqual(expect.arrayContaining(['left-1/2', '-translate-x-1/2']))
    expect(classes).not.toContain('right-0')
  })

  it('lined up with the button\'s right edge for a button at the right of the screen', async () => {
    const classes = await openWith('end')
    expect(classes).toContain('right-0')
    expect(classes).not.toContain('left-1/2')
    expect(classes).not.toContain('-translate-x-1/2')
  })

  it('the welcome screen puts its button at the right, so it asks for that', () => {
    expect(appSource).toMatch(/<div className="flex justify-end">\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<LanguageSelector align="end" \/>/)
  })

  // The audit's RESP-05, the part PR #18 left: the list is never wider than the screen less 24 px each side, and on
  // a tablet the welcome screen's button sat at the far edge of the screen, 160 to 420 px from the content's column.
  it('is never wider than the screen less 24 px each side, and the header holds to the content column', async () => {
    const classes = await openWith('end')
    expect(classes).toContain('max-w-[calc(100vw-3rem)]')
    expect(appSource).toMatch(/<header className="[^"]*\bmax-w-md mx-auto w-full\b[^"]*">/)
    // The same column as the content under it.
    expect(appSource).toMatch(/<section className="[^"]*\bmax-w-md mx-auto w-full\b[^"]*">/)
  })
})

// The fourth review of the audit fixes: at 320 px the open list's last rows sat under the storage notice, and on Home
// under the hero image they ran off the screen, reachable only by scrolling the page first. The list now opens where
// its rows fit, else on the side with more room, no taller than that room, and scrolls inside itself. The real layout
// is checked in e2e (a11y.android.spec.ts); here, what the list is told from the button's place and the notice's room.
describe('How tall the list may be', () => {
  /** Nine rows and their padding, as the browser lays them out. */
  const LIST = 406
  let button = new DOMRect(100, 24, 120, 44)
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('aria-expanded') ? button : new DOMRect(0, 0, 0, 0)
    })
    Object.defineProperty(HTMLUListElement.prototype, 'scrollHeight', { configurable: true, get: () => LIST })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 568 })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLUListElement.prototype, 'scrollHeight')
    Reflect.deleteProperty(window, 'innerHeight')
    document.documentElement.style.removeProperty('--toast-space')
  })

  async function openList() {
    render(
      <Shell>
        <LanguageSelector align="end" />
      </Shell>,
    )
    tap(screen.getByRole('button', { name: triggerName('English') }))
    await settle()
    return list()
  }

  it('under the button, clear of the bottom safe area, and it scrolls inside itself', async () => {
    button = new DOMRect(100, 24, 120, 44)
    const ul = await openList()
    expect(ul.getAttribute('data-side')).toBe('below')
    expect(ul.className.split(/\s+/)).toEqual(expect.arrayContaining(['top-full', 'mt-2', 'overflow-y-auto', 'overscroll-contain']))
    expect(ul.style.maxHeight).toBe(`calc(${568 - 68 - 16}px - env(safe-area-inset-bottom, 0px))`)
  })

  it('with the storage notice up, no taller than the room above the notice', async () => {
    document.documentElement.style.setProperty('--toast-space', '176px')
    button = new DOMRect(100, 24, 120, 44)
    const ul = await openList()
    expect(ul.getAttribute('data-side')).toBe('below')
    expect(ul.style.maxHeight).toBe(`${568 - 176 - 68 - 16}px`)
  })

  it('over the button when there is more room there, clear of the top safe area', async () => {
    button = new DOMRect(100, 360, 120, 44)
    const ul = await openList()
    expect(ul.getAttribute('data-side')).toBe('above')
    expect(ul.className.split(/\s+/)).toEqual(expect.arrayContaining(['bottom-full', 'mb-2']))
    expect(ul.className.split(/\s+/)).not.toContain('top-full')
    expect(ul.style.maxHeight).toBe(`calc(${360 - 16}px - env(safe-area-inset-top, 0px))`)
  })

  it('a notice that comes while the list is open takes its room', async () => {
    button = new DOMRect(100, 76, 120, 44)
    const ul = await openList()
    expect(ul.style.maxHeight).toBe(`calc(${568 - 120 - 16}px - env(safe-area-inset-bottom, 0px))`)
    await act(async () => {
      document.documentElement.style.setProperty('--toast-space', '176px')
    })
    expect(list().style.maxHeight).toBe(`${568 - 176 - 120 - 16}px`)
  })
})
