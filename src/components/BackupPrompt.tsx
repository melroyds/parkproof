import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useBackdropClose } from '../lib/backdrop-press'
import { backupPromptShown, markBackupPromptShown, shouldOfferBackup } from '../lib/backup-prompt'
import { installOfferAvailable, promptInstall, subscribeInstallOffer } from '../lib/install-offer'
import { isAndroid, isAndroidWebView, isIos, isSamsungInternet, isStandalone } from '../lib/platform'
import { useOpenWhenBackCanClose } from '../lib/use-back-nav'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import { useModalFocus } from '../lib/use-modal-focus'
import { useLiveRecords } from '../lib/use-records-version'
import Icon from './Icon'
import Button from './ui/Button'

interface Props {
  /** False while sign-in is still resolving, so a signed-in driver is never asked. */
  enabled: boolean
  signedIn: boolean
  /** Sign-in is set up on this build: offer "Sign in to back up". */
  canSignIn: boolean
  onSignIn: () => void
  /**
   * Where focus goes when the prompt closes and focus would otherwise be on
   * the page: whatever had focus as it opened has gone (a record that ended
   * in another tab took its I've left with it), or nothing had it.
   */
  returnFocus?: () => HTMLElement | null
}

/**
 * A tap outside this soon after the prompt opened was most likely meant for
 * the screen it opened over (it opens just after Done or a Back): it closes
 * the prompt without counting it as seen.
 */
const BACKDROP_GRACE_MS = 1000

/**
 * The one-time backup prompt (build spec T2, item 12). Shown once, after
 * the first photo of one of the driver's records is signed, while the
 * driver is neither signed in nor using ParkProof from the Home Screen: it
 * says the records are kept only in this browser and offers both ways to
 * keep them, adding ParkProof to the Home Screen and signing in to back up.
 * Its words follow the browser (design audit F37: it warned about Safari on
 * Android too, under a warning sign, for a routine tip). Modal
 * (FeedbackModal pattern): focus inside, Escape and a tap outside close it.
 *
 * It opens by itself, so it opens only where back can close it
 * (lib/back-nav.ts, useOpenWhenBackCanClose): with its own back step, at
 * the end of something the driver did with a tap, and never while they
 * type. Until then it waits, and App renders it again on the next calm
 * screen. It counts as shown only once the driver closed it or acted on
 * it: a prompt that was never seen comes back.
 */
export default function BackupPrompt({ enabled, signedIn, canSignIn, onSignIn, returnFocus }: Props) {
  const sessions = useLiveRecords()
  const [shownBefore] = useState(backupPromptShown)
  const [standalone] = useState(isStandalone)
  const [closed, setClosed] = useState(false)
  const due = enabled && !closed && shouldOfferBackup({ sessions, signedIn, standalone, shown: shownBefore })
  const open = useOpenWhenBackCanClose(due)
  // The prompt usually opens just after a change of screen (Done, a Back),
  // with focus on the new screen's title (useScreenTitleFocus), and closing
  // it gives focus back there (useModalFocus). After a tap that focused
  // nothing, focus is on the page as it opens, and closing it gives focus
  // back to the page. Focus then goes to returnFocus(): on Home, the scan
  // button. Only when it is on the page, never from a control the close gave
  // it back to: the dialog's own cleanup has run by now (React runs a
  // commit's effect cleanups before its effects). "Sign in to back up" opens
  // the sign-in screen, and the prompt leaves with the screen it was on, so
  // nothing here moves focus then.
  useFocusAfterChange(open, (wasOpen) => (wasOpen ? returnFocus?.() : null))

  if (!open) return null
  const close = (seen: boolean) => {
    if (seen) markBackupPromptShown()
    setClosed(true)
  }
  return (
    <BackupDialog
      canSignIn={canSignIn}
      onClose={close}
      onSignIn={() => {
        close(true)
        onSignIn()
      }}
      returnFocus={returnFocus}
    />
  )
}

/**
 * The Home Screen line for this browser, or none. On Android it is the
 * install hint's own text (one instruction for one action, InstallPromptBanner).
 * None on Samsung Internet, where Play Protect blocks the install on
 * Android 14 and later (lib/install-offer.ts), and none in an app's own
 * browser, which can't install. Known gap, as on main: in a Chrome
 * incognito tab the line points at a menu item Chrome hides there, and
 * nothing tells a page it is incognito. (Home's hint stays out of Chrome
 * for that reason; a normal Chrome tab gets the Install card there.)
 */
function homeScreenKey(): 'backupPrompt.homeScreenIos' | 'installPrompt.androidBody' | 'backupPrompt.homeScreenOther' | null {
  if (isIos()) return 'backupPrompt.homeScreenIos'
  if (isSamsungInternet() || isAndroidWebView()) return null
  if (isAndroid()) return 'installPrompt.androidBody'
  return 'backupPrompt.homeScreenOther'
}

