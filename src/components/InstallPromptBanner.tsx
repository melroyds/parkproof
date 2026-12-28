import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import Icon from './Icon'
import {
  androidInstallHintAvailable,
  dismissAndroidInstallHint,
  dismissInstallOffer,
  installOfferAvailable,
  promptInstall,
  subscribeInstallOffer,
} from '../lib/install-offer'

const GLASS = { background: 'rgba(255,255,255,0.055)' }

/**
 * "Install ParkProof" on Android browsers that offer it (Chrome; never
 * Samsung Internet, see src/lib/install-offer.ts): the browser's own install
 * dialog behind a clearly branded offer (install-offer.ts catches the
 * browser's event from startup).
 *
 * In an Android browser that makes no offer of its own but has the item in
 * its menu (Firefox, Edge, Opera, DuckDuckGo), a hint that points at the
 * menu takes its place when no offer has come within a few seconds of
 * startup (AndroidInstallHint). Never in Chrome, where no offer means an
 * incognito tab with no such item, or ParkProof installed already. The
 * two never show together: an offer that comes later replaces the hint.
 *
 * Home renders it in its own flow, under the menu. It used to float over
 * every screen, fixed to the bottom, where it covered each screen's bottom
 * buttons (Translate, Done) until it was closed.
 *
 * iOS Safari never fires the event; IosInstallHint covers it.
 */
export default function InstallPromptBanner() {
  const { t } = useTranslation()
  const available = useSyncExternalStore(subscribeInstallOffer, installOfferAvailable, () => false)
  const hint = useSyncExternalStore(subscribeInstallOffer, androidInstallHintAvailable, () => false)
  const [installing, setInstalling] = useState(false)

  if (!available) return hint ? <AndroidInstallHint /> : null

  const install = async () => {
    if (installing) return
    setInstalling(true)
    try {
      await promptInstall()
    } finally {
      setInstalling(false)
    }
  }

  return (
    <div
      className="gf-card w-full mt-4 text-paper-50 min-h-[44px] flex items-center gap-3 pl-5 pr-1 py-1"
      style={GLASS}
    >
      <Icon name="bell" className="w-5 h-5 shrink-0 text-[#A9CFBE]" />
      <span className="font-medium flex-1 min-w-0 leading-snug">{t('installPrompt.available')}</span>
      {/* aria-disabled, not disabled, while the browser asks: it keeps focus, and install() ignores the tap. */}
      <button
        type="button"
        onClick={install}
        aria-disabled={installing}
        className="bg-paper-50 hover:bg-white active:bg-paper-100 aria-disabled:opacity-50 text-brand-800 font-semibold rounded-full px-4 min-h-[44px] text-sm shrink-0 transition-colors"
      >
        {installing ? t('installPrompt.installing') : t('installPrompt.install')}
      </button>
      <button
        type="button"
        onClick={dismissInstallOffer}
        aria-label={t('common.close')}
        className="text-[#A9CFBE] hover:text-paper-50 leading-none text-lg min-w-[44px] min-h-[44px] inline-flex items-center justify-center shrink-0"
      >
        ×
      </button>
    </div>
  )
}

/**
 * The Android hint when the browser gives no offer: it points at the
 * browser's menu (usually the three dots) without naming its item, since
 * each browser's is different and they get renamed. Got it closes it for
 * good on this browser (dismissAndroidInstallHint). Styled as the iPhone
 * hint (IosInstallHint), with the same card and 44 px button.
 */
function AndroidInstallHint() {
  const { t } = useTranslation()
  return (
    <div className="gf-card w-full mt-4 text-paper-50 pl-5 pr-2 py-3" style={GLASS}>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className="font-display font-bold text-paper-50 text-sm">{t('installPrompt.androidTitle')}</p>
          <p className="text-xs mt-1 leading-relaxed" style={{ color: '#A9CFBE' }}>
            {t('installPrompt.androidBody')}
          </p>
        </div>
        <button
          type="button"
          onClick={dismissAndroidInstallHint}
          className="shrink-0 min-h-[44px] min-w-[44px] py-2.5 inline-flex items-center justify-center text-xs font-semibold text-[#7BE3A4] hover:text-paper-50 underline px-2"
        >
          {t('installPrompt.androidDismiss')}
        </button>
      </div>
    </div>
  )
}
