// @vitest-environment node
//
// Source guards for system back (lib/back-nav.ts). The levels only stay
// right while back-nav.ts is the one place that adds, removes or stamps
// history entries, while every other replaceState keeps the entry's state
// (it carries the stamp: wiping it makes a press look like a share link
// and can leave a traversal waiting for a popstate that never comes),
// while every dialog closes on back as it does on Escape, and while
// nothing stops a tap or a key press on its way to window.
import { describe, expect, it } from 'vitest'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  readdirSync: (p: URL, opts: { withFileTypes: true }) => { name: string; isDirectory: () => boolean }[]
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const SRC = new URL('../', import.meta.url)
const MECHANISM = 'lib/back-nav.ts'

/** Every non-test .ts and .tsx file under src/, as [path relative to src, source]. */
function sources(): [string, string][] {
  const out: [string, string][] = []
  const walk = (dir: URL, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
      else if (/\.tsx?$/.test(e.name) && !e.name.includes('.test.') && !e.name.endsWith('.d.ts')) {
        out.push([`${rel}${e.name}`, fs.readFileSync(new URL(e.name, dir), 'utf8')])
      }
    }
  }
  walk(SRC, '')
  return out
}

/** `src` with comments and string literals blanked out (same length, newlines kept). */
function codeOnly(src: string): string {
  return src.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    (m) => m.replace(/[^\n]/g, ' '),
  )
}

const lineOf = (src: string, index: number) => src.slice(0, index).split('\n').length

describe('system back source guards', () => {
  it('only lib/back-nav.ts adds, removes or moves between history entries', () => {
    const offenders: string[] = []
    for (const [file, src] of sources()) {
      if (file === MECHANISM) continue
      const code = codeOnly(src)
      for (const m of code.matchAll(/\bhistory\s*\.\s*(pushState|go|back|forward)\s*\(/g)) {
        offenders.push(`${file}:${lineOf(code, m.index)} history.${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('only lib/back-nav.ts knows the stamp key', () => {
    const offenders = sources()
      .filter(([file, src]) => file !== MECHANISM && src.includes('parkproofBack'))
      .map(([file]) => file)
    expect(offenders).toEqual([])
  })

  it('[A10] every replaceState outside lib/back-nav.ts passes the entry\'s own state', () => {
    const offenders: string[] = []
    let sites = 0
    for (const [file, src] of sources()) {
      if (file === MECHANISM) continue
      const code = codeOnly(src)
      for (const m of code.matchAll(/\breplaceState\s*\(\s*/g)) {
        sites++
        const rest = code.slice(m.index + m[0].length)
        if (!/^(?:window\s*\.\s*)?history\s*\.\s*state\s*,/.test(rest)) offenders.push(`${file}:${lineOf(code, m.index)}`)
      }
    }
    expect(offenders).toEqual([])
    // The deep-link cleaning and the OAuth callback, at least.
    expect(sites).toBeGreaterThanOrEqual(2)
  })

  it('[R2-A1] nothing stops an event on its way to window: the catch-up after a tap runs in window\'s bubble phase', () => {
    // back-nav pays an owed level from a click or keydown listener on window,
    // after the app's own handlers. An event stopped on the way never gets
    // there, and the level would stay owed until some later tap.
    const offenders: string[] = []
    for (const [file, src] of sources()) {
      const code = codeOnly(src)
      for (const m of code.matchAll(/\bstop(?:Immediate)?Propagation\s*\(/g)) {
        offenders.push(`${file}:${lineOf(code, m.index)}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('every dialog closes on system back: it calls useModalFocus (with onEscape) or useBackLayer', () => {
    const offenders: string[] = []
    let dialogs = 0
    for (const [file, src] of sources()) {
      if (!file.endsWith('.tsx') || !src.includes('role="dialog"')) continue
      dialogs++
      if (!/\b(?:useModalFocus|useBackLayer)\s*\(/.test(codeOnly(src))) offenders.push(file)
    }
    expect(offenders).toEqual([])
    // The departure, add-photo, handover, share, recurring and backup sheets,
    // the end-workday dialog, the workday PDF picker and the feedback modal.
    expect(dialogs).toBeGreaterThanOrEqual(9)
  })
})
