// @vitest-environment happy-dom
//
// The React glue of system back (use-back-nav.ts): layers register while
// active and in the order they opened, a re-render never re-registers,
// StrictMode leaves one registration, BackButton is the screen's back step
// (nothing while disabled), and every useModalFocus sheet closes on a
// press as it does on Escape. A press is history.back(): happy-dom runs
// its popstate inside the call, and the step runs under flushSync.
import { StrictMode, useRef, useState, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './i18n'
import { levelOf } from './back-nav'
import { useBackLayer, useBackNavigation, useOpenWhenBackCanClose } from './use-back-nav'
import { useModalFocus } from './use-modal-focus'
import BackButton from '../components/ui/BackButton'
import WorkdayEndDialog from '../components/WorkdayEndDialog'

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  window.history.replaceState({}, '', '/app/')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const level = (): number => levelOf(window.history.state)

/** Runs the reconcile that a commit or a tap queued. */
const settle = () => act(async () => {})

const press = () =>
  act(() => {
    window.history.back()
  })

/** The app: installs the levels with a screen depth, its default step and which screen it is. */
function Shell({
  depth = 0,
  onStep = () => {},
  screenKey = 'shell',
  children,
}: {
  depth?: number
  onStep?: () => void
  screenKey?: string
  children?: ReactNode
}) {
  useBackNavigation(depth, onStep, screenKey)
  return <>{children}</>
}

/** An inner panel that back closes first. */
function Panel({ name, onBack }: { name: string; onBack?: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  useBackLayer(open, () => {
    onBack?.(name)
    setOpen(false)
  })
  return (
    <div>
      <button onClick={() => setOpen(true)}>Open {name}</button>
      {open && (
        <>
          <p>{name} is open</p>
          <button onClick={() => setOpen(false)}>Close {name}</button>
        </>
      )}
    </div>
  )
}

describe('useBackLayer', () => {
  it('adds a level while active, which a press or the panel\'s own close removes, leaving no stray entry', async () => {
    render(
      <Shell>
        <Panel name="A" />
      </Shell>,
    )
    await settle()
    expect(level()).toBe(0)
    fireEvent.click(screen.getByText('Open A'))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByText('A is open')).toBeNull()
    expect(level()).toBe(0)

    const length = window.history.length
    fireEvent.click(screen.getByText('Open A'))
    await settle()
    expect(level()).toBe(1)
    fireEvent.click(screen.getByText('Close A'))
    await settle()
    expect(level()).toBe(0)
    // The entry pushed for the second open was reused, not stacked.
    expect(window.history.length).toBe(length)
  })

  it('unregisters when the component unmounts while open', async () => {
    function Toggle() {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button onClick={() => setShown(false)}>Remove panel</button>
          {shown && <Panel name="A" />}
        </>
      )
    }
    render(
      <Shell>
        <Toggle />
      </Shell>,
    )
    fireEvent.click(screen.getByText('Open A'))
    await settle()
    expect(level()).toBe(1)
    fireEvent.click(screen.getByText('Remove panel'))
    await settle()
    expect(level()).toBe(0)
  })

  it('the newest layer closes first, and a re-render with a new callback neither re-registers nor jumps the queue', async () => {
    const closed: string[] = []
    function Layers({ version }: { version: number }) {
      return (
        <>
          <Panel name="A" onBack={(n) => closed.push(`${n}${version}`)} />
          <Panel name="B" onBack={(n) => closed.push(`${n}${version}`)} />
        </>
      )
    }
    const { rerender } = render(
      <Shell>
        <Layers version={1} />
      </Shell>,
    )
    fireEvent.click(screen.getByText('Open A'))
    await settle()
    fireEvent.click(screen.getByText('Open B'))
    await settle()
    expect(level()).toBe(2)
    // A re-renders with new callbacks, after B opened.
    rerender(
      <Shell>
        <Layers version={2} />
      </Shell>,
    )
    await settle()
    expect(level()).toBe(2)
    press()
    expect(closed).toEqual(['B2'])
    press()
    expect(closed).toEqual(['B2', 'A2'])
    expect(level()).toBe(0)
  })

  it('under StrictMode exactly one registration remains', async () => {
    render(
      <StrictMode>
        <Shell>
          <Panel name="A" />
        </Shell>
      </StrictMode>,
    )
    await settle()
    expect(level()).toBe(0)
    fireEvent.click(screen.getByText('Open A'))
    await settle()
    expect(level()).toBe(1)
    // With a second registration, another tap would push a second level.
    fireEvent.click(screen.getByText('A is open'))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByText('A is open')).toBeNull()
    expect(level()).toBe(0)
  })
})

