// @vitest-environment happy-dom
//
// Focus after a tap that takes its own control away (audit A11Y-05). The
// browser drops focus to the page when the control that has it leaves, and
// a screen reader then has nothing to say. PR #10 gave every screen, sheet
// and scan-to-save control somewhere to go, and left these nine: the
// record note's Save and Cancel, Add a permit and a permit's Delete, "I
// want to delete my account" and its Cancel, the weekly editor's Delete
// reminder and its Cancel, and workday start's Retry. Each now hands focus
// to what takes its place (useFocusAfterChange), without scrolling.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18n from '../lib/i18n'
import { AuthContext, type AuthContextValue } from '../lib/auth-context-shape'
import type { DepartureFixRequest, SettledFixState } from '../lib/departure'
import { createMemoryPhotoBackend, setPhotoBackendForTests } from '../lib/photo-store'
import { blankRule } from '../lib/recurring'
import { saveProfile, saveSession } from '../lib/storage'
import type { ParkingSession, SavedPermit } from '../types'
import AuthSettings from './AuthSettings'
import RecurringRuleEditor from './RecurringRuleEditor'
import SessionDetail from './SessionDetail'
import Settings from './Settings'
import WorkdayStart from './WorkdayStart'

vi.mock('../lib/pdf', () => ({ materializeRemotePhotos: async (s: ParkingSession) => s, downloadPdf: () => {} }))
vi.mock('../lib/pdf-fonts', () => ({ prefetchPdfFont: async () => {} }))
vi.mock('../lib/push', async (original) => ({
  ...(await original<typeof import('../lib/push')>()),
  getPushPermissionState: () => 'default',
  hasActiveSubscription: async () => false,
}))

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars)
const noop = () => {}
const OUT: AuthContextValue = { user: null, loading: false, configured: false, refresh: async () => {}, signOut: noop }
const IN: AuthContextValue = {
  ...OUT,
  user: { userId: 'u-1', email: 'driver@example.com' } as AuthContextValue['user'],
  configured: true,
}
const withAuth = (ui: ReactNode, auth = OUT) => <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>

/** A tap the way a finger or a keyboard gives it: focus on the control, then its click. */
function tap(el: HTMLElement) {
  el.focus()
  fireEvent.click(el)
}

/** Spies on focus(), to see that focus moved without scrolling the page. */
function watchFocusCalls() {
  return vi.spyOn(HTMLElement.prototype, 'focus')
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  localStorage.clear()
  setPhotoBackendForTests(createMemoryPhotoBackend())
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe("the record's note", () => {
  const RECORD: ParkingSession = {
    id: 'rec-note',
    arrived_at: '2026-10-25T01:31:20.000Z',
    location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: null,
    confidence: 'high',
    ended_at: '2026-10-25T02:55:40.000Z',
  }
  function openRecord(record: ParkingSession = RECORD) {
    saveSession(record)
    render(withAuth(<SessionDetail session={record} onBack={noop} onDelete={noop} onDraftAppeal={noop} onEndSession={noop} />))
  }
  /** The heading's Edit or Add note, beside "Note". */
  const headingButton = () => document.getElementById('session-note-label')!.parentElement!.querySelector('button')

  it('Cancel hands focus back to Add note, which opened the field, without scrolling', () => {
    openRecord()
    const add = headingButton()!
    expect(add.textContent).toBe(t('session.addNote'))
    tap(add)
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    const focus = watchFocusCalls()
    tap(screen.getByRole('button', { name: t('common.cancel') }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(headingButton())
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  })

  it('Save hands focus to Edit, which takes its place, with the note saved', () => {
    openRecord()
    tap(headingButton()!)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'By the tree' } })
    tap(screen.getByRole('button', { name: t('session.saveNote') }))
    expect(screen.getByText('By the tree')).toBeTruthy()
    const edit = headingButton()!
    expect(edit.textContent).toBe(t('common.edit'))
    expect(document.activeElement).toBe(edit)
  })
})

describe('Settings: permits', () => {
  const permit = (id: string, over: Partial<SavedPermit> = {}): SavedPermit => ({
    id,
    type: 'resident',
    state: 'VIC',
    area: `Area ${id}`,
    expires_on: null,
    ...over,
  })
  function openSettings() {
    render(withAuth(<Settings onBack={noop} onOpenAccount={noop} onSignIn={noop} onOpenPrivacy={noop} />))
  }
  const deletes = () => screen.queryAllByRole('button', { name: new RegExp(`^${t('common.delete')} `) })
  const deleteOf = (area: string) =>
    screen.getAllByRole('button', { name: t('prefs.deletePermitLabel', { permit: t('prefs.permitType.resident') }) }).find(
      (b) => b.closest('li')?.textContent?.includes(area),
    )!

  it('Add a permit hands focus to the form\'s first choice, the permit\'s type', () => {
    openSettings()
    tap(screen.getByRole('button', { name: t('prefs.addPermit') }))
    const first = screen.getAllByRole('radio')[0]
    expect(first.closest('fieldset')?.querySelector('legend')?.textContent).toBe(t('prefs.permitTypeLabel'))
    expect(document.activeElement).toBe(first)
  })

  it("a permit's Delete hands focus to the next permit's Delete, which moves up into its place", () => {
    saveProfile({ driver_name: null, permits: [permit('1'), permit('2'), permit('3')] })
    openSettings()
    tap(deleteOf('Area 2'))
    expect(screen.queryByText(/Area 2/)).toBeNull()
    expect(document.activeElement).toBe(deleteOf('Area 3'))
  })

  it('the last permit in the list hands focus to the one before it', () => {
    saveProfile({ driver_name: null, permits: [permit('1'), permit('2')] })
    openSettings()
    tap(deleteOf('Area 2'))
    expect(document.activeElement).toBe(deleteOf('Area 1'))
  })

  it('the only permit hands focus to "Add a permit"', () => {
    saveProfile({ driver_name: null, permits: [permit('1')] })
    openSettings()
    tap(deleteOf('Area 1'))
    expect(deletes()).toHaveLength(0)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('prefs.addPermit') }))
  })
})

