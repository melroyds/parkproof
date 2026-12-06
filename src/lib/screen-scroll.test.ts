// @vitest-environment node
//
// The scroll memory (round 2, M4): a new screen starts at the top, and
// going back up to a screen still in the back chain puts it where it was.
// A screen is its key (App's screenKeyFor) and its depth (backDepthFor).
// Each sequence is a walk: where the driver was scrolled on each screen
// before moving on, and where each next screen starts.
import { describe, expect, it } from 'vitest'
import { createScrollMemory, type ScreenPlace } from './screen-scroll'

interface Step {
  at: ScreenPlace
  /** Where the driver scrolled this screen to before the next move (else where it started). */
  y?: number
}

const S = (key: string, depth: number): ScreenPlace => ({ key, depth })

/** "key:start" for each screen after the first. */
function walk(steps: Step[]): string {
  const memory = createScrollMemory()
  const out: string[] = []
  let current = steps[0].at
  let y = steps[0].y ?? 0
  for (const step of steps.slice(1)) {
    const start = memory.move(current, step.at, y)
    out.push(`${step.at.key}:${start}`)
    current = step.at
    y = step.y ?? start
  }
  return out.join(' ')
}

describe('createScrollMemory', () => {
  it.each<[string, Step[], string]>([
    [
      'Home 375 > Settings 200 > Privacy > back > back',
      [{ at: S('home', 0), y: 375 }, { at: S('settings', 1), y: 200 }, { at: S('privacy', 2) }, { at: S('settings', 1) }, { at: S('home', 0) }],
      'settings:0 privacy:0 settings:200 home:375',
    ],
    [
      'History 900 > a record > back > Home > History again',
      [
        { at: S('home', 0) },
        { at: S('history', 1), y: 900 },
        { at: S('session:a', 2) },
        { at: S('history', 1) },
        { at: S('home', 0) },
        { at: S('history', 1) },
      ],
      'history:0 session:a:0 history:900 home:0 history:0',
    ],
    [
      'History 900 > a record > Delete (up to History)',
      [{ at: S('home', 0) }, { at: S('history', 1), y: 900 }, { at: S('session:a', 2), y: 300 }, { at: S('history', 1) }],
      'history:0 session:a:0 history:900',
    ],
    [
      'the scan flow: Home 375 > scan > loading > result 600 > logger > Cancel > logger 800 > Save > Done',
      [
        { at: S('home', 0), y: 375 },
        { at: S('scan', 1) },
        { at: S('loading', 1) },
        { at: S('result', 1), y: 600 },
        { at: S('logging', 2) },
        { at: S('result', 1) },
        { at: S('logging', 2), y: 800 },
        { at: S('remind', 1) },
        { at: S('home', 0) },
      ],
      'scan:0 loading:0 result:0 logging:0 result:600 logging:0 remind:0 home:375',
    ],
    [
      "M5: Home 375 > the card's record 500 > appeal > back > back",
      [{ at: S('home', 0), y: 375 }, { at: S('session:a', 1), y: 500 }, { at: S('appeal', 2) }, { at: S('session:a', 1) }, { at: S('home', 0) }],
      'session:a:0 appeal:0 session:a:500 home:375',
    ],
    [
      'M5: Home > actives 100 > a record > back > back',
      [{ at: S('home', 0), y: 40 }, { at: S('actives', 1), y: 100 }, { at: S('session:b', 2) }, { at: S('actives', 1) }, { at: S('home', 0) }],
      'actives:0 session:b:0 actives:100 home:40',
    ],
    [
      'sideways: result 600 > Scan another > back Home',
      [{ at: S('home', 0), y: 375 }, { at: S('scan', 1) }, { at: S('result', 1), y: 600 }, { at: S('scan', 1) }, { at: S('home', 0) }],
      'scan:0 result:0 scan:0 home:375',
    ],
    [
      'Settings 300 > sign in (sideways) > signed in, Home',
      [{ at: S('home', 0), y: 375 }, { at: S('settings', 1), y: 300 }, { at: S('signin', 1) }, { at: S('home', 0) }],
      'settings:0 signin:0 home:375',
    ],
    [
      'a reminder tap opened a record (no Home yet) > back',
      [{ at: S('session:a', 1), y: 250 }, { at: S('home', 0) }],
      'home:0',
    ],
    [
      'Account > Delete forever > Home (two up)',
      [{ at: S('home', 0), y: 375 }, { at: S('settings', 1), y: 10 }, { at: S('account', 2), y: 700 }, { at: S('home', 0) }],
      'settings:0 account:0 home:375',
    ],
    [
      // Gate, round 2: no screen is entered two levels down today, so this
      // pins the rule for later. Back at Home, a's 500 is forgotten.
      'two down at once, then up: a screen from an older visit starts at the top',
      [{ at: S('home', 0) }, { at: S('a', 1), y: 500 }, { at: S('home', 0) }, { at: S('c', 2) }, { at: S('a', 1) }],
      'a:0 home:0 c:0 a:0',
    ],
  ])('%s', (_name, steps, expected) => {
    expect(walk(steps)).toBe(expected)
  })

  it('never returns a negative or fractional position', () => {
    const memory = createScrollMemory()
    memory.move(S('home', 0), S('settings', 1), -20)
    expect(memory.move(S('settings', 1), S('home', 0), 0)).toBe(0)
    memory.move(S('home', 0), S('settings', 1), 120.6)
    expect(memory.move(S('settings', 1), S('home', 0), 0)).toBe(121)
  })
})
