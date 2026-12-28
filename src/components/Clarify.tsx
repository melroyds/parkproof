import { useTranslation } from 'react-i18next'
import type { Clarification, RuleVariant } from '../types'
import { plainDashes } from '../lib/model-text'
import BackButton from './ui/BackButton'
import ScreenTitle from './ui/ScreenTitle'

interface Props {
  signPhoto: string
  clarification: Clarification
  onPick: (variant: RuleVariant) => void
  onCancel: () => void
}

/**
 * The side question, when a sign's rules depend on where the car is. The
 * question and the options are the sign reader's words, in the app's
 * language (design audit F4), shown with the app's punctuation (F24). The
 * option picked is kept as the reader wrote it.
 */
export default function Clarify({ signPhoto, clarification, onPick, onCancel }: Props) {
  const { t } = useTranslation()
  return (
    <div className="min-h-screen flex flex-col p-6 max-w-md mx-auto w-full">
      <BackButton onClick={onCancel}>
        {t('common.back')}
      </BackButton>

      <ScreenTitle className="font-display text-4xl font-extrabold text-paper-50 leading-tight">
        {plainDashes(clarification.question)}
      </ScreenTitle>

      <img
        src={signPhoto}
        alt={t('clarify.imageAlt')}
        className="w-full rounded-lg mt-6 border border-brand-900/10 object-contain max-h-[32vh] bg-white"
      />

      <div className="flex flex-col gap-3 mt-6">
        {clarification.options.map((option, i) => (
          <button
            key={i}
            onClick={() => onPick(option)}
            className="gf-card bg-white hover:bg-brand-50 text-brand-700 text-2xl font-bold py-6 transition-colors font-display tracking-tight"
          >
            {plainDashes(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}
