// @vitest-environment happy-dom
//
// The result screen with saved permits (build spec T4 items 4 to 6):
// - the deterministic area match in a permit zone, which never ticks a gate;
// - the accessible-permit safeguard, worded as the spec gives it, with its
//   "no" path that keeps Save blocked;
// - the resident and business question, with holder_present null;
// - a printed exception shown as a permit answer apart from the answer
//   card, which then says "Without a permit" where it said "Standard
//   answer" (audit F2), and the later permit time the driver may type in
//   from the sign;
// - the gates' questions and tick boxes inside the answer card, and the
//   leave-by time only on a permit holder's own line (audit F1);
// - "Your permit may allow more time under {{state}} rules..." when the sign
//   prints nothing for the driver's permit;
// - what the screen hands to the logging draft (gate answers, permit context).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { Jurisdiction, ParkingRules, PermitException, SavedPermit } from '../types'
import type { ResultAnswers } from '../lib/permit-answer'
import { permitsForParkingState } from '../lib/profile'
import ParkingResult from './ParkingResult'

vi.mock('../lib/feedback', () => ({ submitFeedback: vi.fn() }))

const PHOTO = 'data:image/jpeg;base64,' + btoa('scan-photo')
const MELBOURNE = { lat: -37.8136, lng: 144.9631 }

const ACCESSIBLE: SavedPermit = { id: 'p-acc', type: 'accessible', state: 'VIC', area: null, expires_on: null }
const RESIDENT: SavedPermit = { id: 'p-res', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: null }

const SAVE = 'Save & remind me'
const SAFEGUARD = 'The permit holder (me, or someone in the car with me) is getting out here, and the permit is displayed.'
const SAFEGUARD_NO = "Then the permit can't be used for this park. Don't park in the accessible bay."
const FOR_THIS_CAR = 'Is this permit for this car, and displayed or registered to it?'

function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P Mon-Fri 8am-6pm',
    observations: [{ scope: 'Whole sign', items: ['2P'] }],
    can_park_now: true,
    until: new Date(Date.now() + 2 * 3600_000).toISOString(),
    duration_minutes: 120,
    confidence: 'high',
    requires_ticket: false,
    payment_methods: null,
    requires_disabled_permit: false,
    is_permit_zone: false,
    permit_area: null,
    is_area_sign: false,
    permit_exception: [],
    recurring_restrictions: [],
    next_transition: null,
    clarification: null,
    ...over,
  }
}

function renderResult(
  result: ParkingRules,
  permits: SavedPermit[],
  parkingState: Jurisdiction | null = 'VIC',
): { onLogSession: ReturnType<typeof vi.fn<(a: ResultAnswers) => void>> } {
  const onLogSession = vi.fn<(a: ResultAnswers) => void>()
  render(
    <ParkingResult
      result={result}
      signPhoto={PHOTO}
      coords={MELBOURNE}
      onScanAnother={() => {}}
      onLogSession={onLogSession}
      onRetake={() => {}}
      permits={permits}
      parkingState={parkingState}
    />,
  )
  return { onLogSession }
}

const saveButton = () => screen.getByRole('button', { name: /save|confirm/i })

