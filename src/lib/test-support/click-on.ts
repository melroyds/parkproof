import { fireEvent } from '@testing-library/react'

/**
 * A tap that a browser counts as a click on `el`: pressed, released and
 * clicked there, in that order. Returns false when the press's default was
 * stopped: a sheet stops it on its backdrop, so the browser doesn't move
 * focus to the page. Sheets close on the click, never on the press alone
 * (lib/backdrop-press.ts, useBackdropClose).
 */
export function clickOn(el: Element): boolean {
  const notStopped = fireEvent.mouseDown(el)
  fireEvent.mouseUp(el)
  fireEvent.click(el)
  return notStopped
}
