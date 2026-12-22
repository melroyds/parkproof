// @vitest-environment happy-dom
//
// Where focus goes on the scan screen when a tap takes the control it was
// on off the page (accessibility), instead of dropping to the page.
// - The "No sign here" panel and the scan choices take each other's place.
//   Opening the panel moves focus to its heading, and its Back or a back
//   press moves it to "No sign here? Just log my park".
// - A photo takes the place of the buttons it was taken with. Focus goes to
//   the photo, and Retake gives it back.
// Opening the scanner itself moves nothing. Each tap focuses its button
// first, as a tap does in Chrome on Android.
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

describe('Focus when a photo is taken', () => {
  /** Each way to take one: its button, its hidden file input (in page order), the photo's alt text. */
  const SIGN: [string, number, string][] = [
    ['scanner.takePhoto', 2, 'scanner.previewAlt'],
    ['scanner.fromLibrary', 3, 'scanner.previewAlt'],
  ]
  const SURROUNDINGS: [string, number, string][] = [
    ['scanner.noSignTakeAmbient', 0, 'scanner.noSignAmbientAlt'],
    ['scanner.noSignFromLibrary', 1, 'scanner.noSignAmbientAlt'],
  ]
  const photoButton = (key: string) => screen.getByRole('button', { name: new RegExp(`^${i18n.t(key)}`) })
  const photo = (altKey: string) => screen.queryByRole('img', { name: i18n.t(altKey) })

  /** A tap on the button, then the camera or the library hands its photo over. */
  async function take(key: string, input: number) {
    const focus = key.startsWith('scanner.noSign') ? await openPanel() : (await openScanner(), vi.spyOn(HTMLElement.prototype, 'focus'))
    tap(photoButton(key))
    const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })
    fireEvent.change(document.querySelectorAll('input[type="file"]')[input], { target: { files: [file] } })
    return focus
  }

  it.each([...SIGN, ...SURROUNDINGS])('%s: focus goes to the photo, which only a tabindex lets a browser focus', async (key, input, altKey) => {
    const focus = await take(key, input)
    await waitFor(() => expect(photo(altKey)).toBeTruthy())
    expectMovedTo(photo(altKey), focus)
    expect(photo(altKey)!.getAttribute('tabindex')).toBe('-1')
  })

  it.each([...SIGN, ...SURROUNDINGS])('%s: while the photo is read, the driver moves on to Back, and focus stays there', async (key, input, altKey) => {
    await take(key, input)
    const [screenBack] = screen.getAllByRole('button', { name: new RegExp(i18n.t('common.back')) })
    screenBack.focus()
    await waitFor(() => expect(photo(altKey)).toBeTruthy())
    expect(document.activeElement).toBe(screenBack)
  })

  it.each(SIGN)('%s, then Retake: focus goes back to that button', async (key, input, altKey) => {
    const focus = await take(key, input)
    const retake = await screen.findByRole('button', { name: i18n.t('scanner.retake') })
    tap(retake)
    expect(photo(altKey)).toBeNull()
    expectMovedTo(photoButton(key), focus)
  })
})
