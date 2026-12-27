import { useEffect, useRef, useState } from 'react'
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
 */
export default function Toast({ notice, onClose }: { notice: ToastNotice | null; onClose: () => void }) {
  const { t } = useTranslation()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // A new notice starts unpaused: the pointer or focus on the last one says
  // nothing about this one (adjusted during render, not in an effect).
  const [shownFor, setShownFor] = useState(notice)
  if (shownFor !== notice) {
    setShownFor(notice)
    setHovered(false)
    setFocused(false)
  }
  // The latest onClose: App passes a new one on every render, and a timer
  // that restarted on each of those could never run out.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!notice || notice.sticky || hovered || focused) return
    const id = setTimeout(() => close.current(), TOAST_MS)
    return () => clearTimeout(id)
  }, [notice, hovered, focused])

  if (!notice) return null
  return (
    <div
      role="alert"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false)
      }}
      className="fixed safe-bottom-4 safe-inset-x-4 z-50 max-w-md mx-auto bg-ink-900 text-white rounded-xl shadow-sm p-4 flex items-start gap-3"
    >
      <p className="text-sm leading-relaxed flex-1">{notice.text}</p>
      <button
        onClick={onClose}
        aria-label={t('common.close')}
        className="text-white/70 hover:text-white text-sm font-semibold shrink-0 min-w-[44px] min-h-[44px] inline-flex items-center justify-center -my-2.5 -mr-2"
      >
        ✕
      </button>
    </div>
  )
}
