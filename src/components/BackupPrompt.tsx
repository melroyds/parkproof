import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { backupPromptShown, markBackupPromptShown, shouldOfferBackup } from '../lib/backup-prompt'
import { isAndroid, isAndroidWebView, isIos, isSamsungInternet, isStandalone } from '../lib/platform'
import { useOpenWhenBackCanClose } from '../lib/use-back-nav'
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
   * Where focus goes when the prompt closes and whatever had focus when it
   * opened has gone meanwhile (a record that ended in another tab took its
   * I've left with it).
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
 * suggests either, because Safari can clear a site's data after 7 days
 * without a visit. Modal (FeedbackModal pattern): focus inside, Escape and
 * a tap outside close it.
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
  const [homeScreen] = useState(homeScreenKey)
  return (
    <div
      ref={dialogRef}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose(Date.now() - openedAt.current >= BACKDROP_GRACE_MS)
      }}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-ink-900/60 backdrop-blur-sm safe-p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-title"
      aria-describedby="backup-body"
    >
      <div className="bg-white gf-card max-w-md w-full p-6 max-h-[min(90vh,100%)] overflow-y-auto">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
            <Icon name="warning" className="w-5 h-5" />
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
          {t('backupPrompt.body')}
        </p>
        {homeScreen && <p className="text-sm text-ink-700 leading-relaxed mt-3">{t(homeScreen)}</p>}
        <div className="mt-6 flex flex-col gap-2">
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
