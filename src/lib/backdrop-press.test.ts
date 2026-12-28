// @vitest-environment node
//
// Source guard for lib/backdrop-press.ts. A dialog that closes on a tap
// outside does it through useBackdropClose: only on a completed click that
// starts and ends on the backdrop, never on the press alone (audit A11Y-08),
// with the press's default stopped so focus goes back to the button that
// opened it (happy-dom can't show the browser moving focus). A dialog that
// works out for itself what was pressed, calls the press helper directly,
// or puts its own press or release handler on its backdrop would lose one
// of those. components/sheet-backdrop-focus.test.tsx opens every sheet the
// app has today; this catches the next one.
import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx'], { eager: true, query: '?raw', import: 'default' })

/** The dialogs that close on a tap outside today. */
const THROUGH_THE_HOOK = [
  'AddEvidenceSheet',
  'BackupPrompt',
  'DepartureSheet',
  'FeedbackModal',
  'HandoverSheet',
  'RecurringOffer',
  'ShareSheet',
  'WorkdayEndDialog',
  'WorkdayPdfExport',
]

const usesHook = (src: string) => /\buseBackdropClose\(/.test(src)

describe('dialogs and a tap outside', () => {
  it('every dialog that closes on a tap outside does it through useBackdropClose', () => {
    const offenders: string[] = []
    let dialogs = 0
    for (const [file, src] of Object.entries(SOURCES)) {
      if (!src.includes('role="dialog"')) continue
      dialogs++
      const ownCheck = /\.target\s*[!=]==?\s*\w+\.currentTarget/.test(src)
      const pressHelper = /\btakeBackdropPress\(/.test(src)
      const ownHandler = /\bon(?:MouseDown|MouseUp|PointerDown|PointerUp|TouchStart|TouchEnd)=/.test(src)
      if (ownCheck || pressHelper || ownHandler) offenders.push(file)
    }
    expect(offenders).toEqual([])
    // The departure, add-photo, handover, share, weekly and backup sheets,
    // the end-workday dialog, the workday PDF picker and the feedback form.
    expect(dialogs).toBeGreaterThanOrEqual(THROUGH_THE_HOOK.length)
  })

  it.each(THROUGH_THE_HOOK)('%s closes on a tap outside through useBackdropClose', (name) => {
    const entry = Object.entries(SOURCES).find(([file]) => file.endsWith(`/components/${name}.tsx`))
    expect(entry, `components/${name}.tsx`).toBeDefined()
    const src = entry![1]
    expect(src).toContain('role="dialog"')
    expect(usesHook(src)).toBe(true)
    // Its handlers go on the dialog's own element, the backdrop.
    expect(src).toMatch(/\{\.\.\.backdrop\}/)
  })

  it('the sheets that hold photos or typed text pass a blocked check', () => {
    // RecurringOffer: the weekly reminder sheet holds the rule editor, whose name and address are typed.
    for (const name of ['AddEvidenceSheet', 'DepartureSheet', 'HandoverSheet', 'FeedbackModal', 'RecurringOffer']) {
      const src = Object.entries(SOURCES).find(([file]) => file.endsWith(`/components/${name}.tsx`))![1]
      expect(src, name).toMatch(/useBackdropClose\([^)]*\{\s*blocked:/)
    }
  })
})
