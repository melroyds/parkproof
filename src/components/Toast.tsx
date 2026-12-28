import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

/** What the toast says, and whether it waits for the driver to close it. */
export interface ToastNotice {
  text: string
  /**
   * Stays until closed: the storage notices, which say records or photos
   * were deleted to make space. Otherwise it closes by itself after
   * TOAST_MS, but never while the driver is on it.
   */
  sticky: boolean
}

/** How long a toast that isn't sticky stays, counted while nobody is on it. */
export const TOAST_MS = 7000

/**
 * The CSS custom property on <html> that holds how much of the bottom of
 * the screen the toast covers while it shows: from its top edge to the
 * bottom of the screen, plus TOAST_RING_ROOM_PX. index.css keeps that much
 * room clear for focus and at the end of the page.
 */
export const TOAST_SPACE_VAR = '--toast-space'
/** Room above the toast for a focus ring: 2 px drawn 2 px out, and a gap. */
export const TOAST_RING_ROOM_PX = 8

/**
 * What covers the toast while it is open: a sheet or dialog. Every one is
 * aria-modal, and sits above the toast's z-40 (src/lib/app-shell.test.ts
 * keeps both true of every fixed full-screen layer).
 */
export const COVERS_TOAST = '[aria-modal="true"]'

/**
 * What takes an Escape before the toast does: an open sheet or dialog, and
 * anything open that closes on Escape and says so (the language list).
 */
export const CLOSES_ON_ESCAPE = `${COVERS_TOAST}, [data-closes-on-escape]`

/** A sheet or dialog covers the toast now. */
const coveredNow = (): boolean => document.querySelector(COVERS_TOAST) !== null
const notCovered = (): boolean => false
/** Calls back whenever a sheet or dialog may have opened or closed: a node came or went, or aria-modal changed. */
function watchCovers(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] })
  return () => observer.disconnect()
}
const watchNothing = (): (() => void) => () => {}

/**
 * Taking the toast's room away now would move the page: the page is at its
 * end, with the room (body's padding at the end) in view, so the browser
 * would pull the page down by up to the room's height. Room kept from a
 * notice that went is let go only once this is false.
 */
function releaseMovesPage(root: HTMLElement): boolean {
  const room = Number.parseFloat(root.style.getPropertyValue(TOAST_SPACE_VAR)) || 0
  if (room <= 0) return false
  const endAfter = Math.max(0, root.scrollHeight - room - window.innerHeight)
  return window.scrollY > endAfter + 0.5
}

