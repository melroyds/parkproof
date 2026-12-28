// @vitest-environment happy-dom
//
// The answer card (design audit F1, F2 and F6), one row of the audit plan's
// state table at a time, as the driver sees it:
// - the headline names the answer: "Don't park here", "You can park here",
//   "You can probably park here", or the condition parking depends on now
//   ("Accessible permit holders only", "Permit Area 25 holders only",
//   "Permit holders only", "You can park if you pay");
// - in a permit condition, a driver with a usable saved permit gets two
//   labelled answers ("Without a permit", "With your permit") and sees the
//   time only on the second; one without gets the red line and no time or
//   countdown anywhere in the card;
// - an unsure answer says why and asks the driver to check the sign;
// - each condition's question or tick box is inside the card, the old gate
//   cards below the photo are gone, and Save waits on the same answers as
//   before;
// - the headline's description is the lines under it, and the card is a
//   region named by the headline;
// - a workday stop gets the same card.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../lib/i18n'
import type { ParkingRules, PermitException, SavedPermit } from '../types'
import type { ResultAnswers } from '../lib/permit-answer'
import ParkingResult from './ParkingResult'

vi.mock('../lib/feedback', () => ({ submitFeedback: vi.fn() }))

const PHOTO = 'data:image/jpeg;base64,' + btoa('scan-photo')
const MELBOURNE = { lat: -37.8136, lng: 144.9631 }
const ACCESSIBLE: SavedPermit = { id: 'p-acc', type: 'accessible', state: 'VIC', area: null, expires_on: null }
const RESIDENT_25: SavedPermit = { id: 'p-res', type: 'resident', state: 'VIC', area: 'Area 25', expires_on: null }
const RESIDENT_12: SavedPermit = { ...RESIDENT_25, id: 'p-res-12', area: 'Area 12' }

const t = (key: string, vars?: Record<string, string>) => i18n.t(key, vars)

/** A readable 2P sign: parking allowed for the next 90 minutes. */
function answer(over: Partial<ParkingRules> = {}): ParkingRules {
  return {
    sign_status: 'readable',
    sign_issues: [],
    rules: '2P',
    observations: [{ scope: 'Whole sign', items: ['2P'] }],
    can_park_now: true,
    until: new Date(Date.now() + 90 * 60_000).toISOString(),
    duration_minutes: 90,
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

function show(result: ParkingRules, permits: SavedPermit[] = [], extra: { workday?: boolean } = {}) {
  const onLogSession = vi.fn<(a: ResultAnswers) => void>()
  render(
    <ParkingResult
      result={result}
      signPhoto={PHOTO}
      coords={MELBOURNE}
      onScanAnother={extra.workday ? undefined : vi.fn()}
      onBack={extra.workday ? vi.fn() : undefined}
      onLogSession={onLogSession}
      onRetake={vi.fn()}
      permits={permits}
      parkingState="VIC"
    />,
  )
  return { onLogSession }
}

/** The answer card: a region named by its headline. */
const card = (headline: string) => screen.getByRole('region', { name: headline })
const headline = () => screen.getByRole('heading', { level: 1 })
/** The lines the headline is described by (aria-describedby), or null. */
const description = () => {
  const id = headline().getAttribute('aria-describedby')
  return id ? document.getElementById(id) : null
}
const save = () => screen.getByRole('button', { name: /save|confirm/i }) as HTMLButtonElement
/** A countdown ("1h 29m left", "45 min left"). */
const COUNTDOWN = /\bleft$|Move now/

beforeAll(async () => {
  await i18n.changeLanguage('en')
})
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('row 1: stop', () => {
  it('"Don\'t park here" in red, nothing under it, no gate, and Log it anyway', () => {
    show(answer({ can_park_now: false, until: null, requires_disabled_permit: true, is_permit_zone: true, requires_ticket: true }))
    const c = card(t('result.cantPark'))
    expect(headline().className).toContain('text-red-700')
    expect(headline().getAttribute('aria-describedby')).toBeNull()
    expect(within(c).queryByRole('checkbox')).toBeNull()
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(screen.getByRole('button', { name: t('result.cantParkOverrideCta') })).toBeTruthy()
  })

  it('"Without a permit" above it when the sign prints an exception for a saved permit', () => {
    const exception: PermitException = { applies: true, permit_type: 'resident', text: 'PERMIT HOLDERS EXCEPTED' }
    show(answer({ can_park_now: false, until: null, permit_exception: [exception] }), [RESIDENT_25])
    const c = card(t('result.cantPark'))
    expect(within(c).getByText(t('result.answer.withoutPermit'))).toBeTruthy()
  })
})

describe('row 2: an accessible bay, with a saved accessible permit', () => {
  it('two labelled answers, the time only on the holder line, and the holder question in the card', () => {
    const { onLogSession } = show(answer({ requires_disabled_permit: true }), [ACCESSIBLE])
    const c = card(t('result.answer.accessibleOnly'))
    expect(headline().textContent).toBe(t('result.answer.accessibleOnly'))
    const lines = description()!
    expect(c.contains(lines)).toBe(true)
    // "Without a permit: Don't park here", then "With your permit, Accessible parking permit: You can park here".
    const groups = lines.querySelectorAll('dl > div')
    expect(groups).toHaveLength(2)
    expect(groups[0].textContent).toBe(t('result.answer.withoutPermit') + t('result.cantPark'))
    expect(groups[1].textContent).toContain(t('result.permit.kicker') + t('prefs.permitType.accessible') + t('result.canPark'))
    // The time, and its countdown, on the holder's line only: no pill.
    expect(within(groups[1] as HTMLElement).getByText(/^Until /)).toBeTruthy()
    expect(within(groups[1] as HTMLElement).getByText(COUNTDOWN)).toBeTruthy()
    expect(within(c).getAllByText(/^Until /)).toHaveLength(1)
    expect(within(groups[0] as HTMLElement).queryByText(COUNTDOWN)).toBeNull()
    // The block: the copy, then the question, in the card. The headline says it, so no kicker or heading of its own.
    expect(within(c).getByText(t('result.permitRequired.copy'))).toBeTruthy()
    expect(within(c).queryByText(t('result.permitRequired.kicker'))).toBeNull()
    expect(within(c).queryByText(t('result.permitRequired.header'))).toBeNull()
    const question = within(c).getByRole('group', { name: t('result.permit.accessibleHolderQuestion') })
    expect(save().disabled).toBe(true)
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0].gate_acks).toEqual({ meter_ticket: null, permit_zone: null, accessible_permit: true })
  })

  it('with pay too, the holder line says "You can park if you pay", and the pay block keeps its heading', () => {
    show(answer({ requires_disabled_permit: true, requires_ticket: true, payment_methods: ['meter'] }), [ACCESSIBLE])
    const c = card(t('result.answer.accessibleOnly'))
    expect(description()!.querySelectorAll('dl > div')[1].textContent).toContain(t('result.answer.payToPark'))
    expect(within(c).getByText(t('result.payRequired.kicker'))).toBeTruthy()
    expect(within(c).getByRole('heading', { level: 3, name: t('result.payRequired.header') })).toBeTruthy()
    expect(within(c).getByRole('checkbox', { name: t('result.payRequired.ack') })).toBeTruthy()
  })
})