describe('Account: deleting the account', () => {
  function openAccount() {
    render(withAuth(<AuthSettings onBack={noop} onOpenPrivacy={noop} onDeleted={noop} />, IN))
  }

  it('"I want to delete my account" hands focus to the field to type the word in', () => {
    openAccount()
    tap(screen.getByRole('button', { name: t('settings.deleteStart') }))
    expect(document.activeElement).toBe(screen.getByLabelText(t('settings.deleteConfirmLabel', { word: t('settings.deleteConfirmWord') })))
  })

  it('its Cancel hands focus back to "I want to delete my account"', () => {
    openAccount()
    tap(screen.getByRole('button', { name: t('settings.deleteStart') }))
    tap(screen.getByRole('button', { name: t('common.cancel') }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('settings.deleteStart') }))
  })
})

describe('the weekly reminder editor', () => {
  const RULE = { ...blankRule({ id: 'aaaaaaaa-2222-4111-8111-111111111111', now: Date.now(), timezone: 'Australia/Melbourne', address: null }), label: 'Bins' }
  function openEditor() {
    render(<RecurringRuleEditor initial={RULE} isNew={false} onSaved={noop} onCancel={noop} onDelete={noop} />)
  }

  it('Delete reminder hands focus to its question, read before Cancel and Delete', () => {
    openEditor()
    tap(screen.getByRole('button', { name: t('recurring.delete') }))
    expect(document.activeElement?.textContent).toBe(t('recurring.deleteConfirm'))
    expect(screen.getByRole('group', { name: t('recurring.deleteConfirm') })).toBeTruthy()
  })

  it("the question's Cancel hands focus back to Delete reminder", () => {
    openEditor()
    tap(screen.getByRole('button', { name: t('recurring.delete') }))
    const group = screen.getByRole('group', { name: t('recurring.deleteConfirm') })
    tap(group.querySelector('button')!)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('recurring.delete') }))
  })
})

describe('workday start: Retry (workday mode, off in production)', () => {
  const env = () => () => ({ iosBrowserTab: false, pushSupported: true, permission: 'granted' as NotificationPermission, pushTurnedOff: false })
  /** A fix request that settles when the test says so. */
  function controlledFix() {
    const answers: ((state: SettledFixState) => void)[] = []
    const locate = (): DepartureFixRequest => {
      let answer!: (state: SettledFixState) => void
      const settled = new Promise<SettledFixState>((resolve) => {
        answer = resolve
      })
      answers.push(answer)
      return { current: () => ({ status: 'pending' }) as never, settled, subscribe: () => () => {} }
    }
    return { locate, answer: (state: SettledFixState) => answers[answers.length - 1](state) }
  }
  const NO_FIX: SettledFixState = { status: 'none', reason: 'unavailable' } as SettledFixState
  const OK_FIX: SettledFixState = { status: 'ok', fix: { lat: -27.47, lng: 153.02, accuracy_meters: 9, received_at: Date.now() } }

  async function openAndFail(lookupState: string | null) {
    const fix = controlledFix()
    render(
      <WorkdayStart
        activeRecord={null}
        firstWorkday
        onStart={noop}
        onBack={noop}
        locate={fix.locate}
        lookup={async () => (lookupState ? { address: 'Queen St', road: 'Queen St', suburb: 'Brisbane City', state_code: lookupState } : null)}
        readinessEnv={env()}
      />,
    )
    await act(async () => fix.answer(NO_FIX))
    return fix
  }

  it('Retry hands focus to "Finding where you are", then to Retry again when the fix still fails', async () => {
    const fix = await openAndFail(null)
    tap(screen.getByRole('button', { name: t('common.retry') }))
    expect(document.activeElement?.textContent).toContain(t('workday.start.locating'))
    await act(async () => fix.answer(NO_FIX))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('common.retry') }))
  })

  it('then to the explainer when the new fix is in Queensland or Victoria', async () => {
    const fix = await openAndFail('AU-QLD')
    tap(screen.getByRole('button', { name: t('common.retry') }))
    await act(async () => fix.answer(OK_FIX))
    await waitFor(() => expect(document.activeElement?.textContent).toBe(t('workday.explainer.heading')))
  })

  it('and to the line that says so when the new fix is elsewhere', async () => {
    const fix = await openAndFail('AU-NSW')
    tap(screen.getByRole('button', { name: t('common.retry') }))
    await act(async () => fix.answer(OK_FIX))
    await waitFor(() => expect(document.activeElement?.textContent).toBe(t('workday.start.unavailable')))
  })

  it('the first check moves nothing', async () => {
    await openAndFail(null)
    expect(document.activeElement).toBe(document.body)
  })
})