describe('BackButton', () => {
  function Screens({ onBack }: { onBack: () => void }) {
    const [depth, setDepth] = useState(0)
    const [busy, setBusy] = useState(false)
    const back = () => {
      onBack()
      setDepth(0)
    }
    return (
      <Shell depth={depth} onStep={() => setDepth(0)}>
        {depth === 0 ? (
          <button onClick={() => setDepth(1)}>Go deeper</button>
        ) : (
          <>
            <BackButton onClick={back} disabled={busy}>
              Back
            </BackButton>
            <p>Deeper screen</p>
            <button onClick={() => setBusy((b) => !b)}>Toggle busy</button>
          </>
        )}
      </Shell>
    )
  }

  it('a press runs its onClick, once', async () => {
    const onBack = vi.fn()
    render(<Screens onBack={onBack} />)
    fireEvent.click(screen.getByText('Go deeper'))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Go deeper')).toBeTruthy()
    expect(level()).toBe(0)
  })

  it('while disabled a press does nothing and the level stays; enabled again, it goes back', async () => {
    const onBack = vi.fn()
    render(<Screens onBack={onBack} />)
    fireEvent.click(screen.getByText('Go deeper'))
    await settle()
    fireEvent.click(screen.getByText('Toggle busy'))
    await settle()
    const length = window.history.length
    press()
    await settle()
    expect(onBack).not.toHaveBeenCalled()
    expect(screen.getByText('Deeper screen')).toBeTruthy()
    expect(level()).toBe(1)
    expect(window.history.length).toBe(length)
    fireEvent.click(screen.getByText('Toggle busy'))
    await settle()
    press()
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(level()).toBe(0)
  })

  it('a tap on it goes back with one go(-1), leaving no stray entry', async () => {
    const onBack = vi.fn()
    render(<Screens onBack={onBack} />)
    fireEvent.click(screen.getByText('Go deeper'))
    await settle()
    const length = window.history.length
    const go = vi.spyOn(window.history, 'go')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await settle()
    expect(go.mock.calls).toEqual([[-1]])
    expect(level()).toBe(0)
    expect(window.history.length).toBe(length)
  })
})

describe('[R2-A2] a busy step that settles', () => {
  /** A swipe: the touch the system cancels, then the press (lib/back-nav.ts, M1). */
  const swipe = async () => {
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
      window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }))
    })
    await settle()
    press()
    await settle()
  }

  it('a disabled BackButton that comes back puts the stood level back on the next tap', async () => {
    function Busy() {
      const [depth, setDepth] = useState(0)
      const [busy, setBusy] = useState(false)
      return (
        <Shell depth={depth} onStep={() => setDepth(0)}>
          {depth === 0 ? (
            <button onClick={() => setDepth(1)}>Go deeper</button>
          ) : (
            <>
              <BackButton onClick={() => setDepth(0)} disabled={busy}>
                Back
              </BackButton>
              <p>Deeper screen</p>
              <button onClick={() => setBusy(true)}>Start deleting</button>
              <button onClick={() => setBusy(false)}>Deleting fails</button>
              <p>Account body</p>
            </>
          )}
        </Shell>
      )
    }
    render(<Busy />)
    fireEvent.click(screen.getByText('Go deeper'))
    await settle()
    fireEvent.click(screen.getByText('Start deleting'))
    await settle()
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      levels.push(level())
    }
    expect(levels).toEqual([1, 1, 0])
    expect(screen.getByText('Deeper screen')).toBeTruthy()
    // A tap while still busy puts nothing back.
    fireEvent.click(screen.getByText('Account body'))
    await settle()
    expect(level()).toBe(0)
    // The failure enables Back again: the tap that saw it puts the level back.
    fireEvent.click(screen.getByText('Deleting fails'))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(screen.getByText('Go deeper')).toBeTruthy()
    expect(level()).toBe(0)
  })

  it('useBackLayer with busy: the layer that refused takes presses again once busy turns off', async () => {
    function Sending() {
      const [open, setOpen] = useState(false)
      const [sending, setSending] = useState(false)
      useBackLayer(
        open,
        () => {
          if (!sending) setOpen(false)
        },
        sending,
      )
      return (
        <Shell>
          <button onClick={() => setOpen(true)}>Open feedback</button>
          {open && (
            <div>
              <p>Feedback is open</p>
              <button onClick={() => setSending(true)}>Send</button>
            </div>
          )}
          <button onClick={() => setSending(false)}>The send fails</button>
        </Shell>
      )
    }
    render(<Sending />)
    fireEvent.click(screen.getByText('Open feedback'))
    await settle()
    fireEvent.click(screen.getByText('Send'))
    await settle()
    const levels: number[] = []
    for (let i = 0; i < 3; i++) {
      await swipe()
      levels.push(level())
    }
    expect(levels).toEqual([1, 1, 0])
    fireEvent.click(screen.getByText('The send fails'))
    await settle()
    expect(level()).toBe(1)
    press()
    expect(screen.queryByText('Feedback is open')).toBeNull()
    expect(level()).toBe(0)
  })
})

