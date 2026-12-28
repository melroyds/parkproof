import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { ParkingSession } from '../types'
import { useNow } from '../lib/use-now'
import { useLiveRecords } from '../lib/use-records-version'
import { recordStatus } from '../lib/record-status'
import { sessionTimezone } from '../lib/timezone'
import { isNoSignReadRecord } from '../lib/sign-result'
import { HISTORY_HEADING_ID } from '../lib/focus-targets'
import { getWorkday, isActiveRecord } from '../lib/storage'
import { clearStorageNotice, useStorageNotice } from '../lib/storage-notice'
import { deviceTimeZone } from '../lib/recurring'
import { formatInZone } from '../lib/time-format'
import { useFocusAfterChange } from '../lib/use-focus-after-change'
import { historyEntries } from '../lib/workday-flow'
import Icon from './Icon'
import VerifiedSeal from './VerifiedSeal'
import BackButton from './ui/BackButton'
import { RecordThumbnail } from './RecordPhoto'
import { DEV_KEY_ALIAS } from '../lib/evidence-chain'
import ScreenTitle from './ui/ScreenTitle'

/** Stands in for {{when}} while a notice sentence is split around its date: no translation contains it. */
const WHEN_MARK = '\uE000'

/**
 * A storage notice sentence with its date marked as English. Dates are
 * written in en-AU in every app language until the audit's F25 brings
 * dates in the reader's language, so inside a Greek or Hindi sentence a
 * screen reader would read "Sun 27 Dec 2026" in the page's own voice
 * (audit A11Y-06; the UI review of the fixes). `sentence` is the
 * translation with WHEN_MARK where the date goes.
 */
function WithEnglishDate({ sentence, when }: { sentence: string; when: string }) {
  const [before, after, ...rest] = sentence.split(WHEN_MARK)
  if (after === undefined || rest.length > 0) return <>{sentence.split(WHEN_MARK).join(when)}</>
  return (
    <>
      {before}
      <span lang="en">{when}</span>
      {after}
    </>
  )
}

/** Thumbnail priority for a row: the sign photo, then the surroundings photo, then the car photo. */
const THUMB_ROLES = ['sign', 'ambient', 'car'] as const

interface Props {
  onBack: () => void
  onOpen: (session: ParkingSession) => void
  /**
   * Workday mode (T6b item 5, behind VITE_FEATURE_WORKDAY): with this
   * passed, a workday's stops fold into one row ("Workday, 3 stops") that
   * opens the workday view. Without it every record is its own row.
   */
  onOpenWorkday?: (workdayId: string) => void
}

function statusFor(
  session: ParkingSession,
  now: number,
  t: TFunction,
  timeZone: string,
): { label: string; color: string } {
  // An ended record reads "Ended ..." even if its expiry is still ahead.
  const status = recordStatus(session, now, t, timeZone)
  if (status.kind !== 'counting') return { label: status.label, color: 'text-ink-600' }
  const color =
    status.urgency === 'urgent' || status.urgency === 'expired'
      ? 'text-accent-700 font-bold'
      : status.urgency === 'warning'
        ? 'text-accent-600'
        : 'text-brand-700'
  return { label: status.label, color }
}

