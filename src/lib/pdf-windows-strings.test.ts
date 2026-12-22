// @vitest-environment node
//
// The words around the PDF's Windows commands, written by
// scripts/_i18n_inject_pdf_windows.mjs (the last script in the i18n inject
// order). Every locale carries the script's text, so running it again
// changes nothing and a hand edit shows up here. A PDF can't be corrected
// once someone has it, so each paragraph has to name everything the reader
// types or looks for. pdf-t2-photos.test.ts covers the commands themselves.
import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'
import zhCN from '../locales/zh-CN.json'
import vi from '../locales/vi.json'
import id from '../locales/id.json'
import ko from '../locales/ko.json'
import it_ from '../locales/it.json'
import el from '../locales/el.json'
import hi from '../locales/hi.json'
import pa from '../locales/pa.json'

interface InjectScript {
  LOCALES: string[]
  REWRITES: Record<string, Record<string, string>>
  windowsTextProblems: (text: string) => string[]
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_pdf_windows.mjs' as string)) as InjectScript

const LOCALES: Record<string, { pdf: { signature: { verifyHeader: string; verifyWindows: string } } }> = {
  en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa,
}

describe("the words around the PDF's Windows commands", () => {
  it('the script writes both keys in all 9 locales', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.REWRITES).sort()).toEqual(['pdf.signature.verifyHeader', 'pdf.signature.verifyWindows'])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    const { verifyHeader, verifyWindows } = LOCALES[locale].pdf.signature
    expect(verifyHeader).toBe(script.REWRITES['pdf.signature.verifyHeader'][locale])
    expect(verifyWindows).toBe(script.REWRITES['pdf.signature.verifyWindows'][locale])
  })

  it.each(Object.keys(LOCALES))('%s: the paragraph names everything the reader types or looks for', (locale) => {
    const { verifyHeader, verifyWindows } = LOCALES[locale].pdf.signature
    expect(script.windowsTextProblems(verifyWindows)).toEqual([])
    // The heading above step 1 sends a Windows reader to the end.
    expect(verifyHeader).toMatch(/openssl.*Windows/)
  })

  it('that check catches the paragraph this one replaced', () => {
    const old =
      "On Windows, cmd and PowerShell have no base64 -d. Use certutil -decode in its place, and certutil -hashfile to print a file's SHA-256, as below. In PowerShell, type curl.exe in place of curl. openssl comes with Git for Windows, and its Git Bash runs the commands above as written."
    expect(script.windowsTextProblems(old)).toEqual([
      "doesn't say .txt",
      "doesn't say All files",
      "doesn't say how to open PowerShell in the folder (type powershell.exe)",
      "doesn't name steps 1, 3, 4, 5 and 7",
      "doesn't give the page's address, with its last slash, before a space",
      'sends the reader to Git Bash or cmd',
    ])
  })
})