describe('row 3: an accessible bay, no usable accessible permit', () => {
  it('the red line, no time or countdown anywhere in the card, and the tick box in the card', () => {
    const { onLogSession } = show(answer({ requires_disabled_permit: true }), [RESIDENT_25])
    const c = card(t('result.answer.accessibleOnly'))
    expect(description()!.textContent).toBe(t('result.answer.noPermitDontPark'))
    expect(within(c).getByText(t('result.answer.noPermitDontPark')).className).toContain('text-red-700')
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(within(c).queryByText(COUNTDOWN)).toBeNull()
    expect(within(c).queryByText(t('result.permit.kicker'))).toBeNull()
    const tick = within(c).getByRole('checkbox', { name: t('result.permitRequired.ack') })
    expect(save().disabled).toBe(true)
    fireEvent.click(tick)
    // The tick isn't a saved accessible permit: the card still says "Don't park here without a permit."
    expect(description()!.textContent).toBe(t('result.answer.noPermitDontPark'))
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: null, accessible_permit: true },
      permit_context: null,
      saved_answer: 'dont_park',
    })
  })
})

describe('row 4: a permit zone, with a usable saved permit', () => {
  it('the area in the headline, the permit and its area on the holder line, the time there only, the question in the card', () => {
    const { onLogSession } = show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_25])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(headline().textContent).toBe('Permit Area 25 holders only')
    const groups = description()!.querySelectorAll('dl > div')
    expect(groups[0].textContent).toBe(t('result.answer.withoutPermit') + t('result.cantPark'))
    expect(within(groups[1] as HTMLElement).getByText(`${t('prefs.permitType.resident')} · Area 25`)).toBeTruthy()
    expect(within(c).getAllByText(/^Until /)).toHaveLength(1)
    expect(within(groups[1] as HTMLElement).getByText(/^Until /)).toBeTruthy()
    // The zone's block: its copy (no kicker, no heading), the area match, and the question; the areas match, so no tick box.
    expect(within(c).getByText(t('result.permitZone.copyWithArea', { area: '25' }))).toBeTruthy()
    expect(within(c).queryByText(t('result.permitZone.kicker'))).toBeNull()
    expect(within(c).queryByRole('heading', { level: 3 })).toBeNull()
    expect(within(c).getByText(t('result.permit.areaMatch', { area: 'Area 25' }))).toBeTruthy()
    expect(within(c).queryByRole('checkbox')).toBeNull()
    const question = within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })
    expect(save().disabled).toBe(true)
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0].gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
  })

  it('with no time in the answer, no time on the holder line either', () => {
    show(answer({ is_permit_zone: true, permit_area: '25', until: null, duration_minutes: null }), [RESIDENT_25])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(within(c).queryByText(COUNTDOWN)).toBeNull()
  })
})

