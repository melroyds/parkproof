import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ParkingSession } from '../types'
import { formatCountdownLocalized, formatElapsedLocalized } from '../lib/countdown'
import { useNow } from '../lib/use-now'
import { formatExpiryAbsolute } from '../lib/time-format'
import { useAppLanguage } from '../lib/use-app-language'
import { sessionTimezone } from '../lib/timezone'
import { estimateWalkBack, navigationUrl, type WalkBackEstimate } from '../lib/walk-back'
import { useSessionPhoto } from '../lib/use-session-photo'
import { isNoSignReadRecord } from '../lib/sign-result'
import Icon from './Icon'
import { HIT_AREA_44 } from './ui/hit-area'

interface Props {
  session: ParkingSession
  /** How many *additional* active sessions exist beyond this one. 0 hides the pill. */
  extraCount: number
  onOpen: (session: ParkingSession) => void
  /**
   * Tapped when the "+N more" pill is clicked. Required when `extraCount > 0`;
   * without it the pill renders as a non-interactive badge (still informative,
   * but no longer a UX lie pretending to be a tap target).
   */
  onShowMore?: () => void
  /**
   * Tapped when the user signals "I've left". The card calls this with the
   * record; App opens the departure sheet and, on "Confirm I've left", runs
   * the one end path, so the card stays pure-presentation.
   */
  onEndSession?: (session: ParkingSession) => void
  /**
   * Tapped when the user wants to re-verify "am I still legal?" without walking
   * back to the sign. Runs the smart re-scan (text-only refresh) on this
   * session's prior reading. Only meaningful for sign-bearing sessions, so the
   * card hides the button for no-sign / photo-less sessions.
   */
  onRecheck?: (session: ParkingSession) => void
  /**
   * "Share where the car is" (T7). The home card gains only this Share icon
   * (T4 item 9). Tapping it makes App open the share sheet, which asks
   * before any link is made. No icon without it.
   */
  onShare?: (session: ParkingSession) => void
}

/**
 * Per-urgency styling. The calm/normal tier is now a translucent "glass" panel
 * that sits on the dark-vault home surface — premium register A. Its countdown
 * numerals glow mint (the jewel). Amber + red urgency tiers stay as genuine
 * solid warning/stop hues for the <=60min / <=15min / expired boundaries, with
 * white numerals for contrast — urgency must never be muted into glass.
 *
 * `glass` flags the normal tier so the JSX can opt the numerals + live dot into
 * mint and apply the inline translucent panel style.
 */
const URGENCY_STYLES = {
  normal: {
    surface: '',
    glass: true,
    iconRing: 'bg-white/10',
  },
  warning: {
    surface: 'bg-amber-700',
    glass: false,
    iconRing: 'bg-white/25',
  },
  urgent: {
    surface: 'bg-red-700',
    glass: false,
    iconRing: 'bg-white/20',
  },
  expired: {
    surface: 'bg-ink-900',
    glass: false,
    iconRing: 'bg-white/15',
  },
} as const

/**
 * Best-effort current-position fetch with a short timeout and cached fallback.
 * If the browser denies or times out, returns null — the card then hides the
 * distance line but the deep-link button still works (navigation app handles
 * the routing once it has the user's location).
 */
function useCurrentPosition(): { lat: number; lng: number } | null {
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return
    let cancelled = false
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!cancelled) setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude })
      },
      // Silent failure — the card degrades gracefully without coords.
      () => {},
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    )
    return () => {
      cancelled = true
    }
  }, [])
  return coords
}