/**
 * Bottom-of-screen notice. Used for save-time events the user would
 * otherwise never learn about: a photo that failed to back up to the cloud,
 * or evidence photos stripped or older records deleted to recover storage.
 *
 * A notice about lost evidence stays until the driver closes it (audit
 * A11Y-09): it is long, longer still in Greek or Hindi, and it vanished
 * after 7 seconds whatever the driver was doing. History keeps the same
 * news (lib/storage-notice.ts). The photo notice still closes by itself
 * after 7 seconds, but its timer stops while the pointer is over the toast
 * (a finger on it, on a phone) or focus is in it, and starts again from 7
 * seconds when both have left. A new notice starts afresh.
 *
 * A toast that stays could hide the control keyboard focus is on: it is
 * fixed over the bottom of the screen, and Tab went on to the controls
 * under it (WCAG 2.4.11, the UI review of the audit fixes). So while it
 * shows, it puts the height it covers in TOAST_SPACE_VAR, and index.css
 * keeps that room clear: a control that takes focus scrolls up clear of the
 * toast, and the last ones on a screen can scroll above it. A sheet is
 * fixed too, so that room can't help it: the toast sits under every sheet
 * and dialog (z-40 against their z-50 and the backup prompt's z-60), so an
 * open sheet's backdrop covers it, and it is back when the sheet closes. It
 * sat over the bottom of the I've left, share, handover and add photos
 * sheets, on their Confirm and Cancel, where focus was trapped (the delta
 * review of the audit fixes). A photo notice's 7 seconds don't run while a
 * sheet covers it, and start again from 7 seconds when the sheet goes, so
 * it never runs out unseen under one (the fourth review). When a photo
 * notice goes with the page scrolled to its end, its room stays until the
 * page is scrolled away from the end or the screen changes, so the page
 * doesn't drop by its height (the third review). Escape closes it too,
 * unless a sheet is open or the language list is, which that Escape closes
 * instead. Only what closes on Escape counts (an aria-modal dialog, or
 * anything marked data-closes-on-escape): an expanded section such as the
 * record's signed parts used to turn Escape off altogether (the delta
 * review).
 *
 * Its alert region is on the page before its text and stays there, empty
 * while there is nothing to say (audit A11Y-04): a region that arrives with
 * its text already in it isn't always read out. A toast that opens with a
 * notice already set (the storage notice from a save, on the reminder
 * screen) puts the text in a task after the empty region.
 *
 * App renders a toast on each of four screens, and a notice that stays goes
 * with the driver from one to the next. Read out again in each new alert
 * region, the storage notice was said, assertively, on every screen change
 * until it was closed (the delta review). So a toast tells App the notice
 * it has read out (onAnnounced), App hands it to every toast (announced),
 * and a toast that opens with that same notice shows it outside its alert
 * region, where it isn't read out again. A new notice is read out as
 * before: it moves into the region, where React makes a new box. The room
 * is measured on that box, and focus on the old box's Close goes to the
 * new one. The room stayed measured on the old box, off the page, as if
 * the toast covered the whole screen, and focus dropped to the page (the
 * fourth review of the audit fixes).
 */
