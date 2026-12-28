import { useTranslation } from 'react-i18next'

/**
 * The language the app's words are in, one of its 9 codes, for the dates and
 * times a screen writes with Intl (design audit F25: they were en-AU in every
 * language). It is i18next's resolved language, the one the words on screen
 * come from, so a browser language the app doesn't have (French, say) gives
 * English times with the English words. The component re-renders when the
 * language changes, through useTranslation.
 */
export function useAppLanguage(): string {
  const { i18n } = useTranslation()
  return i18n.resolvedLanguage ?? i18n.language
}
