import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Icon from './Icon'
import PushReconnect from './PushReconnect'
import { ReminderHelp } from './ReminderStatus'
import BackButton from './ui/BackButton'
import { HIT_AREA_44 } from './ui/hit-area'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import {
  getPushPermissionState,
  subscribeToPush,
  getDeviceId,
  hasActiveSubscription,
} from '../lib/push'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  onBack: () => void
  onTryIt: () => void
  /** "Check an evidence file" under the evidence section (design audit F31). */
  onOpenFileCheck?: () => void
}

/**
 * In-app feature showcase, in plain English. Audience: a regular user
 * who just landed on the app and is wondering what's in here. NOT a
 * Reddit tech-bro and NOT a hiring manager — that audience has
 * docs/features.md for the technical inventory.
 *
 * Style guide (preserved across all 9 locales):
 *   - Sentence case headings, second person ("you / your")
 *   - One short sentence per bullet — read aloud, if you stumble, shorten
 *   - Benefits, not features ("get a receipt for your parking spot",
 *     not "cryptographic evidence chain")
 *   - Zero acronyms (no AWS / KMS / API / JSON / etc.)
 *   - One emoji per section, used as a visual anchor, not decoration
 *
 * All content is i18n-driven via the `about.*` namespace. Adding a new
 * language requires translating the keys in src/locales/<lang>.json;
 * no component edits.
 */
