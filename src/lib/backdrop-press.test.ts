// @vitest-environment node
//
// Source guard for lib/backdrop-press.ts. A dialog that works out for
// itself that a press was outside its card still closes, but the browser
// then takes focus to the page, and happy-dom can't show that.
// components/sheet-backdrop-focus.test.tsx opens every sheet the app has
// today; this catches the next one.
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx'], { eager: true, query: '?raw', import: 'default' })

describe('dialogs and a tap outside', () => {
  it('every dialog that closes on a tap outside does it through takeBackdropPress', () => {
    const offenders: string[] = []
    let dialogs = 0
    for (const [file, src] of Object.entries(SOURCES)) {
      if (!src.includes('role="dialog"')) continue
      dialogs++
      const ownCheck = /\.target\s*[!=]==?\s*\w+\.currentTarget/.test(src)
      if (ownCheck || (src.includes('onMouseDown=') && !/\btakeBackdropPress\(/.test(src))) offenders.push(file)
    }
    expect(offenders).toEqual([])
    // The departure, add-photo, handover, share, weekly and backup sheets,
    // the end-workday dialog, the workday PDF picker and the feedback form.
    expect(dialogs).toBeGreaterThanOrEqual(9)
  })
})