/** One History row for a whole workday: its first stop's date, the stop count, the newest stop's address. */
function WorkdayRow({
  legs,
  workdayId,
  now,
  onOpen,
}: {
  legs: ParkingSession[]
  workdayId: string
  now: number
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const first = legs[0]
  const last = legs[legs.length - 1]
  const timeZone = sessionTimezone(first?.location ?? null)
  const stored = getWorkday(workdayId)
  // The workday's own state when it's on this device; otherwise (its stops
  // came from the cloud) in progress while any stop is.
  const active = stored ? stored.status !== 'ended' : legs.some((l) => isActiveRecord(l, now))
  const arrival = first ? new Date(first.arrived_at) : null
  return (
    <button onClick={onOpen} className="gf-card text-left bg-white hover:bg-paper-50 p-4 transition-colors">
      <div className="flex items-start gap-3">
        <div className="w-16 h-16 rounded-lg border border-paper-300 bg-brand-50 flex items-center justify-center flex-none">
          <Icon name="briefcase" className="w-7 h-7 text-brand-700" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-ink-900 truncate">{t('workday.history.row', { count: legs.length })}</p>
          {arrival && (
            <p className="text-xs text-ink-700 mt-0.5">
              {arrival.toLocaleDateString('en-AU', { timeZone, weekday: 'short', day: 'numeric', month: 'short' })}
            </p>
          )}
          {last?.location?.address && <p className="text-xs text-ink-700 mt-0.5 truncate">{last.location.address}</p>}
          <p className={`text-xs font-semibold mt-1 ${active ? 'text-brand-700' : 'text-ink-600'}`}>
            {active ? t('workday.status.active') : t('workday.status.ended')}
          </p>
        </div>
      </div>
    </button>
  )
}

export default function SessionHistory({ onBack, onOpen, onOpenWorkday }: Props) {
  const { t } = useTranslation()
  // Re-read on every records change, so a signature or a cloud pull that
  // lands while History is open shows up without leaving the screen.
  const sessions = useLiveRecords()
  const now = useNow()
  // What quota recovery deleted on this device to make space, kept until the
  // driver closes it here (audit A11Y-09, lib/storage-notice.ts): the toast
  // that said so may never have been seen. The time is the phone's own, in
  // en-AU like every date in the app, so it is marked as English.
  const storageNotice = useStorageNotice()
  const storageWhen = storageNotice ? formatInZone(storageNotice.at, deviceTimeZone(), { withYear: true }) : ''
  // Close takes the notice and itself off the page: focus goes to the title.
  useFocusAfterChange(storageNotice !== null, (wasShown) => (wasShown ? document.getElementById(HISTORY_HEADING_ID) : null))

  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onBack}>{t('common.backToHome')}</BackButton>

      <ScreenTitle
        id={HISTORY_HEADING_ID}
        tabIndex={-1}
        className="font-display text-3xl font-extrabold text-paper-50 mb-1 outline-none"
      >
        {t('history.header')}
      </ScreenTitle>
      <p className="text-sm mb-6 leading-relaxed" style={{ color: '#A9CFBE' }}>{t('history.intro')}</p>

      {storageNotice && (
        <div className="mb-6 bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex flex-col gap-2 min-w-0">
            {storageNotice.evicted > 0 && (
              <p className="text-sm text-amber-900 leading-snug">
                <WithEnglishDate
                  sentence={t('history.storageEvicted', { count: storageNotice.evicted, when: WHEN_MARK })}
                  when={storageWhen}
                />
              </p>
            )}
            {storageNotice.trimmedPhotosFrom > 0 && (
              <p className="text-sm text-amber-900 leading-snug">
                <WithEnglishDate
                  sentence={t('history.storagePhotos', { count: storageNotice.trimmedPhotosFrom, when: WHEN_MARK })}
                  when={storageWhen}
                />
              </p>
            )}
          </div>
          {/* The same 44 px box as the banners' Close on Home: its negative
              margins reach into the notice's padding and the gap. */}
          <button
            onClick={clearStorageNotice}
            className="text-sm font-semibold text-brand-700 hover:text-brand-800 underline shrink-0 min-h-[44px] -my-3 px-3 -mx-3"
          >
            {t('common.close')}
          </button>
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="gf-card bg-white p-8 text-center">
          <img
            // BASE_URL-aware so the asset resolves correctly under the
            // /app/ mount after the two-app cutover.
            src={`${import.meta.env.BASE_URL}empty-history.svg`}
            alt=""
            className="w-44 h-auto mx-auto mb-3 select-none pointer-events-none"
            aria-hidden
          />
          <p className="text-ink-900 font-display font-bold">{t('history.emptyTitle')}</p>
          <p className="text-xs text-ink-600 mt-1 leading-relaxed">{t('history.emptyHelp')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {historyEntries(sessions, !!onOpenWorkday).map((entry) => {
            if (entry.kind === 'workday') {
              return (
                <WorkdayRow
                  key={`workday-${entry.workday_id}`}
                  legs={entry.legs}
                  workdayId={entry.workday_id}
                  now={now}
                  onOpen={() => onOpenWorkday?.(entry.workday_id)}
                />
              )
            }
            const s = entry.session
            // One zone for the whole row (the record's own, as on the record
            // screen), so arrival and "Ended ..." can't disagree.
            const timeZone = sessionTimezone(s.location)
            const status = statusFor(s, now, t, timeZone)
            const arrival = new Date(s.arrived_at)
            return (
              <button
                key={s.id}
                onClick={() => onOpen(s)}
                className="gf-card text-left bg-white hover:bg-paper-50 p-4 transition-colors"
              >
                <div className="flex items-start gap-3">
                  {/* Thumbnail priority for the row: sign photo (translated
                      records) → surroundings photo (no-sign) → car photo →
                      placeholder square (no photo, or its bytes aren't on
                      this device). Read through the photo store for new
                      records. */}
                  <RecordThumbnail
                    session={s}
                    roles={THUMB_ROLES}
                    className="w-16 h-16 object-cover rounded-lg border border-paper-300 flex-none"
                    fallback={
                      <div className="w-16 h-16 rounded-lg border border-paper-300 bg-paper-100 flex items-center justify-center flex-none">
                        <Icon name="pin" className="w-7 h-7 text-ink-400" />
                      </div>
                    }
                  />
                  <div className="flex-1 min-w-0">
                    {/* A read-only copy from someone's share link (T7). */}
                    {s.shared_from && (
                      <span className="inline-flex items-center gap-1 mb-1 text-2xs font-semibold uppercase tracking-wider text-brand-800 bg-brand-50 border border-brand-200 rounded-full px-2 py-0.5">
                        <Icon name="share" className="w-3 h-3" strokeWidth={2.25} />
                        {t('share.badge')}
                      </span>
                    )}
                    <div className="flex items-center gap-1.5 min-w-0">
                      {s.signature && (
                        <VerifiedSeal
                          size={16}
                          glow={false}
                          className="flex-none"
                          label={
                            s.signature.key_alias === DEV_KEY_ALIAS
                              ? t('session.devKeySigned')
                              : t('common.signedSeal')
                          }
                        />
                      )}
                      <p className="font-medium text-ink-900 truncate">
                        {arrival.toLocaleDateString('en-AU', {
                          timeZone,
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                        })}
                        {' · '}
                        {arrival.toLocaleTimeString('en-AU', {
                          timeZone,
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                    {s.location?.address && (
                      <p className="text-xs text-ink-700 mt-0.5 truncate">{s.location.address}</p>
                    )}
                    {/* The sign's rules are the reader's English (audit A11Y-06). */}
                    <p className="text-xs text-ink-600 mt-0.5 line-clamp-2">
                      {s.no_sign ? (
                        t(isNoSignReadRecord(s) ? 'unclearSign.noSignReadLabel' : 'history.noSignBadge')
                      ) : (
                        <span lang="en">{s.rules}</span>
                      )}
                    </p>
                    <p className={`text-xs font-semibold mt-1 ${status.color}`}>{status.label}</p>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