describe('[M2] useOpenWhenBackCanClose: a sheet that opens by itself', () => {
  /** The backup prompt's shape: due, closed for good by Not now, a dialog with a back step. */
  function Prompt({ due }: { due: boolean }) {
    const [closed, setClosed] = useState(false)
    const open = useOpenWhenBackCanClose(due && !closed)
    return open ? <PromptDialog onClose={() => setClosed(true)} /> : null
  }
  function PromptDialog({ onClose }: { onClose: () => void }) {
    const ref = useRef<HTMLDivElement>(null)
    useModalFocus(ref, { onEscape: onClose })
    return (
      <div ref={ref} role="dialog">
        <button onClick={onClose}>Not now</button>
      </div>
    )
  }
  /** Home and History, with the prompt rendered afresh on each screen, as App does. */
  function Screens({ due }: { due: boolean }) {
    const [name, setName] = useState<'home' | 'history'>('home')
    return (
      <Shell depth={name === 'home' ? 0 : 1} onStep={() => setName('home')}>
        <h1>{name}</h1>
        {name === 'home' ? (
          <button onClick={() => setName('history')}>History</button>
        ) : (
          <BackButton onClick={() => setName('home')}>Home</BackButton>
        )}
        <button>Stays here</button>
        <input aria-label="Note" />
        <Prompt key={name} due={due} />
      </Shell>
    )
  }
  const dialogOpen = () => screen.queryByRole('dialog') !== null
  const heading = () => screen.getByRole('heading', { level: 1 }).textContent

  it('without back-nav running it opens at once (a component rendered on its own)', () => {
    render(<Prompt due />)
    expect(dialogOpen()).toBe(true)
  })

  it('due with no tap yet: closed, and a tap that stays on the screen leaves it closed', async () => {
    render(<Screens due />)
    await settle()
    expect(dialogOpen()).toBe(false)
    fireEvent.click(screen.getByText('Stays here'))
    await settle()
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(0)
  })

  it('a tap that goes deeper is the screen\'s; a tap that comes back up opens it with its own entry, and a press closes it', async () => {
    render(<Screens due />)
    await settle()
    fireEvent.click(screen.getByText('History'))
    await settle()
    expect(heading()).toBe('history')
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await settle()
    expect(heading()).toBe('home')
    expect(dialogOpen()).toBe(true)
    expect(level()).toBe(1)
    press()
    expect(dialogOpen()).toBe(false)
    expect(heading()).toBe('home')
    expect(level()).toBe(0)
  })

  it('never while the driver is typing in a field', async () => {
    const { rerender } = render(<Screens due={false} />)
    await settle()
    fireEvent.click(screen.getByText('History'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await settle()
    const note = screen.getByLabelText('Note')
    note.focus()
    fireEvent.keyDown(note, { key: 'a' })
    // The photo gets signed in the background while the driver types.
    rerender(<Screens due />)
    await settle()
    expect(dialogOpen()).toBe(false)
    expect(document.activeElement).toBe(note)
  })

  it('a new opening asks again: due, not due, then due after a press opens nothing', async () => {
    const { rerender } = render(<Screens due={false} />)
    await settle()
    fireEvent.click(screen.getByText('History'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await settle()
    rerender(<Screens due />)
    await settle()
    expect(dialogOpen()).toBe(true)
    rerender(<Screens due={false} />)
    await settle()
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(0)
    // A press voids the tap: the next opening finds no unused tap and waits.
    fireEvent.click(screen.getByText('History'))
    await settle()
    press()
    rerender(<Screens due />)
    await settle()
    expect(heading()).toBe('home')
    expect(dialogOpen()).toBe(false)
  })

  // Gate, round 2. The test above changes screens between the two
  // openings, which mounts a new prompt. This one keeps the same prompt.
  it('a new opening asks again on the same screen: open, not due, then due again with no unused tap stays closed', async () => {
    const { rerender } = render(<Screens due={false} />)
    await settle()
    fireEvent.click(screen.getByText('History'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await settle()
    rerender(<Screens due />)
    await settle()
    expect(dialogOpen()).toBe(true)
    expect(level()).toBe(1)
    // Not due for a while (signed in on another tab, say): it goes, unmarked.
    rerender(<Screens due={false} />)
    await settle()
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(0)
    // Due again on the same Home. The tap that let it open the first time
    // went on its entry, so back could not close it now: it waits.
    rerender(<Screens due />)
    await settle()
    expect(heading()).toBe('home')
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(0)
  })

  it('under StrictMode it opens once, with one back step', async () => {
    render(
      <StrictMode>
        <Screens due />
      </StrictMode>,
    )
    await settle()
    fireEvent.click(screen.getByText('History'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(level()).toBe(1)
    press()
    expect(dialogOpen()).toBe(false)
    expect(level()).toBe(0)
  })
})

describe('useModalFocus sheets', () => {
  function WithDialog({ onCancel }: { onCancel: () => void }) {
    const [open, setOpen] = useState(false)
    return (
      <Shell>
        <button onClick={() => setOpen(true)}>End workday</button>
        {open && (
          <WorkdayEndDialog
            onConfirm={() => setOpen(false)}
            onCancel={() => {
              onCancel()
              setOpen(false)
            }}
          />
        )}
      </Shell>
    )
  }

  it('a press runs the sheet\'s Escape action, and Escape still works', async () => {
    const onCancel = vi.fn()
    render(<WithDialog onCancel={onCancel} />)
    fireEvent.click(screen.getByText('End workday'))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(level()).toBe(1)
    press()
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(level()).toBe(0)

    fireEvent.click(screen.getByText('End workday'))
    await settle()
    expect(level()).toBe(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    await settle()
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(level()).toBe(0)
  })
})
