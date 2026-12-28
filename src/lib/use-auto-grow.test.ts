// @vitest-environment happy-dom
//
// fitToText (design audit F43): a text box as tall as its text. The box
// shrinks to its rows for a moment to be measured, which can shorten the
// page under a driver scrolled to its end, so the scroll is put back.
// happy-dom lays nothing out: the measurements are stood in for.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitToText } from './use-auto-grow'

function box(sizes: { scrollHeight: number; offsetHeight: number; clientHeight: number }): HTMLTextAreaElement {
  const el = document.createElement('textarea')
  for (const [name, value] of Object.entries(sizes)) Object.defineProperty(el, name, { configurable: true, get: () => value })
  return el
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fitToText', () => {
  it('makes the box its text and padding tall, plus its border', () => {
    const el = box({ scrollHeight: 640, offsetHeight: 122, clientHeight: 120 })
    fitToText(el)
    expect(el.style.height).toBe('642px')
  })

  it('puts the page back where it was when the measuring moved it, and leaves it alone when it did not', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrollY = vi.spyOn(window, 'scrollY', 'get')
    scrollY.mockReturnValueOnce(900).mockReturnValueOnce(700)
    fitToText(box({ scrollHeight: 400, offsetHeight: 100, clientHeight: 100 }))
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 900 }))
    scrollTo.mockClear()
    scrollY.mockReturnValue(300)
    fitToText(box({ scrollHeight: 400, offsetHeight: 100, clientHeight: 100 }))
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
