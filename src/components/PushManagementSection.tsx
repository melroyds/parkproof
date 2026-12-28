import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getPushPermissionState,
  hasActiveSubscription,
  subscribeToPush,
  unsubscribeFromPush,
} from '../lib/push'
import { lastKnownPushStatus, rememberPushStatus } from '../lib/push-status-memory'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import PushReconnect from './PushReconnect'
import { ReminderHelp } from './ReminderStatus'
import Card from './ui/Card'

/**
 * Per-device push-notification management, shown in Settings (T4; it used
 * to sit in Account). Its state is independent of the Cognito account (the
 * same user can be subscribed on device A and unsubscribed on device B), so
 * it works signed in or not.
 *
 * State machine:
 *   idle        initial; we don't yet know the subscription status
 *   subscribed  confirmed live PushSubscription on this device
 *   notSubscribed  no subscription (permission can be granted/denied/default)
 *   requesting  mid-flight subscribe or unsubscribe
 *   unsupported browser lacks PushManager (iOS Safari before 16.4, or not
 *               added to the Home Screen)
 *
 * Unsubscribe path is client-side only (see push.ts comments); the server
 * DDB row is reaped lazily on the next dispatch failure. Acceptable lag.
 *
 * Carries the field-test fix list's push block as it was in Account:
 * "Reminders not arriving? Reconnect" while subscribed, and the shared
 * reliability line (ReminderHelp, with the Android tips) under it.
 *
 * It starts from what it last found on this page (lib/push-status-memory.ts),
 * so coming back to Settings puts the screen back at the box's real height.
 */
type Status = 'idle' | 'requesting' | 'subscribed' | 'notSubscribed' | 'denied' | 'unsupported' | 'error'

/** The part of the box a status shows: Enable push and its busy and retry words are one button. */
function partFor(status: Status): 'subscribed' | 'denied' | 'unsupported' | 'enable' {
  return status === 'subscribed' || status === 'denied' || status === 'unsupported' ? status : 'enable'
}

export default function PushManagementSection() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<Status>(() => {
    const perm = getPushPermissionState()
    if (perm === 'unsupported') return 'unsupported'
    if (perm === 'denied') return 'denied'
    return lastKnownPushStatus() ?? 'idle'
  })
  useEffect(() => {
    if (status === 'subscribed' || status === 'notSubscribed') rememberPushStatus(status)
  }, [status])

  // A tap here can take its own button away: Enable push gives way to the
  // subscribed line, Turn off and a failed Reconnect to Enable push, and a
  // refusal to the line that says notifications are blocked. Focus goes to
  // what takes its place (audit A11Y-05), only after a tap here, never for
  // the check as the box opens.
  const tapped = useRef(false)
  const subscribedRef = useRef<HTMLDivElement>(null)
  const enableRef = useRef<HTMLButtonElement>(null)
  const blockedRef = useRef<HTMLParagraphElement>(null)
  const unsupportedRef = useRef<HTMLParagraphElement>(null)
  useFocusAfterChange(partFor(status), () => {
    if (!tapped.current) return null
    tapped.current = false
    const part = partFor(status)
    return (
      part === 'subscribed' ? subscribedRef : part === 'denied' ? blockedRef : part === 'unsupported' ? unsupportedRef : enableRef
    ).current
  })

  useEffect(() => {
    let cancelled = false
    void hasActiveSubscription().then((has) => {
      if (cancelled) return
      // hasActiveSubscription is false without permission or support, so a
      // blocked or unsupported browser keeps saying so rather than offering
      // "Enable push".
      setStatus((s) => (s === 'denied' || s === 'unsupported' ? s : has ? 'subscribed' : 'notSubscribed'))
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleEnable = async () => {
    // Busy: the button keeps focus (aria-disabled) and ignores the tap.
    if (status === 'requesting') return
    tapped.current = true
    setStatus('requesting')
    const result = await subscribeToPush()
    if (result.ok) setStatus('subscribed')
    else if (result.reason === 'denied') setStatus('denied')
    else if (result.reason === 'unsupported') setStatus('unsupported')
    else setStatus('error')
  }

  const handleDisable = async () => {
    if (!window.confirm(t('settings.pushDisableConfirm'))) return
    tapped.current = true
    setStatus('requesting')
    const ok = await unsubscribeFromPush()
    setStatus(ok ? 'notSubscribed' : 'error')
  }

  // A failed reconnect can leave the browser with no subscription: show
  // Enable again when it's gone.
  const handleReconnectFailed = () => {
    void hasActiveSubscription().then((has) => {
      if (has) return
      tapped.current = true
      setStatus(getPushPermissionState() === 'denied' ? 'denied' : 'notSubscribed')
    })
  }

  return (
    <Card className="mb-3">
      <h3 className="font-display font-bold text-ink-900 mb-1">{t('settings.pushHeader')}</h3>
      {status === 'unsupported' ? (
        // Settings is where the driver looks for notifications, so say why
        // there's nothing to switch on rather than leaving a gap.
        <p ref={unsupportedRef} tabIndex={-1} className="text-xs text-ink-600 leading-relaxed outline-none">
          {t('prefs.pushUnsupported')}
        </p>
      ) : (
        <>
          <p className="text-xs text-ink-600 mb-3 leading-relaxed">{t('settings.pushCopy')}</p>

          {status === 'subscribed' ? (
            <>
              {/* The string starts with its own tick in every language, so
                  no tick icon here: one would show two ticks. */}
              <div
                ref={subscribedRef}
                tabIndex={-1}
                className="mb-3 px-3 py-2 rounded-lg bg-brand-50 border border-brand-200 text-brand-800 text-xs font-medium flex items-center gap-2 outline-none"
              >
                <span className="leading-snug">{t('settings.pushSubscribed')}</span>
              </div>
              <div className="mb-3 -mt-2">
                <PushReconnect onFailed={handleReconnectFailed} />
              </div>
              <button
                type="button"
                onClick={handleDisable}
                className="w-full min-h-[44px] bg-paper-200 hover:bg-paper-300 disabled:opacity-50 text-ink-900 font-semibold py-3 rounded-xl transition-colors"
              >
                {t('settings.pushDisable')}
              </button>
              <p className="text-2xs text-ink-600 mt-2 leading-relaxed">{t('settings.pushDisableNote')}</p>
            </>
          ) : status === 'denied' ? (
            <p ref={blockedRef} tabIndex={-1} className="text-xs text-ink-700 leading-relaxed outline-none">
              {t('settings.pushDenied')}
            </p>
          ) : (
            // aria-disabled, not disabled, while it asks: it keeps focus.
            <button
              ref={enableRef}
              type="button"
              onClick={handleEnable}
              aria-disabled={status === 'requesting'}
              className="w-full min-h-[44px] bg-brand-500 hover:bg-brand-600 aria-disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-colors"
            >
              {status === 'requesting'
                ? t('settings.pushRequesting')
                : status === 'error'
                  ? t('settings.pushErrorRetry')
                  : t('settings.pushEnable')}
            </button>
          )}
        </>
      )}
      {/* The reliability line every reminder feature carries. Calendar
          reminders are reminders too, so an unsupported browser shows it as
          well. This block has its own Reconnect. */}
      <ReminderHelp tone="card" reconnect={false} className="mt-3" />
    </Card>
  )
}