/** 'HH:MM' on a Melbourne clock, `ms` from now. */
function melbourneClock(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Australia/Melbourne',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(Date.now() + ms))
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

afterEach(() => cleanup())

describe('the accessible-permit gate', () => {
  it('asks the safeguard question with a saved accessible permit, and only "Yes" lets the driver save', () => {
    const { onLogSession } = renderResult(answer({ requires_disabled_permit: true }), [ACCESSIBLE])
    // The tick box is replaced by the question, which is in the answer card (audit F1).
    expect(screen.queryByText(i18n.t('result.permitRequired.ack'))).toBeNull()
    const card = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
    const question = within(card).getByRole('group', { name: SAFEGUARD })
    // The leave-by time only on the holder's own line, once.
    const until = within(card).getAllByText(/^Until /)
    expect(until).toHaveLength(1)
    expect(until[0].closest('div')?.textContent).toContain('With your permit')
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expect(screen.getByRole('alert').textContent).toBe(SAFEGUARD_NO)
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect(screen.queryByText(SAFEGUARD_NO)).toBeNull()
    const save = screen.getByRole('button', { name: SAVE })
    expect((save as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(save)

    expect(onLogSession).toHaveBeenCalledTimes(1)
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: null, accessible_permit: true },
      permit_context: {
        type: 'accessible',
        area: null,
        holder_present: true,
        sign_exception_applies: false,
        standard_until: expect.stringMatching(/Z$/),
        permit_until: null,
        note: null,
      },
      saved_answer: 'can_park',
    })
  })

  // The design audit's F28: the question was written for a carer ("The permit holder is in the car with me..."), so a
  // holder who drives couldn't answer it cleanly. It is asked from the holder's side now, with the same conditions.
  it("asks from the holder's side, for a holder who drives and a driver carrying the holder alike", () => {
    renderResult(answer({ requires_disabled_permit: true }), [ACCESSIBLE])
    const question = screen.getByRole('group', { name: SAFEGUARD })
    expect(question.querySelector('legend')!.textContent).toBe(i18n.t('result.permit.accessibleHolderQuestion'))
    expect(screen.queryByText(i18n.t('result.permit.accessibleQuestion'))).toBeNull()
  })

  // F28 too: "In Victoria the fine is $400 or more" showed in every state. Victoria's amount shows only where the
  // car is parked in Victoria for sure; anywhere else, or where the state isn't known, the risk without an amount.
  it("names Victoria's fine only in Victoria", () => {
    const VICTORIAN = i18n.t('result.permitRequired.copy')
    const NO_AMOUNT = i18n.t('result.permitRequired.copyNoAmount')
    expect(VICTORIAN).toContain('$400')
    expect(NO_AMOUNT).not.toMatch(/[0-9$]|Victoria/)
    for (const [state, line] of [
      ['VIC', VICTORIAN],
      ['NSW', NO_AMOUNT],
      ['QLD', NO_AMOUNT],
      [null, NO_AMOUNT],
    ] as const) {
      renderResult(answer({ requires_disabled_permit: true }), [], state)
      const card = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
      expect(within(card).getByText(line), String(state)).toBeTruthy()
      expect(within(card).queryByText(line === VICTORIAN ? NO_AMOUNT : VICTORIAN), String(state)).toBeNull()
      cleanup()
    }
  })

  it('keeps its tick box when no accessible permit is saved, and records no permit', () => {
    const { onLogSession } = renderResult(answer({ requires_disabled_permit: true }), [RESIDENT])
    expect(screen.queryByRole('group', { name: SAFEGUARD })).toBeNull()
    // No usable permit: the red line, and no leave-by time anywhere in the card.
    const card = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(card).queryByText(/Until/)).toBeNull()
    fireEvent.click(within(card).getByRole('checkbox', { name: i18n.t('result.permitRequired.ack') }))
    // The tick isn't a saved accessible permit: the red line stays, and is the answer saved.
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: null, accessible_permit: true },
      permit_context: null,
      saved_answer: 'dont_park',
    })
  })
})