export default function AboutFeatures({ onBack, onTryIt, onOpenFileCheck }: Props) {
  const { t } = useTranslation()
  const [pushStatus, setPushStatus] = useState<
    'idle' | 'requesting' | 'subscribed' | 'denied' | 'unsupported' | 'error'
  >(() => {
    // Initial sync state — only the cheaply-knowable things. We deliberately
    // do NOT shortcut to 'subscribed' based on Notification.permission alone,
    // because that permission survives "Clear site data" while the actual
    // PushSubscription doesn't — showing "subscribed" when there's no real
    // subscription leaves users stuck with no way to re-enrol.
    const state = getPushPermissionState()
    if (state === 'unsupported') return 'unsupported'
    if (state === 'denied') return 'denied'
    return 'idle'
  })

  // On mount, async-check whether an actual push subscription exists. Only
  // flip to "subscribed" if BOTH permission is granted AND the SW has a
  // real subscription object. This survives "Clear site data" honestly —
  // permission stays granted, but the missing subscription keeps the
  // Enable button visible so the user can re-enrol.
  useEffect(() => {
    let cancelled = false
    hasActiveSubscription().then((has) => {
      if (cancelled) return
      if (has) setPushStatus('subscribed')
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function handleEnablePush() {
    setPushStatus('requesting')
    const result = await subscribeToPush()
    if (result.ok) {
      setPushStatus('subscribed')
      // Convenience: log the device id so it's easy to copy into a test
      // push call. Removed once the dispatch layer ships.
      // eslint-disable-next-line no-console
      console.log('[ParkProof] push device_id:', getDeviceId())
    } else if (result.reason === 'denied') {
      setPushStatus('denied')
    } else if (result.reason === 'unsupported') {
      setPushStatus('unsupported')
    } else {
      setPushStatus('error')
    }
  }

  // A failed reconnect can leave the browser with no subscription. Re-check,
  // and offer Enable again (as a retry) when it's gone.
  function handleReconnectFailed() {
    void hasActiveSubscription().then((has) => {
      if (!has) setPushStatus(getPushPermissionState() === 'denied' ? 'denied' : 'error')
    })
  }

  // Section ids — order matters (it's the visible order on the page).
  // Each id maps to `about.<id>.title`, `about.<id>.lead`, `about.<id>.items`
  // (array of strings) in the locale file.
  const sections: { id: string; emoji: string }[] = [
    { id: 'scan', emoji: '📸' },
    { id: 'evidence', emoji: '🧾' },
    { id: 'reminders', emoji: '⏰' },
    { id: 'gates', emoji: '🛑' },
    { id: 'appeal', emoji: '✉️' },
    { id: 'kindnesses', emoji: '🌏' },
    { id: 'signIn', emoji: '☁️' },
  ]

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-2xl mx-auto w-full">
      <BackButton onClick={onBack}>{t('common.back')}</BackButton>

      <header className="mb-10">
        <ScreenTitle className="font-display text-4xl font-extrabold text-paper-50 leading-tight mb-3">
          {t('about.title')}
        </ScreenTitle>
        <p className="text-base leading-relaxed max-w-prose" style={{ color: '#A9CFBE' }}>
          {t('about.lead')}
        </p>
      </header>

      {sections.map(({ id, emoji }) => (
        <Fragment key={id}>
          <Section
            emoji={emoji}
            title={t(`about.${id}.title`)}
            lead={t(`about.${id}.lead`)}
            items={
              t(`about.${id}.items`, { returnObjects: true }) as unknown as string[]
            }
          />
          {/* Push-subscribe block rendered as a child of the reminders
              section. Pre-grants browser notification permission so when
              the user later sets a reminder in the actual logging flow,
              the OS doesn't interrupt mid-flow with a permission prompt.
              Web Push is fully shipped (EventBridge scheduler + dispatch
              Lambda), so the previous "(preview)" framing is gone — this
              is the real feature. Skipped entirely on browsers without
              push support so the UI stays honest. */}
          {id === 'reminders' && pushStatus !== 'unsupported' && (
            <PushSubscribeBlock
              pushStatus={pushStatus}
              onEnable={handleEnablePush}
              onReconnectFailed={handleReconnectFailed}
            />
          )}
          {/* Plain-English caveat under the evidence section. The seal proves
              the record hasn't been altered since it was made — it does NOT
              prove the AI read the sign correctly, nor does it oblige a
              council to accept the appeal. Muted, indented to align with the
              section text column so it informs without undercutting the
              feature it sits beneath. */}
          {/* Then the way to check an evidence file someone else gave you
              (design audit F31), in this browser. */}
          {id === 'evidence' && (
            <div className="-mt-6 mb-10 ml-14">
              <p className="text-xs leading-relaxed" style={{ color: '#A9CFBE' }}>
                {t('about.sealCaveat')}
              </p>
              {onOpenFileCheck && (
                <button
                  type="button"
                  onClick={onOpenFileCheck}
                  className="mt-1 text-sm text-[#7BE3A4] hover:text-paper-50 font-medium underline min-h-[44px] inline-flex items-center text-left"
                >
                  {t('fileCheck.title')}
                </button>
              )}
            </div>
          )}
        </Fragment>
      ))}

      {/* Buy-me-a-coffee block. Free-forever tipping surface, opt-in by
          definition — anyone who's read this far has used the app, liked
          it enough to come back to /about, and is browsing leisurely. The
          right moment for a soft ask. New tab so the user doesn't lose
          their place; rel='noopener' for the usual security reason.
          Brand-tinted to match the push-subscribe block above without
          being shouty. The coffee emoji works across all 9 locales — BMC
          is globally recognised as a tipping platform. */}
      <div className="gf-card mb-8 p-5 bg-brand-50">
        <p className="text-sm font-semibold text-ink-900 mb-1">
          {t('about.support.title')}
        </p>
        <p className="text-xs text-ink-700 leading-relaxed mb-3">
          {t('about.support.body')}
        </p>
        {/* 36 px tall: HIT_AREA_44 makes the tap area 44 px without changing the button. */}
        <a
          href="https://buymeacoffee.com/parkproof"
          target="_blank"
          rel="noopener noreferrer"
          className={`${HIT_AREA_44} inline-flex items-center justify-center text-sm font-semibold text-white bg-ink-900 hover:bg-ink-800 px-4 py-2 rounded-xl transition-colors`}
        >
          {t('about.support.button')}
        </a>
      </div>

      {/* Build-in-the-open footer — minimal, no personal identity. GitHub
          link intentionally removed: the linked profile/repo carries name +
          photo, and ParkProof's surface should stay free of that for the
          regular-user audience. People who want to reach the maker can use
          the in-app Feedback form or the listed support email. */}
      <div className="mb-8 pt-4 border-t border-white/10">
        <p className="text-xs leading-relaxed" style={{ color: '#A9CFBE' }}>
          {t('about.footerNote')}
        </p>
      </div>

      <button
        onClick={onTryIt}
        className="w-full bg-brand-500 hover:bg-brand-600 active:bg-brand-700 disabled:bg-brand-300 text-white text-lg font-semibold py-4 rounded-xl shadow-sm shadow-brand-900/10 flex items-center justify-center gap-3 transition-colors mb-4"
      >
        <Icon name="camera" className="w-6 h-6" />
        {t('about.cta')}
      </button>
    </div>
  )
}

interface SectionProps {
  emoji: string
  title: string
  lead: string
  items: string[]
}

/**
 * Push-subscribe callout, rendered inline as a visual child of the
 * Reminders Section. Indented (ml-14) to align with the section's text
 * column, brand-tinted to signal "related to reminders," and uses a
 * negative top margin (-mt-4) to sit immediately under its parent
 * without leaving the rhythm of the surrounding sections.
 *
 * Branching:
 *   subscribed → green confirmation
 *   denied     → instructions for changing the browser permission
 *   error      → retry button
 *   idle / requesting → "Enable notifications" CTA
 */
interface PushSubscribeBlockProps {
  pushStatus: 'idle' | 'requesting' | 'subscribed' | 'denied' | 'unsupported' | 'error'
  onEnable: () => void
  onReconnectFailed: () => void
}

function PushSubscribeBlock({ pushStatus, onEnable, onReconnectFailed }: PushSubscribeBlockProps) {
  const { t } = useTranslation()
  // A tap here can take its own button away: Enable gives way to the
  // subscribed line, a refusal to the blocked line, a failure to Try again,
  // and a failed Reconnect to Try again or the blocked line. Focus goes to
  // what takes its place (audit A11Y-05), only after a tap here.
  const tapped = useRef(false)
  const subscribedRef = useRef<HTMLParagraphElement>(null)
  const deniedRef = useRef<HTMLParagraphElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const enableRef = useRef<HTMLButtonElement>(null)
  const part = pushStatus === 'requesting' ? 'idle' : pushStatus
  useFocusAfterChange(part, () => {
    if (!tapped.current) return null
    tapped.current = false
    return (part === 'subscribed' ? subscribedRef : part === 'denied' ? deniedRef : part === 'error' ? retryRef : enableRef)
      .current
  })
  const enable = () => {
    if (pushStatus === 'requesting') return
    tapped.current = true
    onEnable()
  }
  return (
    <div className="gf-card -mt-4 mb-10 ml-14 p-4 bg-brand-50">
      <p className="text-sm font-semibold text-ink-900 mb-1">
        🔔 {t('about.push.title')}
      </p>
      <p className="text-xs text-ink-700 leading-relaxed mb-3">
        {t('about.push.body')}
      </p>
      {pushStatus === 'subscribed' ? (
        <>
          <p ref={subscribedRef} tabIndex={-1} className="text-xs text-brand-700 font-medium outline-none">
            {t('about.push.subscribed')}
          </p>
          <PushReconnect
            onFailed={() => {
              tapped.current = true
              onReconnectFailed()
            }}
          />
        </>
      ) : pushStatus === 'denied' ? (
        <p ref={deniedRef} tabIndex={-1} className="text-xs text-ink-600 leading-relaxed outline-none">
          {t('about.push.denied')}
        </p>
      ) : pushStatus === 'error' ? (
        // This retry is 30 px tall and Enable below 28 px: HIT_AREA_44
        // makes each tap area 44 px without changing the button.
        <button
          ref={retryRef}
          onClick={enable}
          className={`${HIT_AREA_44} text-xs bg-white hover:bg-paper-50 text-ink-800 px-3 py-1.5 rounded-lg border border-paper-300`}
        >
          {t('about.push.errorRetry')}
        </button>
      ) : (
        // aria-disabled, not disabled, while it asks: it keeps focus.
        <button
          ref={enableRef}
          onClick={enable}
          aria-disabled={pushStatus === 'requesting'}
          className={`${HIT_AREA_44} text-xs bg-brand-500 hover:bg-brand-600 text-white px-3 py-1.5 rounded-lg aria-disabled:opacity-50 font-medium`}
        >
          {pushStatus === 'requesting' ? t('about.push.requesting') : t('about.push.enable')}
        </button>
      )}
      {/* The reliability line every reminder feature carries. */}
      <ReminderHelp tone="card" reconnect={false} className="mt-3" />
    </div>
  )
}

function Section({ emoji, title, lead, items }: SectionProps) {
  // Defensive — if a translator hasn't filled in the items array yet,
  // render nothing for the list rather than crashing on .map().
  const list = Array.isArray(items) ? items : []
  return (
    <section className="mb-10">
      <header className="flex items-start gap-3 mb-3">
        <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-brand-50 shrink-0 mt-0.5 text-xl">
          <span aria-hidden>{emoji}</span>
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-xl font-extrabold text-paper-50 leading-tight">
            {title}
          </h2>
          <p className="text-sm leading-relaxed mt-1" style={{ color: '#A9CFBE' }}>{lead}</p>
        </div>
      </header>
      <ul className="space-y-2 mt-3">
        {list.map((item) => (
          <li
            key={item}
            className="flex items-start gap-2 text-sm leading-relaxed text-paper-50"
          >
            <span className="text-[#7BE3A4] shrink-0 mt-0.5" aria-hidden>
              ✓
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
