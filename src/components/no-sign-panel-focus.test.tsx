// @vitest-environment happy-dom
//
// Where focus goes as the scanner's "No sign here" panel opens and closes
// (accessibility). The panel and the scan choices take each other's place,
// and the button that was tapped leaves with the one that goes. So opening
// it moves focus to the panel's heading, and its Back or a back press moves
// it to "No sign here? Just log my park", instead of dropping it to the
// page. Opening the scanner itself moves nothing. Each tap focuses its
// button first, as a tap does in Chrome on Android.
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import { levelOf } from '../lib/back-nav'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { useBackNavigation } from '../lib/use-back-nav'
import SignScanner from './SignScanner'

// No canvas to resize with in happy-dom.
vi.mock('../lib/image', () => ({
  resizeImageFile: async (file: File) => ({
    dataUrl: 'data:image/jpeg;base64,' + btoa(await file.text()),
    mediaType: 'image/jpeg',
  }),
}))

/** The app: system back runs, so a press closes the panel, its only back step here. */
function Shell({ children }: { children: ReactNode }) {
  useBackNavigation(0, () => {}, 'scan')
  return <>{children}</>
}

/** Runs the reconcile that a tap queued. */
const settle = () => act(async () => {})

/** A tap, focusing the button first as Chrome on Android does. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

const noSign = () => screen.queryByRole('button', { name: i18n.t('scanner.noSignHere') })
const heading = () => screen.queryByRole('heading', { name: i18n.t('scanner.noSignChooseHeader') })
/** The panel's own Back: the screen's BackButton, at the top, comes first. */
const panelBack = () => screen.getAllByRole('button', { name: i18n.t('common.back') }).at(-1)!

type FocusSpy = { mock: { contexts: unknown[]; calls: unknown[][] } }
/** The last focus() call was `el`'s, without scrolling the page, and focus stayed there. */
function expectMovedTo(el: HTMLElement | null, focus: FocusSpy) {
  expect(el).toBeTruthy()
  expect(document.activeElement).toBe(el)
  expect(focus.mock.contexts.at(-1)).toBe(el)
  expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
}

/** The scanner on its own scan choices. */
async function openScanner() {
  await act(async () => {
    render(
      <Shell>
        <SignScanner onCapture={vi.fn()} onReuseSession={vi.fn()} onNoSignScan={vi.fn()} onCancel={vi.fn()} />
      </Shell>,
    )
  })
}

/** The panel open, by a tap on "No sign here". */
async function openPanel() {
  await openScanner()
  const button = noSign()!
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  tap(button)
  await settle()
  return focus
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState({}, '', '/app/')
  setPhotoBackendForTests(createMemoryPhotoBackend())
  // No location: the scan choices show with nothing above them.
  Object.defineProperty(navigator, 'permissions', {
    value: { query: vi.fn(async () => ({ state: 'denied' })) },
    configurable: true,
  })
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.restoreAllMocks()
})

describe('Focus in and out of the "No sign here" panel', () => {
  it('opening the scanner moves no focus: only the panel opening or closing does', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    await openScanner()
    expect(noSign()).toBeTruthy()
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })

  it('opening it: focus goes to its heading, which only a tabindex lets a browser focus', async () => {
    const focus = await openPanel()
    expect(noSign()).toBeNull()
    expectMovedTo(heading(), focus)
    expect(heading()!.getAttribute('tabindex')).toBe('-1')
  })

  it("its Back: focus goes back to \"No sign here\"", async () => {
    const focus = await openPanel()
    tap(panelBack())
    expect(heading()).toBeNull()
    expectMovedTo(noSign(), focus)
  })

  it('a back press: focus goes back to "No sign here"', async () => {
    const focus = await openPanel()
    expect(levelOf(window.history.state)).toBe(1)
    act(() => {
      window.history.back()
    })
    expect(heading()).toBeNull()
    expectMovedTo(noSign(), focus)
    expect(levelOf(window.history.state)).toBe(0)
  })

  describe('with a photo of the surroundings taken on it', () => {
    /** The panel, then a photo from the library: its preview shows, with Retake. */
    async function withSurroundingsPhoto() {
      const focus = await openPanel()
      const [, library] = document.querySelectorAll<HTMLInputElement>('input[type="file"]')
      fireEvent.change(library, { target: { files: [new File(['street'], 'street.jpg', { type: 'image/jpeg' })] } })
      const retake = await waitFor(() => screen.getByRole('button', { name: i18n.t('scanner.retake') }))
      return { focus, retake }
    }

    it("Retake: focus goes back to the panel's heading", async () => {
      const { focus, retake } = await withSurroundingsPhoto()
      tap(retake)
      expectMovedTo(heading(), focus)
    })

    it('a back press drops the photo and closes the panel: focus goes back to "No sign here"', async () => {
      const { focus } = await withSurroundingsPhoto()
      act(() => {
        window.history.back()
      })
      expect(screen.queryByRole('button', { name: i18n.t('scanner.retake') })).toBeNull()
      expectMovedTo(noSign(), focus)
    })
  })
})
