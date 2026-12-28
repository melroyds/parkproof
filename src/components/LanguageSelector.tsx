import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import AU from 'country-flag-icons/react/3x2/AU'
import CN from 'country-flag-icons/react/3x2/CN'
import VN from 'country-flag-icons/react/3x2/VN'
import ID from 'country-flag-icons/react/3x2/ID'
import KR from 'country-flag-icons/react/3x2/KR'
import IT from 'country-flag-icons/react/3x2/IT'
import GR from 'country-flag-icons/react/3x2/GR'
import IN from 'country-flag-icons/react/3x2/IN'
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../lib/i18n'
import { useBackLayer } from '../lib/use-back-nav'

/**
 * Map of ISO 3166-1 alpha-2 country code → flag component. Centralised so
 * adding another language is just two lines: add to `SUPPORTED_LANGUAGES`,
 * import the flag, register here.
 */
const FLAG_COMPONENTS: Record<string, typeof AU> = {
  AU,
  CN,
  VN,
  ID,
  KR,
  IT,
  GR,
  IN,
}

/**
 * Dropdown language selector. Replaced the 5-flag strip when the language
 * list grew to 7: flags in a row wrap awkwardly on a 320px viewport at
 * that point. The trigger button shows the active language's flag and
 * native name; tapping opens a popover-styled list with all options,
 * native name and flag per row. Click anywhere outside the popover (or
 * pick an option) to close.
 *
 * Native names disambiguate Hindi and Punjabi (both use the India flag:
 * Devanagari script for Hindi, Gurmukhi for Punjabi).
 *
 * For screen readers and speech control (audit A11Y-07) it is a disclosure:
 * a button that says whether its list is open (aria-expanded) and which
 * list it opens (aria-controls), and a plain list of buttons, the active
 * one marked aria-current. Not a listbox: a listbox promises arrow keys
 * and options, and this has buttons that Tab reaches. The button's name
 * starts with the native name it shows, then a hidden "Language" in the
 * app's language, so "tap English" (or "tap हिन्दी") works, and a screen
 * reader says the language now in use. Each native name carries its own
 * lang (A11Y-06), so a voice reads हिन्दी as Hindi on an English page. The
 * flags are decoration: the names say it all.
 *
 * The list opens centred under the button, or, with `align="end"`, lined
 * up with its right edge: on the welcome screen the button sits at the
 * right of the header, and a centred list ran 29 px off the screen, cutting
 * off its right border, the focus ring's right side and the check mark, and
 * making the page scroll sideways (the delta review of the audit fixes). It
 * is never wider than the screen less 24 px each side (audit RESP-05).
 */
export default function LanguageSelector({ align = 'center' }: { align?: 'center' | 'end' } = {}) {
  const { t, i18n } = useTranslation()
  const current = (i18n.resolvedLanguage ?? 'en') as LanguageCode
  const activeLang =
    SUPPORTED_LANGUAGES.find((l) => l.code === current) ?? SUPPORTED_LANGUAGES[0]
  const ActiveFlag = FLAG_COMPONENTS[activeLang.country]

  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()

  // Picking a language, Escape and system back close the list with this.
  // Closing it takes the options off the page, so when focus is on one of
  // them it goes back to the trigger first, instead of dropping to the page
  // where a screen reader would lose its place. preventScroll: closing the
  // list never moves the page.
  const close = useCallback(() => {
    if (listRef.current?.contains(document.activeElement)) {
      triggerRef.current?.focus({ preventScroll: true })
    }
    setOpen(false)
  }, [])

  // System back (lib/back-nav.ts) closes the list as Escape does, before it leaves Home.
  useBackLayer(open, close)

  // Close on outside-click. Also close on Escape so keyboard users have a
  // clean exit without having to find the trigger button again.
  useEffect(() => {
    if (!open) return
    const handleDocClick = (e: MouseEvent) => {
      // Not close(): focus goes where the tap outside puts it.
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', handleDocClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleDocClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open, close])

  const handlePick = (code: LanguageCode) => {
    void i18n.changeLanguage(code)
    close()
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        // The list is on the page only while open.
        aria-controls={open ? listId : undefined}
        className="inline-flex items-center gap-2 bg-white hover:bg-paper-50 border border-brand-900/10 rounded-full pl-1.5 pr-3 py-2.5 min-h-[44px] text-sm font-medium text-ink-900 transition-colors"
      >
        <ActiveFlag aria-hidden="true" className="block w-6 h-4 rounded-sm overflow-hidden" />
        <span lang={activeLang.code}>{activeLang.native}</span>
        {/* The space keeps the two words apart in the button's name
            ("English Language"). The flex box doesn't draw it. */}
        {' '}
        <span className="sr-only">{t('language.title')}</span>
        {/* Chevron: flips when open for affordance. */}
        <svg
          className={`w-3 h-3 text-ink-600 transition-transform ${open ? 'rotate-180' : ''}`}
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden
        >
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          aria-label={t('language.title')}
          // Escape closes the list, so the storage notice leaves that Escape to it (Toast.tsx).
          data-closes-on-escape=""
          className={`absolute ${align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2'} mt-2 z-20 w-56 max-w-[calc(100vw-3rem)] bg-white border border-brand-900/10 rounded-lg shadow-sm py-1 overflow-hidden`}
        >
          {SUPPORTED_LANGUAGES.map((lang) => {
            const Flag = FLAG_COMPONENTS[lang.country]
            const isActive = current === lang.code
            return (
              <li key={lang.code}>
                <button
                  type="button"
                  onClick={() => handlePick(lang.code)}
                  aria-current={isActive ? 'true' : undefined}
                  className={[
                    'w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] text-sm text-left transition-colors',
                    isActive
                      ? 'bg-brand-50 text-brand-800 font-semibold'
                      : 'hover:bg-paper-50 text-ink-800',
                  ].join(' ')}
                >
                  <Flag aria-hidden="true" className="block w-6 h-4 rounded-sm overflow-hidden shrink-0" />
                  <span lang={lang.code} className="flex-1">{lang.native}</span>
                  {isActive && (
                    <svg className="w-4 h-4 text-brand-600 shrink-0" viewBox="0 0 16 16" fill="none" aria-hidden>
                      <path d="M3 8l3.5 3.5L13 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
