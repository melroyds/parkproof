// @vitest-environment happy-dom
//
// The app's languages and the sign reader's list (design audit F4). The app
// sends its language with every reading as one of its own codes
// (SUPPORTED_LANGUAGES, src/lib/i18n.ts), and the server knows a language
// only from its own list (APP_LANGUAGES, lambda/sign-reading.js): any code
// it doesn't know reads as English. So the two lists hold the same codes,
// and a language added to the app without the server's list fails here
// instead of quietly getting English answers.
import { describe, expect, it } from 'vitest'
import { APP_LANGUAGES, readAppLanguage } from '../../lambda/sign-reading.js'
import { SUPPORTED_LANGUAGES, supportedLanguageFor } from './i18n'

describe("the sign reader's languages", () => {
  it('are exactly the app\'s 9 languages, in the same order', () => {
    expect(Object.keys(APP_LANGUAGES)).toEqual(SUPPORTED_LANGUAGES.map((l) => l.code))
  })

  it("name each one the way the app's own list does in English (Punjabi with its script)", () => {
    for (const { code, label } of SUPPORTED_LANGUAGES) {
      const name = APP_LANGUAGES[code]
      if (code === 'zh-CN') expect(name).toBe('Simplified Chinese')
      else if (code === 'pa') expect(name).toBe('Punjabi (Gurmukhi script)')
      else expect(name, code).toBe(label)
    }
  })

  it('know every code the app can send, so none falls back to English by mistake', () => {
    for (const { code } of SUPPORTED_LANGUAGES) expect(readAppLanguage(supportedLanguageFor(code))).toBe(code)
    // Browser tags the app maps to one of its codes reach the server as that code.
    for (const [tag, code] of [
      ['en-AU', 'en'],
      ['zh', 'zh-CN'],
      ['zh-Hans-CN', 'zh-CN'],
      ['ko-KR', 'ko'],
      ['el-GR', 'el'],
      ['hi-IN', 'hi'],
      ['pa-Guru-IN', 'pa'],
      ['fr-FR', 'en'],
    ]) {
      expect(readAppLanguage(supportedLanguageFor(tag)), tag).toBe(code)
    }
  })
})
