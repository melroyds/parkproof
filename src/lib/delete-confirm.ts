/**
 * Delete forever asks the driver to type a word first (AuthSettings.tsx).
 * It was the English DELETE, in capitals, in every language: a Hindi,
 * Punjabi, Chinese or Korean typist had to change keyboards to delete their
 * own account (design audit F42). Now the word is the app language's own
 * (settings.deleteConfirmWord), and the English DELETE works in every
 * language, as it always did.
 *
 * Either is accepted in any case, with or without its accents, at either
 * width (ＤＥＬＥＴＥ from a Chinese keyboard), with spaces around it: a
 * collator at base strength compares letters only. Letters still count, so
 * a word cut short, or another word, isn't accepted. Never throws: a
 * language the browser's collator doesn't know compares as English.
 */
export const ENGLISH_DELETE_WORD = 'DELETE'

function sameWord(typed: string, word: string, language: string | undefined): boolean {
  const a = typed.normalize('NFC').trim()
  const b = word.normalize('NFC').trim()
  if (a.length === 0 || b.length === 0) return false
  let collator: Intl.Collator
  try {
    collator = new Intl.Collator(language || 'en', { sensitivity: 'base' })
  } catch {
    collator = new Intl.Collator('en', { sensitivity: 'base' })
  }
  return collator.compare(a, b) === 0
}

/** True when what the driver typed is the word for `language` (`localWord`) or DELETE. */
export function deleteWordMatches(typed: string, localWord: string, language: string | undefined): boolean {
  return sameWord(typed, localWord, language) || sameWord(typed, ENGLISH_DELETE_WORD, 'en')
}
