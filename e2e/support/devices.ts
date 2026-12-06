// The three phones and screens the suite emulates, all in Playwright's own
// Chromium (never an installed Chrome, and no WebKit: it isn't installed).
// The config builds its projects from these; a spec can also apply one to
// a describe block with test.use(DEVICES.desktop).
import { devices } from '@playwright/test'

/** A device descriptor without defaultBrowserType, which test.use can't set inside a file. */
function emulation(name: string) {
  const { defaultBrowserType: _ignored, ...rest } = devices[name]
  void _ignored
  return rest
}

export const DEVICES = {
  /** An Android phone in Chrome: the Pixel 7 descriptor. */
  android: emulation('Pixel 7'),
  /**
   * An iPhone 15 Pro's screen, user agent and touch, in Chromium. ParkProof's
   * iPhone behaviour (the Home Screen hint, the push wording) is decided by
   * the user agent, so this exercises it. It is not Safari: Safari's own
   * quirks still need a real iPhone.
   */
  iphone: emulation('iPhone 15 Pro'),
  /** A desktop Chrome window. */
  desktop: emulation('Desktop Chrome'),
}