describe('row 5: a permit zone, no usable permit', () => {
  it('no saved permit: "Permit holders only", the red line, no time though the answer has one, the tick box in the card', () => {
    const { onLogSession } = show(
      answer({ is_permit_zone: true, next_transition: { when: new Date(Date.now() + 90 * 60_000).toISOString(), change: 'Permit zone ends' } }),
    )
    const c = card(t('result.answer.permitHoldersOnly'))
    expect(description()!.textContent).toBe(t('result.answer.noPermitDontPark'))
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(within(c).queryByText(COUNTDOWN)).toBeNull()
    // The heads-up below the card still says when the zone ends.
    expect(screen.getByText('Permit zone ends')).toBeTruthy()
    const tick = within(c).getByRole('checkbox', { name: t('result.permitZone.ack') })
    expect(save().disabled).toBe(true)
    expect(save().textContent).toBe(t('result.logCtaBlockedPermitZone'))
    fireEvent.click(tick)
    fireEvent.click(save())
    // The tick made a holder (no zone permit is saved): the card said "You can park here" with the permit.
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'can_park',
    })
  })

  it('a saved permit for another area: the mismatch line and the tick box, still no time', () => {
    show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_12])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(within(c).getByText(t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(c).getByText(t('result.permit.areaMismatch', { area: 'Area 12', zone: '25' }))).toBeTruthy()
    expect(within(c).getByRole('checkbox', { name: t('result.permitZone.ackWithArea', { area: '25' }) })).toBeTruthy()
    expect(within(c).queryByText(/Until/)).toBeNull()
  })
})

describe('an accessible bay in a permit zone', () => {
  it('the accessible bay is the headline; the zone keeps its kicker and heading, and its own tick box', () => {
    show(answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }), [ACCESSIBLE, RESIDENT_25])
    const c = card(t('result.answer.accessibleOnly'))
    expect(within(c).getByRole('group', { name: t('result.permit.accessibleHolderQuestion') })).toBeTruthy()
    expect(within(c).getByText(t('result.permitZone.kicker'))).toBeTruthy()
    expect(within(c).getByRole('heading', { level: 3, name: t('result.permitZone.headerWithArea', { area: '25' }) })).toBeTruthy()
    expect(within(c).getByText(t('result.permit.areaMatch', { area: 'Area 25' }))).toBeTruthy()
    // One permit per park: the zone keeps its tick box.
    expect(within(c).getByRole('checkbox', { name: t('result.permitZone.ackWithArea', { area: '25' }) })).toBeTruthy()
  })

  // The review's R1-03: the holder line said "You can park here" with the time on the accessible permit alone, while
  // the zone's block in the same card still said the driver may park only with a valid permit for Permit Area 25 and
  // Save waited on it. The holder line now waits for the zone's tick; what Save hands on is unchanged.
  it("the red line until the zone's tick, then the accessible holder's line with the time; Save needs both answers", () => {
    const { onLogSession } = show(answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25' }), [ACCESSIBLE])
    const c = card(t('result.answer.accessibleOnly'))
    const zoneTick = within(c).getByRole('checkbox', { name: t('result.permitZone.ackWithArea', { area: '25' }) })
    const redLineShown = () => {
      expect(description()!.textContent).toBe(t('result.answer.noPermitDontPark'))
      expect(within(c).queryByText(/Until/)).toBeNull()
      expect(within(c).queryByText(COUNTDOWN)).toBeNull()
      expect(within(c).queryByText(t('result.permit.kicker'))).toBeNull()
    }
    // Before any answer, and the zone's block says only with a valid permit for the zone.
    redLineShown()
    expect(within(c).getByText(t('result.permitZone.copyWithArea', { area: '25' }))).toBeTruthy()
    // The accessible Yes alone: still the red line, and Save still waits on the zone.
    const question = within(c).getByRole('group', { name: t('result.permit.accessibleHolderQuestion') })
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    redLineShown()
    expect(save().disabled).toBe(true)
    expect(save().textContent).toBe(t('result.logCtaBlockedPermitZone'))
    // The zone's tick: the holder's line, naming the accessible permit, with the time and its countdown on it.
    fireEvent.click(zoneTick)
    const groups = description()!.querySelectorAll('dl > div')
    expect(groups).toHaveLength(2)
    expect(groups[0].textContent).toBe(t('result.answer.withoutPermit') + t('result.cantPark'))
    expect(groups[1].textContent).toContain(t('result.permit.kicker') + t('prefs.permitType.accessible') + t('result.canPark'))
    expect(within(groups[1] as HTMLElement).getByText(/^Until /)).toBeTruthy()
    expect(within(groups[1] as HTMLElement).getByText(COUNTDOWN)).toBeTruthy()
    // Taking the tick back brings the red line back.
    fireEvent.click(zoneTick)
    redLineShown()
    fireEvent.click(zoneTick)
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    const handed = onLogSession.mock.calls[0][0]
    expect(handed.gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: true })
    expect(handed.saved_answer).toBe('can_park')
    expect(handed.permit_context).toMatchObject({ type: 'accessible', holder_present: true })
  })
})

