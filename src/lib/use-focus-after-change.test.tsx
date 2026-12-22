// @vitest-environment happy-dom
//
// Focus after a change (accessibility): when the control that was tapped
// leaves the page, focus goes to what took its place, and after a change of
// screen to the new screen's title. The screens themselves are covered by
// app-screen-title-focus.test.tsx, the scan-to-save controls by
// components/scan-to-save-focus.test.tsx, and the focus ring by
// app-shell.test.ts.
import { useEffect, useRef, type ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFocusAfterChange, useScreenTitleFocus } from './use-focus-after-change'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A button that is there until `photo` is, and the target asked for once it changes. */
function Tile({ photo, target }: { photo: string | null; target: (before: string | null) => HTMLElement | null }) {
  useFocusAfterChange(photo, target)
  return photo ? <img src={photo} alt="Your photo" tabIndex={-1} /> : <button>Take a photo</button>
}

describe('useFocusAfterChange', () => {
  it('moves focus once the value changes, without moving the page, and says what it was before', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const target = vi.fn(() => screen.getByRole('img'))
    const { rerender } = render(<Tile photo={null} target={target} />)
    screen.getByRole('button').focus()
    focus.mockClear()
    rerender(<Tile photo="data:," target={target} />)
    expect(target.mock.calls).toEqual([[null]])
    expect(document.activeElement).toBe(screen.getByRole('img'))
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
  })

  it('moves nothing on the first render, or on one with the same value', () => {
    const target = vi.fn(() => screen.getByRole('button'))
    const { rerender } = render(<Tile photo={null} target={target} />)
    rerender(<Tile photo={null} target={target} />)
    expect(target).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves focus where the driver has put it meanwhile', () => {
    const screenWith = (photo: string | null) => (
      <>
        <input aria-label="Notes" />
        <Tile photo={photo} target={() => screen.getByRole('img')} />
      </>
    )
    const { rerender } = render(screenWith(null))
    screen.getByRole('textbox').focus()
    rerender(screenWith('data:,'))
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
    // And the change it passed over isn't made up for later.
    screen.getByRole('textbox').blur()
    rerender(screenWith('data:,'))
    expect(document.activeElement).toBe(document.body)
  })

  it('moves nothing when there is no target', () => {
    const { rerender } = render(<Tile photo={null} target={() => null} />)
    rerender(<Tile photo="data:," target={() => null} />)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('useScreenTitleFocus', () => {
  function Shell({ name, children }: { name: string; children: ReactNode }) {
    useScreenTitleFocus(name)
    return <main>{children}</main>
  }

  it("goes to the screen's first title, not to an open sheet's", () => {
    const { rerender } = render(<Shell name="home">Home</Shell>)
    rerender(
      <Shell name="record">
        <div role="dialog" aria-label="Sheet">
          <h2>Sheet title</h2>
        </div>
        <h2>Parking record</h2>
        <h2>Photos</h2>
      </Shell>,
    )
    expect(document.activeElement).toBe(screen.getByText('Parking record'))
    // A browser focuses a title only with a tabindex, and -1 keeps it out of the Tab order.
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
  })

  it('moves nothing on a screen with no title', () => {
    const { rerender } = render(<Shell name="home">Home</Shell>)
    rerender(<Shell name="blank">Nothing here</Shell>)
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves alone a screen that puts focus somewhere itself as it opens', () => {
    function SignIn() {
      const email = useRef<HTMLInputElement>(null)
      useEffect(() => email.current?.focus(), [])
      return <input ref={email} aria-label="Email" />
    }
    const { rerender } = render(<Shell name="home">Home</Shell>)
    rerender(
      <Shell name="signin">
        <h2>Sign in</h2>
        <SignIn />
      </Shell>,
    )
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
  })
})