describe('the permit-zone gate', () => {
  it('compares the saved area without ticking anything, then asks whether the permit is for this car', () => {
    const { onLogSession } = renderResult(answer({ is_permit_zone: true, permit_area: '25', until: null }), [RESIDENT])
    // The permit zone is the answer, with the area, and the area line and question are in the card.
    const card = screen.getByRole('region', { name: 'Permit Area 25 holders only' })
    expect(within(card).getByText('Your saved permit for Area 25 matches this zone.')).toBeTruthy()
    expect(within(card).getByText('Resident parking permit · Area 25')).toBeTruthy()
    // A match never answers for the driver.
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('checkbox')).toBeNull()

    const question = within(card).getByRole('group', { name: FOR_THIS_CAR })
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expect(screen.getByRole('alert').textContent).toBe(i18n.t('result.permit.forThisCarNo'))
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: {
        type: 'resident',
        area: 'Area 25',
        holder_present: null,
        sign_exception_applies: false,
        standard_until: null,
        permit_until: null,
        note: null,
      },
      saved_answer: 'can_park',
    })
  })

  it('says so when the saved permit is for another area, and keeps the zone\'s own tick box', () => {
    const { onLogSession } = renderResult(answer({ is_permit_zone: true, permit_area: '25' }), [
      { ...RESIDENT, area: 'Area 12' },
    ])
    // A permit for another area is no permit here: the red line, and no
    // leave-by time anywhere in the card, though the answer has one.
    const card = screen.getByRole('region', { name: 'Permit Area 25 holders only' })
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(card).queryByText(/Until/)).toBeNull()
    expect(within(card).getByText('Your saved permit is for Area 12. This zone is Permit Area 25.')).toBeTruthy()
    expect(screen.queryByText(/matches this zone/)).toBeNull()
    // The saved permit isn't offered: no "for this car" question to say yes to.
    expect(screen.queryByRole('group', { name: FOR_THIS_CAR })).toBeNull()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)

    // Only the driver's own tick for this zone passes the gate, and no permit is recorded.
    fireEvent.click(within(card).getByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) }))
    // The tick makes no holder while every saved zone permit is for another area: the red line stays.
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'dont_park',
    })
  })

  it('after "No" to a matched permit, offers the zone\'s own tick box for another valid permit, and records no permit', () => {
    const { onLogSession } = renderResult(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT])
    const ack = i18n.t('result.permitZone.ackWithArea', { area: '25' })
    const question = screen.getByRole('group', { name: FOR_THIS_CAR })
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expect(screen.getByRole('alert').textContent).toBe(i18n.t('result.permit.forThisCarNo'))

    // Never ticked for the driver: Save stays blocked until they tick it.
    const tick = screen.getByRole('checkbox', { name: ack }) as HTMLInputElement
    expect(tick.checked).toBe(false)
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(tick)
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false)

    // Back to "Yes": the matched permit passes on its own, and the tick box goes.
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect(screen.queryByRole('checkbox', { name: ack })).toBeNull()
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expect((screen.getByRole('checkbox', { name: ack }) as HTMLInputElement).checked).toBe(true)

    // The tick under No makes a holder whose line names no permit.
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'can_park',
    })
  })

  it('after "No" to a permit with no area, a tick given before the answer does not carry over', () => {
    const { onLogSession } = renderResult(answer({ is_permit_zone: true, permit_area: '25' }), [
      { ...RESIDENT, area: null },
    ])
    const ack = i18n.t('result.permitZone.ackWithArea', { area: '25' })
    fireEvent.click(screen.getByRole('checkbox', { name: ack }))
    const question = screen.getByRole('group', { name: FOR_THIS_CAR })
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))

    // One tick box only, below the answer, and unticked.
    const ticks = screen.getAllByRole('checkbox', { name: ack }) as HTMLInputElement[]
    expect(ticks).toHaveLength(1)
    expect(ticks[0].checked).toBe(false)
    expect(question.compareDocumentPosition(ticks[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(ticks[0])
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'can_park',
    })
  })

  it('asks for the zone tick as well when the saved permit has no area to compare', () => {
    const { onLogSession } = renderResult(answer({ is_permit_zone: true, permit_area: '25' }), [
      { ...RESIDENT, area: null },
    ])
    const tick = screen.getByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })
    const question = screen.getByRole('group', { name: FOR_THIS_CAR })

    // "Yes" alone says only that the permit is for this car: not enough.
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(tick)
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toMatchObject({
      gate_acks: { permit_zone: true },
      permit_context: { type: 'resident', area: null, holder_present: null },
    })
  })

  it('shows the area line in the zone even when the accessible gate takes the accessible permit', () => {
    renderResult(answer({ is_permit_zone: true, permit_area: '25', requires_disabled_permit: true }), [ACCESSIBLE, RESIDENT])
    expect(screen.getByRole('group', { name: SAFEGUARD })).toBeTruthy()
    expect(screen.getByText('Your saved permit for Area 25 matches this zone.')).toBeTruthy()
    // One permit per park: the zone keeps its tick box.
    expect(screen.getByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })).toBeTruthy()
  })

  // The review's R1-05. App hands the screen permitsForParkingState(usablePermits(profile), parkingState), so a
  // resident permit saved for another state never reaches it: the screen is then the one with no permit saved, and
  // the zone's tick decides. A permit saved with no state can't be compared, so it is still offered.
  it('a resident permit saved for another state is left out, so the zone tick decides as with none saved', () => {
    const zone = answer({ is_permit_zone: true, permit_area: '25' })
    const nsw: SavedPermit = { ...RESIDENT, id: 'p-res-nsw', state: 'NSW' }
    const { onLogSession } = renderResult(zone, permitsForParkingState([nsw], 'VIC'))
    const card = screen.getByRole('region', { name: i18n.t('result.answer.permitAreaOnly', { area: '25' }) })
    expect(screen.queryByText('Your saved permit for Area 25 matches this zone.')).toBeNull()
    expect(screen.queryByRole('group', { name: FOR_THIS_CAR })).toBeNull()
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(card).queryByText(/^Until /)).toBeNull()
    // The tick: a holder whose line names no permit, with the time on it.
    fireEvent.click(screen.getByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) }))
    const holderLine = within(card).getByText(/^Until /).closest('div')!
    expect(holderLine.textContent).toContain(i18n.t('result.permit.kicker'))
    expect(holderLine.textContent).not.toContain(i18n.t('prefs.permitType.resident'))
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'can_park',
    })
    cleanup()
    // In New South Wales the same permit is offered; saved with no state, it is offered in Victoria too.
    renderResult(zone, permitsForParkingState([nsw], 'NSW'), 'NSW')
    expect(screen.getByText('Your saved permit for Area 25 matches this zone.')).toBeTruthy()
    cleanup()
    renderResult(zone, permitsForParkingState([{ ...nsw, state: null }], 'VIC'))
    expect(screen.getByText('Your saved permit for Area 25 matches this zone.')).toBeTruthy()
  })
})