describe('row 6: pay only', () => {
  it('"You can park if you pay", the time pill, and the pay block in the card', () => {
    const { onLogSession } = show(answer({ requires_ticket: true, payment_methods: ['paystay', 'meter'] }))
    const c = card(t('result.answer.payToPark'))
    const pill = within(c).getByText(/^Until /)
    expect(pill.className).toContain('rounded-full')
    expect(pill.className).not.toContain('decoration-dashed')
    expect(within(c).getByText(COUNTDOWN)).toBeTruthy()
    expect(within(c).getByText(t('result.payRequired.copy'))).toBeTruthy()
    expect(within(c).queryByText(t('result.payRequired.kicker'))).toBeNull()
    expect(within(c).getByRole('link', { name: t('result.payRequired.openPaystay') })).toBeTruthy()
    expect(save().textContent).toBe(t('result.logCtaBlocked'))
    fireEvent.click(within(c).getByRole('checkbox', { name: t('result.payRequired.ack') }))
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0].gate_acks).toEqual({ meter_ticket: true, permit_zone: null, accessible_permit: null })
  })
})

describe('row 7: unsure', () => {
  it('partly obscured, with a time: "Probably until" on a dashed line, why, and check the end time', () => {
    show(answer({ sign_status: 'partially_obscured', sign_issues: ['Faded'], confidence: 'medium' }))
    const c = card(t('result.answer.probably'))
    const pill = within(c).getByText(/^Probably until /)
    expect(pill.className).toContain('decoration-dashed')
    expect(within(c).getByText(COUNTDOWN)).toBeTruthy()
    const lines = description()!
    expect(lines.textContent).toContain(t('unclearSign.obscuredTitle'))
    expect(lines.textContent).toContain(t('result.answer.checkEndTime'))
    expect(lines.textContent).not.toContain(t('result.answer.checkSign'))
    expect(headline().className).toContain('text-ink-900')
    // Save is open, as before.
    expect(save().disabled).toBe(false)
  })

  it('readable but low confidence, no time: the reason, and check the sign', () => {
    show(answer({ confidence: 'low', until: null }))
    card(t('result.answer.probably'))
    expect(description()!.textContent).toBe(t('result.answer.reasonLowConfidence') + t('result.answer.checkSign'))
    expect(screen.queryByText(/until/i)).toBeNull()
  })

  it('medium confidence on a readable sign is a plain go', () => {
    show(answer({ confidence: 'medium' }))
    expect(headline().textContent).toBe(t('result.canPark'))
  })
})