export default function Toast({
  notice,
  onClose,
  announced = null,
  onAnnounced,
}: {
  notice: ToastNotice | null
  onClose: () => void
  /** The notice a toast (on this screen or one before) has read out. */
  announced?: ToastNotice | null
  /** Called with a notice once it is in the alert region, read out. */
  onAnnounced?: (notice: ToastNotice) => void
}) {
  const { t } = useTranslation()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // The notice this toast opened with, when another screen's toast already
  // read it out: it shows outside the alert region (see above). Fixed as the
  // toast opens, so the notice never moves out of the region while it shows.
  const [quietNotice] = useState(() => (notice !== null && announced === notice ? notice : null))
  const quiet = notice !== null && notice === quietNotice
  // A new notice starts unpaused: the pointer or focus on the last one says
  // nothing about this one (adjusted during render, not in an effect). One
  // that moves the box into the alert region, or out of it, gets a new box
  // from React: focus on the old box's Close would drop to the page, so the
  // new Close takes it (refocusFor, below).
  const [shownFor, setShownFor] = useState(notice)
  const [refocusFor, setRefocusFor] = useState<ToastNotice | null>(null)
  if (shownFor !== notice) {
    const moves = shownFor !== null && notice !== null && (shownFor === quietNotice) !== quiet
    setRefocusFor(focused && moves ? notice : null)
    setShownFor(notice)
    setHovered(false)
    setFocused(false)
  }
  // The empty region first, then the text (see above). A toast that opens
  // with nothing to say has its region ready at once, and so does one whose
  // notice is quiet; one that opens with a notice to read out puts the words
  // in a task later.
  const [regionReady, setRegionReady] = useState(notice === null || quiet)
  useEffect(() => {
    if (regionReady) return
    const id = setTimeout(() => setRegionReady(true), 0)
    return () => clearTimeout(id)
  }, [regionReady])
  const shown = notice !== null && regionReady
  useEffect(() => {
    if (shown && !quiet && notice) onAnnounced?.(notice)
  }, [shown, quiet, notice, onAnnounced])
  // The latest onClose: App passes a new one on every render, and a timer
  // that restarted on each of those could never run out.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  // A photo notice's 7 seconds don't run while a sheet or dialog covers it
  // (it sits under them, z-40), and start again from 7 seconds when the
  // cover goes: raised under an open sheet, it ran out unseen (the fourth
  // review). Only a notice that closes by itself watches for a cover.
  const counts = notice !== null && !notice.sticky
  const covered = useSyncExternalStore(counts ? watchCovers : watchNothing, counts ? coveredNow : notCovered, notCovered)
  useEffect(() => {
    if (!notice || notice.sticky || hovered || focused || covered) return
    const id = setTimeout(() => close.current(), TOAST_MS)
    return () => clearTimeout(id)
  }, [notice, hovered, focused, covered])

  // The room the toast covers, kept up to date as its text wraps (a longer
  // notice, a turned phone) and let go as it goes. When a notice that
  // closes by itself goes with the page at its end, the room stays until
  // the page is scrolled away from the end, or the screen changes: let go at
  // once, the browser pulled the page down by the room's height under the
  // driver (the third review, UI-N1). Any other notice lets it go at once.
  // A new notice takes the room over as it is, never cleared on the way.
  const box = useRef<HTMLDivElement>(null)
  // Whether the notice last shown closes by itself, for the room it leaves.
  const lastClosesItself = useRef(false)
  useLayoutEffect(() => {
    if (notice) lastClosesItself.current = !notice.sticky
  })
  useLayoutEffect(() => {
    if (shown) return
    const root = document.documentElement
    if (!root.style.getPropertyValue(TOAST_SPACE_VAR)) return
    const letGo = () => root.style.removeProperty(TOAST_SPACE_VAR)
    if (!lastClosesItself.current || !releaseMovesPage(root)) {
      letGo()
      return
    }
    const onScroll = () => {
      if (releaseMovesPage(root)) return
      letGo()
      window.removeEventListener('scroll', onScroll)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [shown])
  // Gone with the screen it was on, room kept or not.
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty(TOAST_SPACE_VAR)
    },
    [],
  )
  // Measured on the box that is on the page, and again on the new one when
  // a notice moves the box into the alert region or out of it (quiet
  // changes): the old box, off the page, measures as if the toast covered
  // the whole screen. The room isn't cleared in between, so a page scrolled
  // to its end stays where it is.
  useLayoutEffect(() => {
    const el = box.current
    if (!shown || !el) return
    const root = document.documentElement
    const measure = () => {
      const space = Math.ceil(window.innerHeight - el.getBoundingClientRect().top + TOAST_RING_ROOM_PX)
      root.style.setProperty(TOAST_SPACE_VAR, `${Math.max(0, space)}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [shown, quiet])
  // Focus back on Close when React made the box anew while focus was in the
  // old one (see above). Only from the page itself, where focus dropped:
  // focus the driver has put somewhere else stays there.
  const closeButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (refocusFor === null || refocusFor !== notice) return
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    closeButton.current?.focus({ preventScroll: true })
  }, [refocusFor, notice])

  // Escape closes it. Read in the capture phase, before a sheet or the
  // language list handles the same key and closes, so the page is as the
  // driver saw it when they pressed it. A sheet (aria-modal) or an open list
  // that closes on Escape (data-closes-on-escape) takes that Escape instead.
  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector(CLOSES_ON_ESCAPE)) return
      close.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shown])

  const toast = notice && regionReady && (
    <div
      ref={box}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false)
      }}
      className="fixed safe-bottom-4 safe-inset-x-4 z-40 max-w-md mx-auto bg-ink-900 text-white rounded-xl shadow-sm p-4 flex items-start gap-3"
    >
      <p className="text-sm leading-relaxed flex-1">{notice.text}</p>
      <button
        ref={closeButton}
        onClick={onClose}
        aria-label={t('common.close')}
        className="text-white/70 hover:text-white text-sm font-semibold shrink-0 min-w-[44px] min-h-[44px] inline-flex items-center justify-center -my-2.5 -mr-2"
      >
        ✕
      </button>
    </div>
  )
  return (
    <>
      <div role="alert">{!quiet && toast}</div>
      {quiet && toast}
    </>
  )
}
