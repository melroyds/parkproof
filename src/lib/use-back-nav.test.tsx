// @vitest-environment happy-dom
//
// The React glue of system back (use-back-nav.ts): layers register while
// active and in the order they opened, a re-render never re-registers,
// StrictMode leaves one registration, BackButton is the screen's back step
// (nothing while disabled), and every useModalFocus sheet closes on a
// press as it does on Escape. A press is history.back(): happy-dom runs
// its popstate inside the call, and the step runs under flushSync.
import { StrictMode, useState, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './i18n'
import { levelOf } from './back-nav'
import { useBackLayer, useBackNavigation } from './use-back-nav'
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

/** The app: installs the levels with a screen depth and its default step. */
function Shell({ depth = 0, onStep = () => {}, children }: { depth?: number; onStep?: () => void; children?: ReactNode }) {
  useBackNavigation(depth, onStep)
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