describe('row 8: go', () => {
  it('"You can park here" with the time pill and its countdown, read with the headline', () => {
    show(answer())
    const c = card(t('result.canPark'))
    const pill = within(c).getByText(/^Until /)
    expect(description()!.contains(pill)).toBe(true)
    expect(within(c).getByText(COUNTDOWN)).toBeTruthy()
    expect(within(c).queryByText(t('result.answer.checkSign'))).toBeNull()
    expect(save().disabled).toBe(false)
  })

  it('"Without a permit" above it when the sign prints an exception for a saved permit', () => {
    show(answer({ permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED 4P' }] }), [ACCESSIBLE])
    expect(within(card(t('result.canPark'))).getByText(t('result.answer.withoutPermit'))).toBeTruthy()
  })
})

describe('row 9: a condition with an unsure reason', () => {
  it('a permit zone without a permit: the red line, then why and check the sign, still no time', () => {
    show(answer({ is_permit_zone: true, sign_status: 'contradictory' }))
    const c = card(t('result.answer.permitHoldersOnly'))
    expect(description()!.textContent).toBe(
      t('result.answer.noPermitDontPark') + t('unclearSign.contradictoryTitle') + t('result.answer.checkSign'),
    )
    expect(within(c).queryByText(/Until/)).toBeNull()
  })

  it('pay only and unsure: the pill becomes "Probably until"', () => {
    show(answer({ requires_ticket: true, confidence: 'low' }))
    const c = card(t('result.answer.payToPark'))
    expect(within(c).getByText(/^Probably until /).className).toContain('decoration-dashed')
    expect(description()!.textContent).toContain(t('result.answer.checkEndTime'))
  })
})

describe('the rest of the screen', () => {
  it('every gate answer is inside the card: no tick box or question below it', () => {
    show(answer({ requires_disabled_permit: true, is_permit_zone: true, permit_area: '25', requires_ticket: true }))
    const c = card(t('result.answer.accessibleOnly'))
    const ticks = screen.getAllByRole('checkbox')
    expect(ticks).toHaveLength(3)
    for (const tick of ticks) expect(c.contains(tick)).toBe(true)
    // Save waits on all three, as before.
    expect(save().disabled).toBe(true)
    for (const tick of ticks) fireEvent.click(tick)
    expect(save().disabled).toBe(false)
  })

  it('a workday stop gets the same card (Back, no Scan another)', () => {
    show(answer({ is_permit_zone: true }), [], { workday: true })
    expect(card(t('result.answer.permitHoldersOnly'))).toBeTruthy()
    expect(screen.getByRole('button', { name: t('common.back') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('result.scanAnother') })).toBeNull()
  })

  it('the headline takes focus when the screen opens', () => {
    show(answer({ is_permit_zone: true }))
    expect(document.activeElement).toBe(headline())
  })
})

// From the reviews of December 2026: who the card tells "With your permit:
// You can park here", and what may follow it.
describe('who the card tells "With your permit: You can park here"', () => {
  const RESIDENT_NO_AREA: SavedPermit = { ...RESIDENT_25, id: 'p-res-x', area: null }
  const BUSINESS_25: SavedPermit = { id: 'p-bus', type: 'business', state: 'VIC', area: 'Zone 25', expires_on: null }
  const mayAllowMore = () => screen.queryByText(/^Your permit may allow more time/)

  /** The card's red line in place of the two labelled answers: no "You can park here", no time. */
  function expectRedLine(c: HTMLElement) {
    expect(within(c).getByText(t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(c).queryByText(t('result.permit.kicker'))).toBeNull()
    expect(within(c).queryByText(t('result.canPark'))).toBeNull()
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(within(c).queryByText(COUNTDOWN)).toBeNull()
  }

  // The UI review's must-2: the holder line stayed after No.
  it('No at a permit zone turns the labelled answers into the red line, and Yes brings them back', () => {
    show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_25])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    const question = within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })
    expect(within(c).getByText(t('result.canPark'))).toBeTruthy()
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expectRedLine(c)
    expect(description()!.textContent).toBe(t('result.answer.noPermitDontPark'))
    expect(within(question).getByRole('alert').textContent).toBe(t('result.permit.forThisCarNo'))
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect(within(c).getByText(t('result.canPark'))).toBeTruthy()
    expect(within(c).getAllByText(/^Until /)).toHaveLength(1)
  })

  it('No at an accessible bay does the same', () => {
    show(answer({ requires_disabled_permit: true }), [ACCESSIBLE])
    const c = card(t('result.answer.accessibleOnly'))
    const question = within(c).getByRole('group', { name: t('result.permit.accessibleHolderQuestion') })
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expectRedLine(c)
    expect(within(question).getByRole('alert').textContent).toBe(t('result.permit.accessibleNo'))
  })

  // The code review's R3: a permit saved with no area was told it may park at Permit Area 25. Until its driver
  // ticks the zone's box (the owner's rule, tested below), it still isn't: Yes to its question says only that the
  // permit is for this car.
  it('a resident permit saved with no area, at Permit Area 25: the red line until the zone is ticked, and the zone still asks', () => {
    const { onLogSession } = show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_NO_AREA])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expectRedLine(c)
    // No "may allow more time" under a card that says not to park without a permit.
    expect(mayAllowMore()).toBeNull()
    // The gate is as it was: the tick box for Area 25 and the permit's question, both needed.
    const tick = within(c).getByRole('checkbox', { name: t('result.permitZone.ackWithArea', { area: '25' }) })
    const question = within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expectRedLine(c)
    expect(save().disabled).toBe(true)
    fireEvent.click(tick)
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0].gate_acks).toEqual({ meter_ticket: null, permit_zone: true, accessible_permit: null })
    expect(onLogSession.mock.calls[0][0].permit_context?.type).toBe('resident')
  })

  it('a zone that names no area, with a saved permit for Zone 25: nothing to compare, so the red line', () => {
    show(answer({ is_permit_zone: true }), [BUSINESS_25])
    expectRedLine(card(t('result.answer.permitHoldersOnly')))
  })

  // The delta review's D1: Permit Area 25 until 4:30 pm, then a tow-away clearway. The prompt asks for the
  // clearway's start as until and the window's end as the heads-up, both 4:30 pm here. Dropping the time when
  // the two match told a holder "You can park here" with no time, and with the heads-up more than three hours
  // away (the banner shows only up to 180 minutes), no time anywhere on the screen.
  it("a holder's line keeps its time when it is also the reading's heads-up: it may be a clearway's start", () => {
    for (const minutes of [170, 185]) {
      const clearway = new Date(Date.now() + minutes * 60_000).toISOString()
      show(
        answer({
          is_permit_zone: true,
          permit_area: '25',
          rules: 'Permit Zone Area 25 Mon-Fri 8am-4:30pm; Clearway 4:30pm-6:30pm Mon-Fri, Tow Away Area',
          until: clearway,
          duration_minutes: minutes,
          next_transition: { when: clearway, change: 'Clearway starts, tow-away area' },
        }),
        [RESIDENT_25],
      )
      const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
      const holder = c.querySelectorAll('dl > div')[1] as HTMLElement
      expect(within(holder).getByText(t('result.canPark'))).toBeTruthy()
      expect(within(holder).getAllByText(/^Until /), `${minutes} min`).toHaveLength(1)
      expect(within(holder).getByText(COUNTDOWN)).toBeTruthy()
      // No permit gives more time at a clearway (showsMayAllowMore), so nothing says it may.
      expect(mayAllowMore()).toBeNull()
      cleanup()
    }
  })

  // The code review's R4: "may allow more time" under "Don't park here without a permit."
  it('"Your permit may allow more time" never follows the red line', () => {
    show(answer({ is_permit_zone: true }), [ACCESSIBLE])
    expect(within(card(t('result.answer.permitHoldersOnly'))).getByText(t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(mayAllowMore()).toBeNull()
    cleanup()
    show(answer({ requires_disabled_permit: true }), [RESIDENT_12])
    expect(within(card(t('result.answer.accessibleOnly'))).getByText(t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(mayAllowMore()).toBeNull()
  })

  // The delta review's UI-S1: under the red line, "WITH YOUR PERMIT · Resident parking permit · The sign prints
  // an exception for this permit: PERMIT ZONE AREA 25 AT ALL TIMES" stayed, after No and for a permit saved with
  // no area. Only a card that asks the permit's own question stays under that line.
  it('"With your permit" and the sign\'s exception never follow the red line, unless that card asks the question', () => {
    const zoneExcepted = (over: Partial<ParkingRules> = {}) =>
      answer({
        is_permit_zone: true,
        permit_area: '25',
        permit_exception: [{ applies: true, permit_type: 'resident', text: 'PERMIT ZONE AREA 25 AT ALL TIMES' }],
        ...over,
      })
    const residentCard = () => screen.queryByRole('region', { name: t('prefs.permitType.resident') })
    show(zoneExcepted(), [RESIDENT_25])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    const question = within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })
    expect(residentCard()).not.toBeNull()
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expectRedLine(c)
    expect(residentCard()).toBeNull()
    expect(screen.queryByText(t('result.permit.signPrints'))).toBeNull()
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expect(residentCard()).not.toBeNull()
    cleanup()

    // A resident permit saved with no area: the card couldn't check it, so the red line, and no card under it.
    show(zoneExcepted(), [RESIDENT_NO_AREA])
    expectRedLine(card(t('result.answer.permitAreaOnly', { area: '25' })))
    expect(residentCard()).toBeNull()
    cleanup()

    // A permit zone that excepts accessible permits: no gate asks about the accessible permit, so its card asks,
    // under the red line too, and stays after No with the answer to No.
    show(zoneExcepted({ permit_exception: [{ applies: true, permit_type: 'accessible', text: 'DISABLED PERMIT HOLDERS EXCEPTED' }] }), [ACCESSIBLE])
    expectRedLine(card(t('result.answer.permitAreaOnly', { area: '25' })))
    const accessibleCard = screen.getByRole('region', { name: t('prefs.permitType.accessible') })
    const asks = within(accessibleCard).getByRole('group', { name: t('result.permit.accessibleHolderQuestion') })
    fireEvent.click(within(asks).getByRole('radio', { name: 'No' }))
    expect(screen.getByRole('region', { name: t('prefs.permitType.accessible') })).toBe(accessibleCard)
    expect(within(asks).getByRole('alert').textContent).toBe(t('result.permit.noStandardApplies'))
  })

  it('a holder keeps it, until they answer No', () => {
    show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_25])
    expect(mayAllowMore()).not.toBeNull()
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    fireEvent.click(within(within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })).getByRole('radio', { name: 'No' }))
    expect(mayAllowMore()).toBeNull()
  })
})

