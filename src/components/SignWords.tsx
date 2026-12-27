import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { supportedLanguageFor } from '../lib/i18n'
import { signTextParts } from '../lib/model-text'
import Icon from './Icon'

/**
 * Words printed on a sign, as the sign reader wrote them (the result
 * screen's rule chips and the "With your permit" card's quote). They are
 * always English, so they are marked lang="en": a screen reader set to
 * Greek or Hindi reads them with an English voice, not as noise in its own
 * (design audit A11Y-06). The accessible parking symbol, which the reader
 * writes as "[accessible parking symbol]", shows as the wheelchair icon,
 * and a screen reader hears its name in the app's language instead of the
 * brackets read out (F23). Other square brackets are dropped. For words
 * nothing signs: the reading before a record is saved, and the re-check
 * card's items from a saved record (ReuseCard: no link signs observations).
 * A record's signed text is shown as signed.
 */
export default function SignWords({ text }: { text: string }) {
  const { t, i18n } = useTranslation()
  const appLanguage = supportedLanguageFor(i18n.resolvedLanguage ?? i18n.language)
  return (
    <span lang="en">
      {signTextParts(text).map((part, i) =>
        part.kind === 'text' ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : (
          <Fragment key={i}>
            <Icon name="accessible" className="inline-block w-[1.25em] h-[1.25em] align-[-0.25em]" />
            <span lang={appLanguage} className="sr-only">
              {t('result.symbol.accessible')}
            </span>
          </Fragment>
        ),
      )}
    </span>
  )
}
