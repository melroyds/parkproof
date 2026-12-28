import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { ParkingSession } from '../types'
import { formatRelativeLocalized } from '../lib/time-format'
import { useSessionPhoto } from '../lib/use-session-photo'
import { PhotoMissingNote } from './RecordPhoto'
import SignWords from './SignWords'
import { HIT_AREA_44 } from './ui/hit-area'

interface Props {
  session: ParkingSession
  distanceMeters: number
  onReuse: () => void
  onDismiss: () => void
}

export default function ReuseCard({ session, distanceMeters, onReuse, onDismiss }: Props) {
  const { t } = useTranslation()
  // Frozen at mount — "scanned 5 minutes ago" doesn't need live ticking; the
  // user is looking at the card for seconds, not minutes.
  const [age] = useState(() =>
    formatRelativeLocalized(Date.now() - new Date(session.arrived_at).getTime(), t),
  )
  const bulletItems = session.observations.flatMap((g) => g.items).slice(0, 4)
  // Through the photo store for new records, the legacy field for old ones.
  const signPhoto = useSessionPhoto(session, 'sign')
  // A re-check reuses the sign photo. Without it (bytes not on this device,
  // or stripped by quota recovery) the button would do nothing, so it isn't
  // offered; the card keeps the note and Dismiss. Nor while the photo is
  // still loading: that can include a cloud fetch, and a tap then would
  // look dead for seconds.
  const canReuse = signPhoto.status === 'available'

  return (
    <section className="gf-card mb-6 bg-brand-50 p-5">
      <div className="flex items-baseline justify-between mb-3 gap-2">
        <h3 className="font-display font-bold text-ink-900 text-lg leading-tight">
          {t('reuse.scannedHere', { age })}
        </h3>
        <span className="text-2xs uppercase tracking-widest font-semibold text-brand-700 shrink-0 tnum mt-1 mr-1">
          {t('reuse.metersAway', { meters: Math.round(distanceMeters) })}
        </span>
      </div>

      {signPhoto.status === 'available' ? (
        <img
          src={signPhoto.src}
          alt={t('reuse.signPhotoAlt')}
          className="w-full h-32 object-contain rounded-lg mb-3 border border-paper-300 bg-white"
        />
      ) : signPhoto.status === 'missing' ? (
        <div className="mb-3">
          <PhotoMissingNote sha256={signPhoto.sha256} signed={signPhoto.signed} />
        </div>
      ) : (
        <div className="w-full h-32 rounded-lg mb-3 border border-paper-300 bg-white" aria-hidden="true" />
      )}

      <p className="text-xs uppercase tracking-widest font-semibold text-ink-600 mb-2">
        {t('reuse.bulletsHeader')}
      </p>
      <ul className="space-y-1 mb-4">
        {bulletItems.map((item, i) => (
          <li key={i} className="flex gap-2 text-sm text-ink-900">
            <span className="text-brand-500 select-none">•</span>
            {/* The sign's words, which the reader writes in English (audit A11Y-06), with the
                accessible parking symbol as its icon (F23). Observations aren't signed, so
                they show as the result screen shows them. */}
            <SignWords text={item} />
          </li>
        ))}
      </ul>

      {session.chosen_label && (
        <p className="text-xs text-ink-600 mb-3">
          <Trans
            i18nKey="reuse.youParked"
            values={{ side: session.chosen_label }}
            components={{ strong: <span className="font-semibold text-ink-900" /> }}
          />
        </p>
      )}

      <p className="text-xs text-ink-700 mb-4">{t('reuse.matchCopy')}</p>

      {/* Both 42 px tall: HIT_AREA_44 makes each tap area 44 px without
          changing the buttons. */}
      <div className="flex gap-2">
        <button
          onClick={onDismiss}
          className={`${HIT_AREA_44} flex-1 bg-white border border-paper-300 hover:border-ink-600 text-ink-900 font-medium py-2.5 rounded-xl transition-colors text-sm`}
        >
          {t('reuse.dismiss')}
        </button>
        {canReuse && (
          <button
            onClick={onReuse}
            className={`${HIT_AREA_44} flex-1 bg-brand-700 hover:bg-brand-600 active:bg-brand-700 disabled:bg-brand-300 text-white font-semibold py-2.5 rounded-xl transition-colors text-sm`}
          >
            {t('reuse.useThisRead')}
          </button>
        )}
      </div>
    </section>
  )
}