// At a permit zone whose sign excepts accessible permit holders, a driver with a saved accessible permit answered
// its question Yes in the "With your permit" card, and Save stayed locked behind the zone's tick box ("Yes, I hold a
// valid permit for Permit Area 25"): to save they had to tick a statement that wasn't true, and it was signed as
// gate_acks.permit_zone. The accessible answer already records itself (permit_context, signed as its commitment).
describe('a permit zone whose sign excepts accessible permit holders', () => {
  const EXCEPTED = (over: Partial<ParkingRules> = {}) =>
    answer({
      is_permit_zone: true,
      permit_area: '25',
      permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS EXCEPTED' }],
      ...over,
    })
  const zoneTick = () => screen.queryByRole('checkbox', { name: i18n.t('result.permitZone.ackWithArea', { area: '25' }) })
  const accessibleCard = () => screen.getByRole('region', { name: 'Accessible parking permit' })
  const answerIn = (where: HTMLElement, choice: 'Yes' | 'No') =>
    fireEvent.click(within(within(where).getByRole('group', { name: SAFEGUARD })).getByRole('radio', { name: choice }))

  it('Yes to the accessible question opens Save with no zone tick, and the signed gate answers make no permit zone claim', () => {
    const { onLogSession } = renderResult(EXCEPTED(), [ACCESSIBLE])
    expect(zoneTick()).not.toBeNull()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    answerIn(accessibleCard(), 'Yes')
    // Not needed now, so not shown: nobody ticks it only to save.
    expect(zoneTick()).toBeNull()
    const save = screen.getByRole('button', { name: SAVE }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: false, accessible_permit: null },
      permit_context: {
        type: 'accessible',
        area: null,
        holder_present: true,
        sign_exception_applies: true,
        standard_until: expect.stringMatching(/Z$/),
        permit_until: null,
        note: null,
      },
      // The answer card keeps the red line (next test): the exception's terms are the sign's words below.
      saved_answer: 'dont_park',
    })
  })

  it('the answer card stays on the red line: the time there is the zone permit holders\', the exception\'s terms the sign\'s', () => {
    renderResult(EXCEPTED(), [ACCESSIBLE])
    answerIn(accessibleCard(), 'Yes')
    const card = screen.getByRole('region', { name: 'Permit Area 25 holders only' })
    expect(within(card).getByText(i18n.t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(card).queryByText(/Until/)).toBeNull()
    expect(within(accessibleCard()).getByText('DISABLED PERMIT HOLDERS EXCEPTED')).toBeTruthy()
  })

  it('No brings the zone tick back, unticked and needed again', () => {
    const { onLogSession } = renderResult(EXCEPTED(), [ACCESSIBLE])
    answerIn(accessibleCard(), 'Yes')
    answerIn(accessibleCard(), 'No')
    const tick = zoneTick() as HTMLInputElement
    expect(tick.checked).toBe(false)
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(tick)
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'can_park',
    })
  })

  it('a zone tick the driver gave before the Yes stays, with its tick, and is saved as given', () => {
    const { onLogSession } = renderResult(EXCEPTED(), [ACCESSIBLE])
    fireEvent.click(zoneTick()!)
    answerIn(accessibleCard(), 'Yes')
    expect((zoneTick() as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0].gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
    // The zone's tick makes a holder (no zone permit is saved).
    expect(onLogSession.mock.calls[0][0].saved_answer).toBe('can_park')
  })

  it('every other permit zone still needs its tick', () => {
    // No accessible exception on the sign: the accessible permit has no question here at all.
    renderResult(answer({ is_permit_zone: true, permit_area: '25' }), [ACCESSIBLE])
    expect(screen.queryByRole('group', { name: SAFEGUARD })).toBeNull()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    expect(zoneTick()).not.toBeNull()
    cleanup()

    // The exception, but no saved accessible permit: nothing asks, and the zone's tick is needed.
    renderResult(EXCEPTED(), [{ ...RESIDENT, area: 'Area 12' }])
    expect(screen.queryByRole('group', { name: SAFEGUARD })).toBeNull()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
    expect(zoneTick()).not.toBeNull()
    cleanup()

    // An accessible bay in that zone: its gate asks the question in the answer card, and the zone keeps its tick
    // box (T4: one permit per park; the exception there may be the bay's own symbol).
    renderResult(EXCEPTED({ requires_disabled_permit: true }), [ACCESSIBLE])
    const card = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
    answerIn(card, 'Yes')
    expect(zoneTick()).not.toBeNull()
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('a permit exception printed on the sign', () => {
  const PRINTED: PermitException[] = [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS 4P' }]

  it('shows the permit answer apart from the standard answer, in the sign\'s own words', () => {
    renderResult(answer({ permit_exception: PRINTED }), [ACCESSIBLE])
    // The answer card is labelled with whom it answers for (audit F2: it said "Standard answer").
    const answerCard = screen.getByRole('region', { name: i18n.t('result.canPark') })
    expect(within(answerCard).getByText('Without a permit')).toBeTruthy()
    expect(screen.queryByText('Standard answer')).toBeNull()
    const card = screen.getByRole('region', { name: 'Accessible parking permit' })
    expect(within(card).getByText('With your permit')).toBeTruthy()
    expect(within(card).getByText('DISABLED PERMIT HOLDERS 4P')).toBeTruthy()
    // The answer for anyone without a permit is unchanged, and no "may allow more time" line.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(i18n.t('result.canPark'))
    expect(screen.queryByText(/may allow more time/)).toBeNull()
    // No gate here: the standard answer allows parking, so Save is open.
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('records no permit until the driver says yes in the card', () => {
    const { onLogSession } = renderResult(answer({ permit_exception: PRINTED }), [ACCESSIBLE])
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0].permit_context).toBeNull()
  })

  it('"No" says only the standard answer applies, and records no permit', () => {
    const { onLogSession } = renderResult(answer({ permit_exception: PRINTED }), [ACCESSIBLE])
    const card = screen.getByRole('region', { name: 'Accessible parking permit' })
    fireEvent.click(within(within(card).getByRole('group', { name: SAFEGUARD })).getByRole('radio', { name: 'No' }))
    expect(within(card).getByRole('alert').textContent).toBe(i18n.t('result.permit.noStandardApplies'))
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    expect(onLogSession.mock.calls[0][0].permit_context).toBeNull()
  })

  it('takes a later permit time the driver reads off the sign', () => {
    const { onLogSession } = renderResult(answer({ permit_exception: PRINTED }), [ACCESSIBLE])
    const card = screen.getByRole('region', { name: 'Accessible parking permit' })
    // Only once the driver says the permit is in use.
    expect(within(card).queryByLabelText(i18n.t('result.permit.timeLabel'))).toBeNull()
    fireEvent.click(within(card).getByRole('radio', { name: 'Yes' }))

    const input = within(card).getByLabelText(i18n.t('result.permit.timeLabel')) as HTMLInputElement
    const fourHours = melbourneClock(4 * 3600_000)
    fireEvent.change(input, { target: { value: fourHours } })
    expect(within(card).getByRole('status').textContent).toMatch(/^Your reminders will count down to /)

    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    const pc = onLogSession.mock.calls[0][0].permit_context!
    expect(pc).toMatchObject({ type: 'accessible', holder_present: true, sign_exception_applies: true })
    // About four hours from now (the typed time has no seconds).
    const ahead = Date.parse(pc.permit_until!) - Date.now()
    expect(ahead).toBeGreaterThan(4 * 3600_000 - 61_000)
    expect(ahead).toBeLessThanOrEqual(4 * 3600_000)
  })

  it("quotes a printed exception for the driver's other permit while the accessible gate asks about the accessible one", () => {
    const resident5 = { ...RESIDENT, area: 'Area 5' }
    renderResult(
      answer({
        requires_disabled_permit: true,
        permit_exception: [{ applies: true, permit_type: 'resident', text: 'PERMIT HOLDERS EXCEPTED AREA 5' }],
      }),
      [ACCESSIBLE, resident5],
    )
    // The accessible bay is the answer, and its question is in the answer card.
    const answerCard = screen.getByRole('region', { name: i18n.t('result.answer.accessibleOnly') })
    expect(within(answerCard).getByRole('group', { name: SAFEGUARD })).toBeTruthy()
    const card = screen.getByRole('region', { name: 'Resident parking permit' })
    expect(within(card).getByText('PERMIT HOLDERS EXCEPTED AREA 5')).toBeTruthy()
    // That card asks nothing: the park uses one permit, asked in the gate.
    expect(within(card).queryByRole('group')).toBeNull()
    // Two answers, each labelled with whom it is for (audit F2), in place of "Standard answer".
    expect(screen.queryByText('Standard answer')).toBeNull()
    expect(within(answerCard).getByText('Without a permit')).toBeTruthy()
    expect(within(answerCard).getByText(i18n.t('result.cantPark'))).toBeTruthy()
    expect(within(answerCard).getByText('With your permit')).toBeTruthy()
    expect(within(answerCard).getByText(i18n.t('result.canPark'))).toBeTruthy()
  })

  it('ignores a permit time that is not later than the standard limit', () => {
    const { onLogSession } = renderResult(answer({ permit_exception: PRINTED }), [ACCESSIBLE])
    const card = screen.getByRole('region', { name: 'Accessible parking permit' })
    fireEvent.click(within(card).getByRole('radio', { name: 'Yes' }))
    fireEvent.change(within(card).getByLabelText(i18n.t('result.permit.timeLabel')), {
      target: { value: melbourneClock(3600_000) },
    })
    expect(within(card).getByRole('status').textContent).toBe(i18n.t('result.permit.timeNotLater'))
    fireEvent.click(screen.getByRole('button', { name: SAVE }))
    const pc = onLogSession.mock.calls[0][0].permit_context!
    expect(pc.sign_exception_applies).toBe(true)
    expect(pc.permit_until).toBeNull()
  })
})

describe('"Your permit may allow more time under {{state}} rules"', () => {
  it('shows the spec wording with the state where the car is parked', () => {
    renderResult(answer(), [RESIDENT], 'VIC')
    expect(
      screen.getByText(
        "Your permit may allow more time under Victoria rules. ParkProof doesn't calculate that. Check the conditions on your permit or with your council.",
      ),
    ).toBeTruthy()
  })

  it("never guesses the state when the place doesn't show it", () => {
    renderResult(answer(), [ACCESSIBLE], null)
    expect(screen.getByText(i18n.t('result.permit.mayAllowMoreNoState'))).toBeTruthy()
    expect(screen.queryByText(/under Victoria rules/)).toBeNull()
  })

  it("doesn't show without a saved permit", () => {
    renderResult(answer(), [])
    expect(screen.queryByText(/may allow more time/)).toBeNull()
    expect(screen.queryByText('Without a permit')).toBeNull()
    expect(screen.queryByText('Standard answer')).toBeNull()
  })
})

it('hands the pay gate answer to the draft', () => {
  const { onLogSession } = renderResult(answer({ requires_ticket: true, payment_methods: ['meter'] }), [])
  fireEvent.click(screen.getByRole('checkbox', { name: i18n.t('result.payRequired.ack') }))
  fireEvent.click(screen.getByRole('button', { name: SAVE }))
  expect(onLogSession.mock.calls[0][0]).toEqual({
    gate_acks: { meter_ticket: true, permit_zone: null, accessible_permit: null },
    permit_context: null,
    saved_answer: 'can_park',
  })
})
