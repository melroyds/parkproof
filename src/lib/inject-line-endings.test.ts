// @vitest-environment node
//
// The inject scripts from pdf_windows on (CLAUDE.md, "The i18n inject
// order"), each run on its own on a copy of the locale files, once with CRLF
// line endings (a Windows checkout, core.autocrlf) and once with LF. Every
// key they own is already in the files, so each must say "unchanged" for
// all nine and leave every byte as it was. pdf_windows, audit_answers,
// audit_language and audit_a11y wrote LF whatever they found, so the first
// of them in a run rewrote all nine files on a Windows checkout with no
// string changed, and every script after it then kept the LF.
import { describe, expect, it } from 'vitest'

// node:fs, node:os, node:path, node:url and node:child_process through dynamic imports, so the browser
// tsconfig needs no Node types.
interface Fs {
  mkdtempSync: (prefix: string) => string
  readFileSync: (p: string) => Uint8Array
  writeFileSync: (p: string, data: string) => void
  rmSync: (p: string, o: { recursive: true; force: true }) => void
}
const fs = (await import('node:fs' as string)) as Fs
const os = (await import('node:os' as string)) as { tmpdir: () => string }
const path = (await import('node:path' as string)) as { join: (...parts: string[]) => string }
const url = (await import('node:url' as string)) as { fileURLToPath: (u: URL) => string }
const child = (await import('node:child_process' as string)) as {
  execFileSync: (cmd: string, args: string[], o: { encoding: 'utf8' }) => string
}
const nodeBinary = (globalThis as unknown as { process: { execPath: string } }).process.execPath
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

const LOCALES = ['en', 'zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa']

/** pdf_windows and every script after it, in the order CLAUDE.md gives. */
const SCRIPTS = [
  'pdf_windows',
  'pdf_free_to_park',
  'audit_answers',
  'audit_language',
  'audit_a11y',
  'audit_leftovers',
  'perf_language',
  'audit_words',
  'file_check',
  'deleted_records',
]

const CASES = SCRIPTS.flatMap((script) => [
  [script, 'CRLF', '\r\n'],
  [script, 'LF', '\n'],
])

describe('the inject scripts from pdf_windows on', () => {
  it.each(CASES)('%s keeps %s line endings, and with its keys already in every file writes nothing', (script, _name, eol) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-inject-eol-'))
    try {
      const before: Record<string, string> = {}
      for (const locale of LOCALES) {
        const source = decode(fs.readFileSync(url.fileURLToPath(new URL(`../locales/${locale}.json`, import.meta.url))))
        before[locale] = source.replace(/\r\n/g, '\n').replace(/\n/g, eol)
        fs.writeFileSync(path.join(dir, `${locale}.json`), before[locale])
      }
      const scriptPath = url.fileURLToPath(new URL(`../../scripts/_i18n_inject_${script}.mjs`, import.meta.url))
      const out = child.execFileSync(nodeBinary, [scriptPath, '--dir', dir], { encoding: 'utf8' })
      expect(out.match(/^unchanged /gm), out).toHaveLength(LOCALES.length)
      for (const locale of LOCALES) {
        expect(decode(fs.readFileSync(path.join(dir, `${locale}.json`))) === before[locale], `${script} rewrote ${locale}.json`).toBe(true)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