// The owner's rule after the fourth review (R4-UI-2): the zone's tick box ("Yes, I hold a valid permit for Permit
// Area 25") is the driver's own statement that they hold a valid permit for the zone. Where the app can't check the
// area itself (the saved permit names none, the sign's area wasn't read, or no zone permit is saved), the tick makes
// them a holder, with the holder's answer and time, exactly as a matched area does. Before, a resident permit saved
// with no area stayed on "Don't park here without a permit." after the tick, with no time on the screen at all
// when the heads-up was more than three hours out: only the reminder screen showed it, after Save. Where every saved
// zone permit is for another area, the tick changes nothing. What is signed stays what the driver ticked and said.
describe("the zone's tick box, where the app can't check the area", () => {
  const RESIDENT_NO_AREA: SavedPermit = { ...RESIDENT_25, id: 'p-res-x', area: null }
  const mayAllowMore = () => screen.queryByText(/^Your permit may allow more time/)
  const zoneTick = (c: HTMLElement, area: string | null = '25') =>
    within(c).getByRole('checkbox', {
      name: area ? t('result.permitZone.ackWithArea', { area }) : t('result.permitZone.ack'),
    }) as HTMLInputElement

  /** A clearway four hours out: until is its start, too far off for the heads-up banner (180 minutes at most). */
  function farClearway(): Partial<ParkingRules> {
    const at = new Date(Date.now() + 240 * 60_000).toISOString()
    return { until: at, duration_minutes: 240, next_transition: { when: at, change: 'Clearway starts' } }
  }

  /** The red line, and no time anywhere in the card. */
  function expectRedLine(c: HTMLElement) {
    expect(within(c).getByText(t('result.answer.noPermitDontPark'))).toBeTruthy()
    expect(within(c).queryByText(t('result.permit.kicker'))).toBeNull()
    expect(within(c).queryByText(/Until/)).toBeNull()
    expect(within(c).queryByText(COUNTDOWN)).toBeNull()
  }

  /** The two labelled answers, the holder's line naming `permit` (or no permit), the time and countdown there only. */
  function expectHolder(c: HTMLElement, permit: string | null) {
    const groups = c.querySelectorAll('dl > div')
    expect(groups).toHaveLength(2)
    expect(groups[0].textContent).toBe(t('result.answer.withoutPermit') + t('result.cantPark'))
    const line = groups[1] as HTMLElement
    expect(line.querySelector('dt')!.textContent).toBe(t('result.permit.kicker') + (permit ?? ''))
    expect(within(line).getByText(t('result.canPark'))).toBeTruthy()
    expect(within(line).getByText(/^Until /)).toBeTruthy()
    expect(within(line).getByText(COUNTDOWN)).toBeTruthy()
    expect(within(c).getAllByText(/^Until /)).toHaveLength(1)
    expect(within(c).queryByText(t('result.answer.noPermitDontPark'))).toBeNull()
  }

  it("a resident permit saved with no area: the tick brings the holder's answer and time, Yes keeps them, No takes them away", () => {
    show(answer({ is_permit_zone: true, permit_area: '25', ...farClearway() }), [RESIDENT_NO_AREA])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expectRedLine(c)
    // No time anywhere on the screen: the heads-up is too far off for its banner.
    expect(screen.queryAllByText(/Until/)).toEqual([])
    expect(screen.queryByText('Clearway starts')).toBeNull()

    fireEvent.click(zoneTick(c))
    expectHolder(c, t('prefs.permitType.resident'))
    // Read with the headline.
    expect(description()!.textContent).toContain(t('result.canPark'))
    const question = within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })
    fireEvent.click(within(question).getByRole('radio', { name: 'Yes' }))
    expectHolder(c, t('prefs.permitType.resident'))

    // No: the saved permit isn't for this car, and the tick given for it goes with it.
    fireEvent.click(within(question).getByRole('radio', { name: 'No' }))
    expectRedLine(c)
    // Under the No, the zone's box again, unticked, for another valid permit. Its tick is the same statement, about a
    // permit the app hasn't saved, so the line names none.
    const other = zoneTick(c)
    expect(other.checked).toBe(false)
    fireEvent.click(other)
    expectHolder(c, null)
    fireEvent.click(other)
    expectRedLine(c)
  })

  it("a sign whose area wasn't read, with a saved permit for Area 25: the tick makes a holder, the permit named", () => {
    show(answer({ is_permit_zone: true, permit_area: null }), [RESIDENT_25])
    const c = card(t('result.answer.permitHoldersOnly'))
    expectRedLine(c)
    fireEvent.click(zoneTick(c, null))
    expectHolder(c, `${t('prefs.permitType.resident')} · Area 25`)
  })

  it('no zone permit saved, or only an accessible one: the tick makes a holder, and the line names no permit', () => {
    for (const permits of [[], [ACCESSIBLE]]) {
      const { onLogSession } = show(answer({ is_permit_zone: true, permit_area: '25' }), permits)
      const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
      expectRedLine(c)
      fireEvent.click(zoneTick(c))
      expectHolder(c, null)
      // Signed as before: the tick, and no permit. Saved with the holder's answer.
      fireEvent.click(save())
      expect(onLogSession.mock.calls[0][0]).toEqual({
        gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
        permit_context: null,
        saved_answer: 'can_park',
      })
      cleanup()
    }
  })

  it('a saved permit for another area: the tick changes nothing, as before', () => {
    const { onLogSession } = show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_12])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(within(c).getByText(t('result.permit.areaMismatch', { area: 'Area 12', zone: '25' }))).toBeTruthy()
    fireEvent.click(zoneTick(c))
    expectRedLine(c)
    expect(mayAllowMore()).toBeNull()
    // The tick still opens Save, and is saved as the driver gave it, with the red line the card showed.
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: null,
      saved_answer: 'dont_park',
    })
  })

  it('"Your permit may allow more time" comes with the holder, and goes with the tick', () => {
    show(answer({ is_permit_zone: true, permit_area: '25' }), [RESIDENT_NO_AREA])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(mayAllowMore()).toBeNull()
    fireEvent.click(zoneTick(c))
    expect(mayAllowMore()).not.toBeNull()
    fireEvent.click(zoneTick(c))
    expect(mayAllowMore()).toBeNull()
  })

  it('the "With your permit" card quoting the sign comes with the holder, and goes again after No', () => {
    show(
      answer({
        is_permit_zone: true,
        permit_area: '25',
        permit_exception: [{ applies: true, permit_type: 'resident', text: 'PERMIT ZONE AREA 25 AT ALL TIMES' }],
      }),
      [RESIDENT_NO_AREA],
    )
    const residentCard = () => screen.queryByRole('region', { name: t('prefs.permitType.resident') })
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    expect(residentCard()).toBeNull()
    fireEvent.click(zoneTick(c))
    expect(residentCard()).not.toBeNull()
    expect(within(residentCard()!).getByText('PERMIT ZONE AREA 25 AT ALL TIMES')).toBeTruthy()
    // It asks nothing: the zone's gate asks the permit's question, in the answer card.
    expect(within(residentCard()!).queryByRole('group')).toBeNull()
    fireEvent.click(within(within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })).getByRole('radio', { name: 'No' }))
    expect(residentCard()).toBeNull()
  })

  it('what is saved and signed is still what the driver ticked and answered', () => {
    const { onLogSession } = show(answer({ is_permit_zone: true, permit_area: '25', until: null, duration_minutes: null }), [
      RESIDENT_NO_AREA,
    ])
    const c = card(t('result.answer.permitAreaOnly', { area: '25' }))
    fireEvent.click(zoneTick(c))
    // A holder, but Save still waits for the permit's question.
    expect(within(c).getByText(t('result.permit.kicker'))).toBeTruthy()
    expect(save().disabled).toBe(true)
    fireEvent.click(within(within(c).getByRole('group', { name: t('result.permit.forThisCarQuestion') })).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(save())
    expect(onLogSession.mock.calls[0][0]).toEqual({
      gate_acks: { meter_ticket: null, permit_zone: true, accessible_permit: null },
      permit_context: {
        type: 'resident',
        area: null,
        holder_present: null,
        sign_exception_applies: false,
        standard_until: null,
        permit_until: null,
        note: null,
      },
      saved_answer: 'can_park',
    })
  })
})