export default function ActiveSessionCard({
  session,
  extraCount,
  onOpen,
  onShowMore,
  onEndSession,
  onRecheck,
  onShare,
}: Props) {
  const { t } = useTranslation()
  // Times in the app's language (design audit F25).
  const language = useAppLanguage()
  // 30s tick is enough granularity for minute-level countdowns; the totalMinutes
  // value only ever shifts by ±1 per tick at the boundary, which matches what a
  // human glancing at the card cares about.
  const now = useNow(30_000)
  const currentPosition = useCurrentPosition()
  // Re-check reuses the sign photo: offered only once the photo is here.
  // Not when the record has none, or its bytes aren't on this device (the
  // tap would only open the scan screen with no word why), nor while it is
  // still loading (that can include a cloud fetch, and the tap would look
  // dead until it finished).
  const signPhoto = useSessionPhoto(session, 'sign')
  const canRecheckPhoto = signPhoto.status === 'available'

  // Two flavours of active session:
  //  - expiry-bearing: countdown + "Move by" line, traditional urgency colours
  //  - open-ended (no-sign, no expires_at): elapsed time + "no posted restrictions",
  //    always rendered in the neutral 'normal' colour because there's no urgency
  const hasExpiry = !!session.expires_at
  const expiresMs = hasExpiry ? new Date(session.expires_at as string).getTime() : null
  // Localized variant — gives us "{{hours}}h {{mins}}m left" translated to
  // the active locale (zh-CN renders "剩余 {{hours}} 小时 {{mins}} 分钟" etc).
  // Was previously the legacy English-only formatCountdown, which left the
  // word "left" untranslated on every non-English home screen.
  const countdown = hasExpiry ? formatCountdownLocalized((expiresMs as number) - now, t) : null
  const elapsed = !hasExpiry
    ? formatElapsedLocalized(now - new Date(session.arrived_at).getTime(), t)
    : null
  const style = URGENCY_STYLES[countdown?.urgency ?? 'normal']
  const timeZone = sessionTimezone(session.location)
  const expiryLabel = hasExpiry
    ? formatExpiryAbsolute(session.expires_at as string, {
        now: new Date(now),
        timeZone,
        language,
      })
    : null
  // Past its expiry but the driver hasn't tapped "I've left". Home keeps the
  // card for a while (see loadActiveSessions) and makes "I've left" the
  // primary action, since the countdown no longer has anything to say.
  const isExpired = hasExpiry && countdown!.urgency === 'expired'
  // Spoken status (card aria-label) carries the full time and date.
  const statusLabel = isExpired
    ? t('active.expiredAt', { time: expiryLabel!.combined })
    : hasExpiry
      ? countdown!.label
      : elapsed!.label
  // The big display slot is sized for short values ("1h 20m left"), so an
  // expired card shows only the time there; the date moves to the subline.
  const bigLabel = isExpired ? t('active.expiredAt', { time: expiryLabel!.time }) : statusLabel

  const addressLine =
    session.location?.address ??
    (session.location
      ? `${session.location.lat.toFixed(4)}, ${session.location.lng.toFixed(4)}`
      : t('active.lastLoggedSpot'))

  // App's departure sheet asks before anything is stored (and names the
  // time a late tap will record).
  const confirmEnd = () => {
    onEndSession?.(session)
  }

  // Only show a useful walk-back when we have both the user's current position
  // AND the session's saved location.
  const walkBack: WalkBackEstimate | null = currentPosition
    ? estimateWalkBack(session, currentPosition)
    : null
  // Hide the line at very small distances (≤30m) — "you're basically there"
  // doesn't need its own UI element.
  const walkBackVisible = walkBack && walkBack.distanceMeters > 30
  const mapsUrl = navigationUrl(session)

  // The `+N more` pill and the Share icon can't sit inside the "open details"
  // button: a button inside a button is invalid HTML, and the outer one
  // swallows the tap. They sit in the heading's own row instead (audit
  // RESP-04), and the open button is stretched over the heading and the
  // countdown, under them (see the return below).
  const morePill =
    extraCount > 0 ? (
      onShowMore ? (
        <button
          type="button"
          onClick={onShowMore}
          aria-label={t('active.morePillAria', { count: extraCount })}
          className="text-2xs font-semibold uppercase tracking-wider bg-white/20 hover:bg-white/30 active:bg-white/25 rounded-full px-2.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center transition-colors shrink-0"
        >
          {t('active.morePill', { count: extraCount })}
        </button>
      ) : (
        // Render as a non-interactive badge when no handler is wired in — keeps
        // the count visible without pretending to be tappable.
        <span
          aria-hidden
          className="text-2xs font-semibold uppercase tracking-wider bg-white/20 rounded-full px-2.5 py-1 shrink-0"
        >
          {t('active.morePill', { count: extraCount })}
        </span>
      )
    ) : null
  // The Share icon (T7 wires it) sits beside the pill, top right, outside
  // the card's "open" button for the same reason. Its name is the share
  // sheet's title, so the icon and the sheet it opens agree.
  const shareButton = onShare ? (
    <button
      type="button"
      onClick={() => onShare(session)}
      aria-label={t('share.action')}
      aria-haspopup="dialog"
      className="bg-white/10 hover:bg-white/20 active:bg-white/15 rounded-full min-h-[44px] min-w-[44px] inline-flex items-center justify-center transition-colors shrink-0"
    >
      <Icon name="share" className="w-5 h-5" strokeWidth={2.25} />
    </button>
  ) : null
  // Share and "+N more", in the heading's row, top right. The heading takes
  // the width they leave. Where that would be too little for it (a small
  // phone with two records, or 200% text), they wrap under the heading
  // instead of sitting over it, and on the narrowest screens the pill under
  // the icon.
  const controls =
    morePill || shareButton ? (
      <div className="relative z-20 order-2 ml-auto flex flex-wrap items-center justify-end gap-2">
        {shareButton}
        {morePill}
      </div>
    ) : null

  return (
    <div
      className={`gf-card-lg w-full p-5 text-white relative ${style.surface}`}
      style={
        style.glass
          ? {
              background: 'rgba(255,255,255,0.055)',
              borderColor: 'rgba(123,227,164,0.22)',
            }
          : isExpired
            ? {
                // The expired tier's ink surface sits close to the vault, and
                // it can stay up for 12 h, so give it a visible edge. An inset
                // ring, because .gf-card-lg's clip-path cuts outer shadows and
                // the card has no border width.
                borderColor: 'transparent',
                boxShadow: 'inset 0 0 0 1.5px rgba(255,255,255,0.28)',
              }
            : { borderColor: 'transparent' }
      }
    >
      {/* The top region. Its tap target, open the record, is the button
          stretched over the heading and the countdown (z-10), under Share
          and "+N more" (z-20), so a tap on any of the words opens the record
          as before, and none of them runs under the two. Its name carries
          what those words say, so a screen reader skips them (aria-hidden),
          as it skipped them inside the button. It comes before them, so
          peer-active presses them in. Share and "+N more" come first of
          all, so Tab and a screen reader still reach them before it. */}
      <div className="relative flex flex-wrap items-start gap-x-1 gap-y-2">
        {controls}
        <button
          type="button"
          onClick={() => onOpen(session)}
          className="peer absolute -inset-1 z-10 rounded-xl"
          aria-label={t('active.cardAria', {
            address: addressLine,
            status: statusLabel,
          })}
        />
        <div
          aria-hidden
          className="order-1 flex-[1_1_11rem] min-w-0 flex flex-wrap items-start gap-3 wrap-anywhere max-[18.75em]:hyphens-auto transition-transform peer-active:scale-[0.99]"
        >
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${style.iconRing}`}
          >
            <Icon name="pin" className="w-6 h-6" strokeWidth={2.25} />
          </div>
          <div className="flex-[1_1_6rem] min-w-0">
            <p className="text-xs font-semibold uppercase tracking-widest text-white">
              {/* The live dot, in the urgency's colour. A still "CURRENTLY
                  PARKED" can read as stale while the countdown below
                  ticks, so the dot pings three times as the card appears,
                  4.5 s in all, then stays still: hours of motion on the
                  most-glanced screen were too much (audit A11Y-17, WCAG
                  2.2.2). With reduced motion it never pings. In the line
                  of text, so a label that wraps uses the card's full width
                  on its next line. */}
              <span className="relative inline-flex w-2 h-2 mr-1.5 align-middle">
                <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 motion-safe:animate-[ping_1.5s_cubic-bezier(0,0,0.2,1)_3] ${style.glass ? 'bg-[#7BE3A4]' : 'bg-white'}`} />
                <span className={`relative inline-flex rounded-full h-2 w-2 ${style.glass ? 'bg-[#7BE3A4]' : 'bg-white'}`} />
              </span>
              {t('active.currentlyParked')}
            </p>
            <p className="font-display text-base font-bold leading-tight truncate mt-0.5">
              {addressLine}
            </p>
          </div>
        </div>

        <div aria-hidden className="order-3 basis-full mt-2 wrap-anywhere max-[18.75em]:hyphens-auto transition-transform peer-active:scale-[0.99]">
          <p
            className={`font-display tnum text-3xl font-extrabold tracking-tight ${style.glass ? 'text-[#7BE3A4]' : ''}`}
            style={style.glass ? { textShadow: '0 0 18px rgba(123,227,164,0.45)' } : undefined}
          >
            {bigLabel}
          </p>
          {isExpired && expiryLabel!.dayDate && (
            <p className="mt-1 text-sm text-white font-semibold tnum">{expiryLabel!.dayDate}</p>
          )}
          <p className="mt-1 text-sm text-white font-semibold">
            {isExpired
              ? t('active.expiredHint')
              : hasExpiry
                ? t('active.moveBy', { time: expiryLabel!.combined })
                : isNoSignReadRecord(session)
                  ? t('unclearSign.noSignReadLabel')
                  : t('active.noPostedRestrictions')}
          </p>
          {/* "🔔 Next ping: 4:25 PM" — closes the visibility gap the user
              flagged: previously, after setting reminders, the only way to
              see WHEN they'd fire was opening the calendar app. Now the
              soonest future scheduled push is visible right on the most-
              glanced surface. Hidden when no future reminders are queued. */}
          {(() => {
            if (!session.push_reminders || session.push_reminders.length === 0)
              return null
            const upcoming = session.push_reminders
              .map((r) => new Date(r.fire_at))
              .filter((d) => Number.isFinite(d.getTime()) && d.getTime() > now)
              .sort((a, b) => a.getTime() - b.getTime())[0]
            if (!upcoming) return null
            const label = formatExpiryAbsolute(upcoming, {
              now: new Date(now),
              timeZone,
              language,
            }).combined
            return (
              <p className="mt-1 text-xs text-white font-medium inline-flex items-center gap-1">
                <Icon name="bell" className="w-3 h-3" strokeWidth={2.25} />
                {t('active.nextPing', { when: label })}
              </p>
            )
          })()}
        </div>
      </div>

      {/* Re-check now — delivers the landing page's "one-tap re-check ... no
          walking back to the sign" promise from the most-glanced surface,
          instead of burying it three taps deep inside the scan screen. Only
          for sign-bearing sessions: the smart re-scan reuses the prior sign
          reading, which no-sign / photo-less sessions don't have. */}
      {/* Expired and not ended: "I've left" is the primary action. Re-check
          is hidden here, because re-checking would log a new record with a
          new arrival time for a car that may not have moved. */}
      {isExpired && onEndSession && (
        <button
          type="button"
          onClick={confirmEnd}
          aria-label={t('active.iveLeftAria')}
          aria-haspopup="dialog"
          className="mt-4 w-full bg-paper-50 hover:bg-white active:bg-paper-100 text-ink-900 font-semibold text-sm px-4 py-3 min-h-[44px] rounded-xl transition-colors inline-flex items-center justify-center gap-2"
        >
          <Icon name="check" className="w-4 h-4" strokeWidth={2.5} />
          {t('active.iveLeft')}
        </button>
      )}

      {/* 40 px tall: HIT_AREA_44 makes the tap area 44 px without changing
          the button. The same for Walk back below, also 40 px, and I've
          left, 32 px. */}
      {onRecheck && !isExpired && canRecheckPhoto && !session.no_sign && (
        <button
          type="button"
          onClick={() => onRecheck(session)}
          aria-label={t('active.recheckSub')}
          className={`${HIT_AREA_44} mt-4 w-full bg-white/20 hover:bg-white/30 active:bg-white/25 text-white font-semibold text-sm px-4 py-2.5 rounded-xl transition-colors inline-flex items-center justify-center gap-2`}
        >
          <Icon name="camera" className="w-4 h-4" strokeWidth={2.25} />
          {t('active.recheckNow')}
        </button>
      )}

      {/* Walk-back footer — distance + deep-link to navigation app. Anchor
          element so screen readers announce it as a link and the click opens
          the user's default maps app rather than a new tab. Where the words
          would get under 80 px beside it (200% text), the link wraps under
          them, and its own label can wrap too (audit RESP-04, RESP-08). */}
      {mapsUrl && (
        <div className="mt-4 pt-4 border-t border-white/20 flex flex-wrap items-center gap-x-3 gap-y-2 wrap-anywhere">
          <div className="flex-[1_1_5rem] min-w-0">
            {walkBackVisible ? (
              <>
                <p className="font-display tnum text-lg font-bold leading-none">
                  {t('active.distanceAway', { distance: walkBack!.distanceLabel })}
                </p>
                <p className="text-xs text-white mt-1">
                  {t('active.walkMinutes', { count: walkBack!.minutes })}
                </p>
              </>
            ) : (
              <>
                <p className="font-display text-base font-bold leading-tight">
                  {t('active.walkBack')}
                </p>
                <p className="text-xs text-white mt-0.5">
                  {walkBack
                    ? t('active.alreadyThere')
                    : t('active.walkBackOpens')}
                </p>
              </>
            )}
          </div>
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className={`${HIT_AREA_44} ml-auto text-center bg-white/20 hover:bg-white/30 active:bg-white/25 text-white font-semibold text-sm px-4 py-2.5 rounded-xl transition-colors`}
            aria-label={
              walkBackVisible
                ? t('active.walkBackAriaDistance', {
                    distance: walkBack!.distanceLabel,
                    count: walkBack!.minutes,
                  })
                : t('active.walkBackAria')
            }
          >
            {t('active.walkBackButton')}
          </a>
        </div>
      )}

      {/* "I've left" — explicit end-of-session affordance. Required for
          no-sign sessions (they have no natural expiry) but useful on
          expiry-bearing sessions too when the user leaves early. Sits below
          walk-back so it's discoverable without competing with the more-
          frequent "find my car" intent. The tap opens App's departure
          sheet, which asks first and captures where the phone is. */}
      {onEndSession && !isExpired && (
        <div
          className={`flex justify-end ${
            mapsUrl ? 'mt-3 pt-3 border-t border-white/20' : 'mt-4 pt-4 border-t border-white/20'
          }`}
        >
          <button
            type="button"
            onClick={confirmEnd}
            className={`${HIT_AREA_44} text-white hover:text-white text-xs font-semibold uppercase tracking-wider px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 active:bg-white/15 transition-colors inline-flex items-center gap-1.5`}
            aria-label={t('active.iveLeftAria')}
            aria-haspopup="dialog"
          >
            <Icon name="check" className="w-3.5 h-3.5" strokeWidth={2.5} />
            {t('active.iveLeft')}
          </button>
        </div>
      )}
    </div>
  )
}