/**
 * Safari on an iPhone or iPad: the one browser this prompt names. Other
 * browsers on iOS say so in their user agent (Chrome's CriOS, Firefox's
 * FxiOS, Edge's EdgiOS, Opera's OPiOS, the Google app's GSA, DuckDuckGo),
 * and an app's own browser has no "Safari/" in it.
 */
function isIosSafari(): boolean {
  if (!isIos()) return false
  const ua = navigator.userAgent || ''
  return /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo/.test(ua)
}

/**
 * Why the prompt shows, for this browser. Safari on iOS can clear a site's
 * saved data when it isn't opened for a while, which is the reason to add
 * ParkProof to the Home Screen there. Anywhere else, no Safari: the records
 * are in this browser only, and clearing its data deletes them.
 */
function bodyKey(): 'backupPrompt.bodySafari' | 'backupPrompt.bodyOther' {
  return isIosSafari() ? 'backupPrompt.bodySafari' : 'backupPrompt.bodyOther'
}

function BackupDialog({
  canSignIn,
  onClose,
  onSignIn,
  returnFocus,
}: {
  canSignIn: boolean
  /** `seen`: the driver closed it on purpose, so it is never shown again. */
  onClose: (seen: boolean) => void
  onSignIn: () => void
  returnFocus?: () => HTMLElement | null
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  // Not now, Escape and system back (its back step is onEscape) count as seen.
  useModalFocus(dialogRef, { initialFocus: titleRef, onEscape: () => onClose(true), returnFocus })
  const openedAt = useRef(0)
  useEffect(() => {
    openedAt.current = Date.now()
  }, [])
  // A completed click outside closes it (audit A11Y-08), counted as seen
  // once the grace time has passed.
  const backdrop = useBackdropClose(() => onClose(Date.now() - openedAt.current >= BACKDROP_GRACE_MS))
  const [homeScreen] = useState(homeScreenKey)
  const [body] = useState(bodyKey)
  // Where the browser has offered the install (Chrome on Android, never
  // Samsung Internet: lib/install-offer.ts), adding to the Home Screen is a
  // button that opens the browser's own dialog, in place of the menu
  // instruction. Installed: the prompt has done its job and closes, counted
  // as seen. Declined: it stays, with Sign in and Not now, and the browser's
  // menu instruction comes back (the offer is spent for this visit).
  const canInstall = useSyncExternalStore(subscribeInstallOffer, installOfferAvailable, () => false)
  const [installing, setInstalling] = useState(false)
  // A declined install takes its button away: focus goes to the first
  // choice left (Sign in, else Not now), not to the page behind the sheet.
  const actionsRef = useRef<HTMLDivElement>(null)
  useFocusAfterChange(canInstall, (wasOffered) => (wasOffered ? actionsRef.current?.querySelector('button') : null))
  const install = async () => {
    if (installing) return
    setInstalling(true)
    let outcome: Awaited<ReturnType<typeof promptInstall>>
    try {
      outcome = await promptInstall()
    } finally {
      setInstalling(false)
    }
    if (outcome === 'accepted') onClose(true)
  }
  return (
    <div
      ref={dialogRef}
      {...backdrop}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-ink-900/60 backdrop-blur-sm safe-p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-title"
      aria-describedby="backup-body"
    >
      <div className="bg-white gf-card max-w-md w-full p-6 max-h-[min(90vh,100%)] overflow-y-auto">
        <div className="flex items-start gap-3">
          {/* A photo, not a warning sign: this is a tip, and nothing is wrong. */}
          <div className="w-9 h-9 rounded-full bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
            <Icon name="gallery" className="w-5 h-5" />
          </div>
          <h2
            id="backup-title"
            ref={titleRef}
            tabIndex={-1}
            className="font-display text-2xl font-extrabold text-ink-900 outline-none leading-tight"
          >
            {t('backupPrompt.title')}
          </h2>
        </div>
        <p id="backup-body" className="text-sm text-ink-700 leading-relaxed mt-3">
          {t(body)}
        </p>
        {homeScreen && !canInstall && <p className="text-sm text-ink-700 leading-relaxed mt-3">{t(homeScreen)}</p>}
        <div ref={actionsRef} className="mt-6 flex flex-col gap-2">
          {/* aria-disabled while the browser's dialog is open, not disabled:
              Chrome takes focus off a disabled button. */}
          {canInstall && (
            <Button
              type="button"
              variant="outline"
              onClick={install}
              aria-disabled={installing || undefined}
              className="w-full min-h-[44px]"
            >
              {t('backupPrompt.addToHomeScreen')}
            </Button>
          )}
          {canSignIn && (
            <Button type="button" onClick={onSignIn} className="w-full min-h-[44px]">
              {t('backupPrompt.signIn')}
            </Button>
          )}
          <button
            type="button"
            onClick={() => onClose(true)}
            className="w-full min-h-[44px] text-sm font-medium text-ink-700 hover:text-ink-900 rounded-xl"
          >
            {t('backupPrompt.dismiss')}
          </button>
        </div>
      </div>
    </div>
  )
}
