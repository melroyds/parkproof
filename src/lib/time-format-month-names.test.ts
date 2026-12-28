// Dates on screen in a language whose month names the browser lacks (review
// R3-03). Chromium 148 supports 'pa' in Intl but writes its months "M12",
// the root locale's pattern, so Punjabi History rows read "M12 28, Mon" and
// Home's weekly row "M12 29, Tue 7:00 AM". Such a language keeps the en-AU
// dates it had before screens took the app's language (design audit F25).
// The check is made once per language. Node's own Intl has Punjabi month
// names, so the browser's gap is stood in for (test-support).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installIntlWithoutMonthNames, type MonthlessIntl } from './test-support/intl-without-month-names'

const MELBOURNE = 'Australia/Melbourne'
// Mon 28 Dec 2026, 2:04 pm in Melbourne (AEDT).
const AT = '2026-12-28T03:04:00.000Z'
const NEXT_WEEK = '2027-01-04T22:30:00.000Z'

let intl: MonthlessIntl | null = null
afterEach(() => {
  intl?.restore()
  intl = null
})

/** time-format as a fresh module, so its check of each language starts again. */
async function freshTimeFormat() {
  vi.resetModules()
  return import('./time-format')
}

describe('a language whose month names the browser lacks', () => {
  it.each(['pa', 'pa-IN'])('%s: every screen date is en-AU, byte for byte, as before', async (language) => {
    intl = installIntlWithoutMonthNames('pa')
    const tf = await freshTimeFormat()
    expect(tf.dateLocaleFor(language)).toBe('en-AU')
    expect(tf.formatInZone(AT, MELBOURNE, { language })).toBe('Mon 28 Dec, 2:04 pm AEDT')
    expect(tf.formatInZone(AT, MELBOURNE, { withYear: true, language })).toBe('Mon 28 Dec 2026, 2:04 pm AEDT')
    expect(tf.formatInZone(AT, MELBOURNE, { withDate: false, language })).toBe('2:04 pm AEDT')
    expect(tf.formatExpiryAbsolute(NEXT_WEEK, { timeZone: MELBOURNE, now: new Date(AT), language })).toEqual({
      time: '9:30 am',
      dayDate: 'Tue 05/01/2027',
      combined: '9:30 am, Tue 05/01/2027',
    })
    expect(tf.formatReminderTimesLine([new Date(NEXT_WEEK)], { timeZone: MELBOURNE, now: new Date(AT), language })).toBe(
      '9:30 am on Tue 05/01/2027',
    )
  })

  it('a language whose month names it has keeps its own words', async () => {
    intl = installIntlWithoutMonthNames('pa')
    const tf = await freshTimeFormat()
    expect(tf.dateLocaleFor('hi')).toBe('hi')
    const hindi = tf.formatInZone(AT, MELBOURNE, { language: 'hi' })
    expect(hindi).toBe(
      `${new Intl.DateTimeFormat('hi', { timeZone: MELBOURNE, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(AT))} AEDT`,
    )
    expect(hindi).not.toMatch(/\bDec\b|M12/)
  })

  it('is checked once per language, however many dates a screen writes', async () => {
    intl = installIntlWithoutMonthNames('pa')
    const tf = await freshTimeFormat()
    for (let i = 0; i < 5; i++) {
      tf.dateLocaleFor('pa')
      tf.formatInZone(AT, MELBOURNE, { language: 'pa' })
    }
    expect(intl.made).toBe(1)
  })

  it('where the browser has the month names, the language writes its own dates, as before', async () => {
    const tf = await freshTimeFormat()
    expect(tf.dateLocaleFor('pa')).toBe('pa')
    expect(tf.formatInZone(AT, MELBOURNE, { language: 'pa' })).not.toMatch(/\bDec\b|M12/)
  })
})
