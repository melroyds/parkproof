// Intl as Chromium 148 has it for Punjabi: Intl.DateTimeFormat supports 'pa'
// (and 'pa-IN', 'pa-Guru') but has no month names for it, so a date with a
// month comes out in the root locale's pattern, the month as "M12" ("M12 28,
// Mon", "2026 M12 15"). Here every formatter made for the language writes
// its months that way, on top of the real one's other parts; every other
// language is the real Intl. Counts the formatters made for the language.
const RealDateTimeFormat = Intl.DateTimeFormat

export interface MonthlessIntl {
  /** Formatters made for the language since install(). */
  made: number
  /** Puts the real Intl.DateTimeFormat back. */
  restore(): void
}

export function installIntlWithoutMonthNames(base: string): MonthlessIntl {
  const state = { made: 0 }
  const isBase = (locales: unknown) => {
    const tag = [locales].flat()[0]
    return typeof tag === 'string' && tag.toLowerCase().split(/[-_]/)[0] === base
  }
  Intl.DateTimeFormat = new Proxy(RealDateTimeFormat, {
    construct(target, args: [string | string[] | undefined, Intl.DateTimeFormatOptions | undefined]) {
      if (!isBase(args[0])) return Reflect.construct(target, args)
      state.made++
      const options = args[1] ?? {}
      const real = new RealDateTimeFormat('en-US', options)
      const monthNumber = (date?: Date | number) => new RealDateTimeFormat('en-US', { month: 'numeric', timeZone: options.timeZone }).format(date)
      const parts = (date?: Date | number) =>
        real.formatToParts(date).map((p) => (p.type === 'month' ? { ...p, value: `M${monthNumber(date)}` } : p))
      return {
        format: (date?: Date | number) => parts(date).map((p) => p.value).join(''),
        formatToParts: parts,
        resolvedOptions: () => ({ ...real.resolvedOptions(), locale: base }),
      }
    },
  })
  return {
    get made() {
      return state.made
    },
    restore() {
      Intl.DateTimeFormat = RealDateTimeFormat
    },
  }
}
