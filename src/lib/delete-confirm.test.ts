// The word Delete forever asks for (design audit F42): the app language's
// own word for delete (settings.deleteConfirmWord) or the English DELETE, in
// any case, with or without accents, at either width. Letters count: a word
// cut short or another word is refused.
import { describe, expect, it } from 'vitest'
import { deleteWordMatches } from './delete-confirm'
import { SUPPORTED_LANGUAGES } from './i18n'

/** The words as shipped, from the locale files. */
const WORDS: Record<string, string> = {}
for (const { code } of SUPPORTED_LANGUAGES) {
  const locale = (await import(`../locales/${code}.json`)).default as { settings: { deleteConfirmWord: string } }
  WORDS[code] = locale.settings.deleteConfirmWord
}

describe('deleteWordMatches', () => {
  it.each(SUPPORTED_LANGUAGES.map((l) => l.code))('%s: its own word, in any case, and DELETE in any case', (code) => {
    const word = WORDS[code]
    expect(word, code).toBeTruthy()
    expect(deleteWordMatches(word, word, code)).toBe(true)
    expect(deleteWordMatches(word.toLowerCase(), word, code)).toBe(true)
    expect(deleteWordMatches(`  ${word} `, word, code)).toBe(true)
    expect(deleteWordMatches('DELETE', word, code)).toBe(true)
    expect(deleteWordMatches('delete', word, code)).toBe(true)
    expect(deleteWordMatches('Delete', word, code)).toBe(true)
  })

  it.each(SUPPORTED_LANGUAGES.map((l) => l.code))('%s: nothing, a word cut short or another word is refused', (code) => {
    const word = WORDS[code]
    expect(deleteWordMatches('', word, code)).toBe(false)
    expect(deleteWordMatches('   ', word, code)).toBe(false)
    expect(deleteWordMatches([...word].slice(0, -1).join(''), word, code)).toBe(false)
    expect(deleteWordMatches('DELET', word, code)).toBe(false)
    expect(deleteWordMatches('KEEP', word, code)).toBe(false)
    expect(deleteWordMatches(`${word} ${word}`, word, code)).toBe(false)
  })

  it('takes the word with or without its accents, and at either width', () => {
    expect(deleteWordMatches('διαγραφή', WORDS.el, 'el')).toBe(true)
    expect(deleteWordMatches('ΔΙΑΓΡΑΦΉ', WORDS.el, 'el')).toBe(true)
    expect(deleteWordMatches('xoa', WORDS.vi, 'vi')).toBe(true)
    expect(deleteWordMatches('xóa', WORDS.vi, 'vi')).toBe(true)
    expect(deleteWordMatches('ＤＥＬＥＴＥ', WORDS['zh-CN'], 'zh-CN')).toBe(true)
    // Hindi typed with the other nasal mark is the same word.
    expect(deleteWordMatches('हटाएं', WORDS.hi, 'hi')).toBe(true)
  })

  it("only DELETE and the app language's own word: another language's word is refused", () => {
    expect(deleteWordMatches(WORDS.it, WORDS.el, 'el')).toBe(false)
    expect(deleteWordMatches(WORDS.ko, WORDS['zh-CN'], 'zh-CN')).toBe(false)
  })

  it("a language the collator doesn't know compares as English, and never throws", () => {
    expect(deleteWordMatches('delete', 'DELETE', 'not a language')).toBe(true)
    expect(deleteWordMatches('nope', 'DELETE', undefined)).toBe(false)
  })
})
