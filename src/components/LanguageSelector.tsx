import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import AU from 'country-flag-icons/react/3x2/AU'
import CN from 'country-flag-icons/react/3x2/CN'
import VN from 'country-flag-icons/react/3x2/VN'
import ID from 'country-flag-icons/react/3x2/ID'
import KR from 'country-flag-icons/react/3x2/KR'
import IT from 'country-flag-icons/react/3x2/IT'
import GR from 'country-flag-icons/react/3x2/GR'
import IN from 'country-flag-icons/react/3x2/IN'
import { SUPPORTED_LANGUAGES, isLanguageLoaded, switchLanguage, type LanguageCode } from '../lib/i18n'
import { languageListPlacement, type ListPlacement } from '../lib/language-list-placement'
import { useBackLayer } from '../lib/use-back-nav'
import { TOAST_SPACE_VAR } from './Toast'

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
 *
 * Top to bottom, it opens where all nine rows fit, under the button or over
 * it; where they can't, on the side with more room, no taller than that
 * room, and it scrolls inside itself. It stays clear of the notice at the
 * bottom of the screen (the room the toast keeps, --toast-space), the
 * screen's edges and the iPhone's safe areas, so every row can be reached
 * without scrolling the page first: at 320 px its last rows sat under the
 * storage notice, and on Home under the hero image they ran off the screen
 * (the fourth review). lib/language-list-placement.ts decides; this measures
 * the button and the list as the list opens, again when the screen changes
 * size, and when a notice comes or goes while it is open.
 *
 * Only English is in the main chunk (design audit PERF-02). A language that
 * isn't here yet downloads when picked: the list closes as always, the
 * button says it's busy until the language is on screen, and when the
 * download fails (no connection before the app is saved on the phone) a
 * line under the button says so, read out from a region that is there
 * before it. The language stays as it was. The line goes when the button
 * opens the list again, or on a tap elsewhere.
 */
export default function LanguageSelector({ align = 'center' }: { align?: 'center' | 'end' } = {}) {
  const { t, i18n } = useTranslation()
  const current = (i18n.resolvedLanguage ?? 'en') as LanguageCode
  const activeLang =
    SUPPORTED_LANGUAGES.find((l) => l.code === current) ?? SUPPORTED_LANGUAGES[0]
  const ActiveFlag = FLAG_COMPONENTS[activeLang.country]

  const [open, setOpen] = useState(false)
  // The language downloading for the latest pick, and whether that download failed.
  const [downloading, setDownloading] = useState<LanguageCode | null>(null)
  const [failed, setFailed] = useState(false)
  const latestPick = useRef<LanguageCode | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()
  // Where the list and the line under the button hang from, side to side.
  const alignClass = align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2'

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
  // clean exit without having to find the trigger button again. A tap
  // outside also takes away the line that says a language didn't load.
  useEffect(() => {
    if (!open && !failed) return
    const handleDocClick = (e: MouseEvent) => {
      // Not close(): focus goes where the tap outside puts it.
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setFailed(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (open && e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', handleDocClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleDocClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open, failed, close])

  // Where the open list goes and how tall it may be, measured as it opens,
  // before the browser paints it (see above).
  const [placement, setPlacement] = useState<ListPlacement | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    const trigger = triggerRef.current
    if (!open || !list || !trigger) return
    const place = () => {
      const button = trigger.getBoundingClientRect()
      const cover = Number.parseFloat(document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)) || 0
      setPlacement(
        languageListPlacement({
          triggerTop: button.top,
          triggerBottom: button.bottom,
          viewportHeight: window.innerHeight,
          // Every row, whatever height the list has now, and its border.
          listHeight: list.scrollHeight + list.offsetHeight - list.clientHeight,
          bottomCover: cover,
        }),
      )
    }
    place()
    window.addEventListener('resize', place)
    // A notice coming or going changes the room it keeps on <html>.
    const notices = new MutationObserver(place)
    notices.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => {
      window.removeEventListener('resize', place)
      notices.disconnect()
    }
  }, [open])
  const side = placement?.side ?? 'below'

  const handlePick = (code: LanguageCode) => {
    close()
    latestPick.current = code
    setFailed(false)
    // A language that is here switches at once, as before.
    if (isLanguageLoaded(code)) {
      setDownloading(null)
      void switchLanguage(code)
      return
    }
    setDownloading(code)
    // Only the latest pick says what happened: a slower earlier one doesn't.
    const settle = (didFail: boolean) => {
      if (latestPick.current !== code) return
      setDownloading(null)
      setFailed(didFail)
    }
    switchLanguage(code).then(
      () => settle(false),
      () => settle(true),
    )
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setFailed(false)
          setOpen((o) => !o)
        }}
        aria-expanded={open}
        // The list is on the page only while open.
        aria-controls={open ? listId : undefined}
        aria-busy={downloading ? 'true' : undefined}
        className="inline-flex items-center gap-2 bg-white hover:bg-paper-50 border border-brand-900/10 rounded-full pl-1.5 pr-3 py-2.5 min-h-[44px] text-sm font-medium text-ink-900 transition-colors"
      >
        <ActiveFlag aria-hidden="true" className="block w-6 h-4 rounded-sm overflow-hidden" />
        <span lang={activeLang.code}>{activeLang.native}</span>
        {/* The space keeps the two words apart in the button's name
            ("English Language"). The flex box doesn't draw it. */}
        {' '}
        <span className="sr-only">{t('language.title')}</span>
        {downloading ? (
          // A language downloading: a turning arc where the chevron was (it
          // stands still under reduced motion, index.css).
          <svg className="w-3 h-3 text-ink-600 animate-spin" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        ) : (
          // Chevron: flips when open for affordance.
          <svg
            className={`w-3 h-3 text-ink-600 transition-transform ${open ? 'rotate-180' : ''}`}
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden
          >
            <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      {/* A language that didn't download. The region comes with the list,
          a tap before any pick, so it is on the page before its words and
          they're read out. Empty, it has no box. */}
      {(open || downloading || failed) && (
        <div role="alert" className={`absolute ${alignClass} mt-2 z-20 w-56 max-w-[calc(100vw-3rem)]`}>
          {failed && (
            <p className="bg-white border border-brand-900/10 rounded-lg shadow-sm px-3 py-2.5 text-sm text-ink-800 leading-snug">
              {t('language.loadFailed')}
            </p>
          )}
        </div>
      )}

      {open && (
        <ul
          ref={listRef}
          id={listId}
          aria-label={t('language.title')}
          // Escape closes the list, so the storage notice leaves that Escape to it (Toast.tsx).
          data-closes-on-escape=""
          data-side={side}
          className={`absolute ${alignClass} ${side === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'} z-20 w-56 max-w-[calc(100vw-3rem)] bg-white border border-brand-900/10 rounded-lg shadow-sm py-1 overflow-y-auto overscroll-contain`}
          style={
            placement
              ? {
                  maxHeight: placement.inset
                    ? `calc(${placement.room}px - env(safe-area-inset-${placement.inset}, 0px))`
                    : `${placement.room}px`,
                }
              : undefined
          }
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