// The UI review of the audit fixes: at 36 px in the 208 px column of a 320 px phone, Greek, Italian and
// Indonesian headlines broke inside words (Greek ended on a lone final sigma), and Korean at every width.
// Measured in a real browser in all 9 languages at 320 and 390 px: no word breaks with these classes.
describe("the headline's size and line breaks", () => {
  it('shrinks to 28 px on a 320 px phone, keeps Korean words whole, and adds no automatic hyphens', () => {
    show(answer({ requires_disabled_permit: true }))
    const classes = headline().className.split(/\s+/)
    expect(classes).toContain('text-[length:clamp(1.75rem,9vw,2.25rem)]')
    expect(classes).not.toContain('text-4xl')
    expect(classes).toContain('[&:lang(ko)]:break-keep')
    // Only a word too long for any line may still break.
    expect(classes).toContain('break-words')
    expect(classes.some((c) => c.startsWith('hyphens-'))).toBe(false)
  })

  // The delta review (UI-S3): at a 1.05 line height, a Hindi or Punjabi line's marks above and below met the
  // next line's: up to 8.8 px of overlap in Hindi, 6.1 in Punjabi and 3.1 in Vietnamese, in a real browser at
  // 320 and 390 px. Measured again with these line heights: every gap positive, and the headline still fully
  // on screen at 320 x 568 in all three, with and without the saved permit.
  it('gives Hindi, Punjabi and Vietnamese taller lines, so stacked marks never meet the next line', () => {
    show(answer({ requires_disabled_permit: true }))
    const classes = headline().className.split(/\s+/)
    expect(classes).toContain('leading-[1.05]')
    const leadingFor = (lang: string) => {
      const c = classes.find((x) => x.startsWith(`[&:lang(${lang})]:leading-[`))
      return c ? Number(c.match(/leading-\[([\d.]+)\]$/)?.[1]) : null
    }
    expect(leadingFor('hi')).toBeGreaterThanOrEqual(1.4)
    expect(leadingFor('pa')).toBeGreaterThanOrEqual(1.3)
    expect(leadingFor('vi')).toBeGreaterThanOrEqual(1.2)
  })

  // The delta review (UI-N4): the zone's number alone on the last line in Vietnamese, Indonesian, Italian and
  // Greek ("... Giấy phép / 25"), and one character in Chinese ("大概可以在此停 / 车"). With text-wrap: pretty a
  // real browser put "phép 25", "Izin 25", "Permesso 25", "Άδειας 25" and "在此 / 停车" together.
  it("keeps the zone's number or one character from ending it alone", () => {
    show(answer({ is_permit_zone: true, permit_area: '25' }))
    expect(headline().className.split(/\s+/)).toContain('text-pretty')
  })
})
