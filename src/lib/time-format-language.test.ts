// Dates and times on screen in the app's language (design audit F25). They
// were en-AU in every language: "Sun 27 Dec 2026, 3:04 pm AEDT" inside a
// Hindi sentence. A screen passes the app's language; English keeps the
// en-AU output byte for byte, every other language gets Intl's words and
// order for it with the zone's short name kept in English, and what leaves
// the app (PDFs, the evidence file, the appeal drafter, calendar files,
// notifications) passes none and stays en-AU.
import { afterEach, describe, expect, it } from 'vitest'
import i18n, { SUPPORTED_LANGUAGES } from './i18n'
import { appealEvidence, evidenceTime } from './record-times'
import { privacyLastUpdatedLabel, PRIVACY_LAST_UPDATED } from './privacy-version'
import { recordStatus } from './record-status'
import { dateLocaleFor, formatExpiryAbsolute, formatInZone, formatReminderTimesLine } from './time-format'
import type { ParkingSession } from '../types'

const MELBOURNE = 'Australia/Melbourne'
const PERTH = 'Australia/Perth'
// Mon 28 Dec 2026, 2:04 pm in Melbourne (AEDT), 11:04 am in Perth (AWST).
const AT = '2026-12-28T03:04:00.000Z'
const NEXT_WEEK = '2027-01-04T22:30:00.000Z'
const OTHERS = SUPPORTED_LANGUAGES.map((l) => l.code).filter((code) => code !== 'en')

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('English stays byte for byte', () => {
  it.each([undefined, null, 'en', 'en-AU', 'en-US', 'xx-not-a-language'])('language %s: the en-AU forms', (language) => {
    expect(formatInZone(AT, MELBOURNE, { language })).toBe('Mon 28 Dec, 2:04 pm AEDT')
    expect(formatInZone(AT, MELBOURNE, { withYear: true, language })).toBe('Mon 28 Dec 2026, 2:04 pm AEDT')
    expect(formatInZone(AT, PERTH, { withDate: false, language })).toBe('11:04 am AWST')
    expect(formatInZone(AT, MELBOURNE, { withZone: false, language })).toBe('Mon 28 Dec, 2:04 pm')
    const later = formatExpiryAbsolute(NEXT_WEEK, { timeZone: MELBOURNE, now: new Date(AT), language })
    expect(later).toEqual({ time: '9:30 am', dayDate: 'Tue 05/01/2027', combined: '9:30 am, Tue 05/01/2027' })
    expect(formatExpiryAbsolute(AT, { timeZone: MELBOURNE, now: new Date(AT), language }).combined).toBe('2:04 pm')
    expect(formatReminderTimesLine([new Date(NEXT_WEEK)], { timeZone: MELBOURNE, now: new Date(AT), language })).toBe(
      '9:30 am on Tue 05/01/2027',
    )
    expect(dateLocaleFor(language)).toBe('en-AU')
  })
})

describe('every other language writes its own', () => {
  it.each(OTHERS)('%s: Intl in the language, the zone still AEDT', (language) => {
    const intl = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, { timeZone: MELBOURNE, ...options }).format(new Date(AT))
    const full = formatInZone(AT, MELBOURNE, { withYear: true, language })
    expect(full).toBe(
      `${intl({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} AEDT`,
    )
    expect(full).not.toBe(formatInZone(AT, MELBOURNE, { withYear: true }))
    // None of the English words: no "Mon", "Dec", "am" or "pm" ("am" and
    // "pm" are Hindi's own period words in Intl, so only its other words).
    expect(full).not.toMatch(/\bMon\b|\bDec\b/)
    if (language !== 'hi') expect(full).not.toMatch(/\b(am|pm)\b/)
    expect(formatInZone(AT, MELBOURNE, { withDate: false, language })).toBe(`${intl({ hour: 'numeric', minute: '2-digit' })} AEDT`)
    expect(formatInZone(AT, MELBOURNE, { withZone: false, language })).not.toMatch(/AEDT/)
    const later = formatExpiryAbsolute(NEXT_WEEK, { timeZone: MELBOURNE, now: new Date(AT), language })
    expect(later.combined).not.toBe('9:30 am, Tue 05/01/2027')
    expect(later.combined).toMatch(/2027/)
    expect(dateLocaleFor(language)).toBe(language)
  })

  it('a status line and the privacy date follow the language too', () => {
    const ended: ParkingSession = {
      id: 'r',
      arrived_at: '2026-12-28T01:00:00.000Z',
      ended_at: AT,
      location: null,
      sign_photo: null,
      car_photo: null,
      rules: '2P',
      observations: [],
      expires_at: null,
      confidence: 'high',
    }
    const t = i18n.getFixedT('el')
    const greek = recordStatus(ended, Date.parse(AT) + 60_000, t, MELBOURNE, 'el').label
    expect(greek).toContain(new Date(AT).toLocaleString('el', { timeZone: MELBOURNE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))
    expect(greek).not.toMatch(/Dec/)
    // English is as before.
    expect(recordStatus(ended, Date.parse(AT) + 60_000, i18n.getFixedT('en'), MELBOURNE, 'en').label).toBe('Ended 28 Dec, 2:04 pm')
    expect(privacyLastUpdatedLabel('el')).not.toBe(privacyLastUpdatedLabel())
    expect(privacyLastUpdatedLabel('en')).toBe(privacyLastUpdatedLabel())
    expect(privacyLastUpdatedLabel()).toBe(
      new Date(`${PRIVACY_LAST_UPDATED}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
    )
  })
})

describe('what leaves the app stays en-AU, whatever the app language', () => {
  it('evidence times and the appeal drafter\'s times never read the app language', async () => {
    await i18n.changeLanguage('el')
    expect(evidenceTime(AT, MELBOURNE)).toBe('Mon 28 Dec 2026, 2:04 pm AEDT')
    const record: ParkingSession = {
      id: 'r',
      arrived_at: AT,
      location: { lat: -37.8136, lng: 144.9631, address: '12 King St' },
      sign_photo: null,
      car_photo: null,
      rules: '2P',
      observations: [],
      expires_at: NEXT_WEEK,
      confidence: 'high',
    }
    const evidence = appealEvidence(record)
    expect(evidence.arrival_phone).toBe('Mon 28 Dec 2026, 2:04 pm AEDT')
    expect(evidence.expires).toBe('Tue 5 Jan 2027, 9:30 am AEDT')
    // With no language, the formatters are the evidence's en-AU forms.
    expect(formatInZone(AT, MELBOURNE)).toBe('Mon 28 Dec, 2:04 pm AEDT')
  })
})
