// @vitest-environment node
//
// The inject scripts from copy_pass on (CLAUDE.md, "The i18n inject
// order"), each run on its own on a copy of the locale files, once with CRLF
// line endings (a Windows checkout, core.autocrlf) and once with LF. Every
// key they own is already in the files, so each must say "unchanged" for
// all nine and leave every byte as it was. pdf_windows, audit_answers,
// audit_language and audit_a11y wrote LF whatever they found, so the first
// of them in a run rewrote all nine files on a Windows checkout with no
// string changed, and every script after it then kept the LF. So did
// copy_pass, t10_review, last_lows, delete_hardening and android_install,
// the ones CLAUDE.md says to run again after an earlier script, and
// t10_review then threw at its log line (English has no review), before it
// wrote the eight reviewed locales.
//
// The task scripts before copy_pass wrote LF too. Run again on today's
// files they write their own keys back as they first wrote them (the copy
// pass, the T10 review and the scripts after them write today's text back),
// so they can't say "unchanged": each must write the same text on a CRLF
// copy as on an LF copy, in the line endings it found.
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

/** copy_pass and every script after it, in the order CLAUDE.md gives. */
const SCRIPTS = [
  'copy_pass',
  't10_review',
  'last_lows',
  'delete_hardening',
  'android_install',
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

/** The task scripts before copy_pass, in the order CLAUDE.md gives. */
const EARLY_SCRIPTS = ['fix_push', 't6a', 't8', 't3', 't5', 't2', 't4', 't7', 't6bc', 'fixlist_final']

const CASES = SCRIPTS.flatMap((script) => [
  [script, 'CRLF', '\r\n'],
  [script, 'LF', '\n'],
])

describe('the inject scripts from copy_pass on', () => {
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

  // English is never reviewed, so t10_review has no review entry for it.
  // An en.json it rewrites (here because its formatting differs) must not
  // throw at the log line: that stopped the run before it wrote the eight
  // reviewed locales.
  it('t10_review rewrites an en.json in other formatting and still finishes the run', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-inject-eol-'))
    try {
      const before: Record<string, string> = {}
      for (const locale of LOCALES) {
        const source = decode(fs.readFileSync(url.fileURLToPath(new URL(`../locales/${locale}.json`, import.meta.url))))
        before[locale] = source.replace(/\r\n/g, '\n')
        fs.writeFileSync(path.join(dir, `${locale}.json`), locale === 'en' ? JSON.stringify(JSON.parse(before[locale])) : before[locale])
      }
      const scriptPath = url.fileURLToPath(new URL('../../scripts/_i18n_inject_t10_review.mjs', import.meta.url))
      const out = child.execFileSync(nodeBinary, [scriptPath, '--dir', dir], { encoding: 'utf8' })
      expect(out).toMatch(/^updated {3}en\.json \(0 reviewed\)$/m)
      expect(out.match(/^unchanged /gm), out).toHaveLength(LOCALES.length - 1)
      for (const locale of LOCALES) {
        expect(decode(fs.readFileSync(path.join(dir, `${locale}.json`))) === before[locale], `${locale}.json`).toBe(true)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

/** The dotted keys a script prints with --list (its own keys). */
function listedKeys(scriptPath: string): string[] {
  const out = child.execFileSync(nodeBinary, [scriptPath, '--list'], { encoding: 'utf8' })
  return out
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((key) => key.length > 0)
}

/** `source` (a locale file) without these dotted keys, as the scripts write JSON. */
function withoutKeys(source: string, keys: string[]): string {
  const data = JSON.parse(source) as Record<string, unknown>
  for (const key of keys) {
    const parts = key.split('.')
    let node: unknown = data
    for (const part of parts.slice(0, -1)) node = (node as Record<string, unknown> | undefined)?.[part]
    if (node && typeof node === 'object') delete (node as Record<string, unknown>)[parts[parts.length - 1]]
  }
  return JSON.stringify(data, null, 2) + '\n'
}

describe('the task scripts before copy_pass', () => {
  it.each(EARLY_SCRIPTS)('%s writes the same text on CRLF and LF copies, each in the line endings it found', (script) => {
    const scriptPath = url.fileURLToPath(new URL(`../../scripts/_i18n_inject_${script}.mjs`, import.meta.url))
    // t7's own-key guard refuses today's files, where the T10 review rewrote
    // some of its keys, so its keys come out of the copy and it adds them.
    const without = script === 't7' ? listedKeys(scriptPath) : []
    expect(script !== 't7' || without.length > 0).toBe(true)
    const results: Record<string, Record<string, string>> = {}
    const updated: Record<string, number> = {}
    for (const eol of ['\r\n', '\n']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-inject-eol-'))
      try {
        for (const locale of LOCALES) {
          const source = decode(fs.readFileSync(url.fileURLToPath(new URL(`../locales/${locale}.json`, import.meta.url))))
          const lf = source.replace(/\r\n/g, '\n')
          fs.writeFileSync(path.join(dir, `${locale}.json`), (without.length ? withoutKeys(lf, without) : lf).replace(/\n/g, eol))
        }
        const out = child.execFileSync(nodeBinary, [scriptPath, '--dir', dir], { encoding: 'utf8' })
        updated[eol] = out.match(/^updated /gm)?.length ?? 0
        results[eol] = Object.fromEntries(
          LOCALES.map((locale) => [locale, decode(fs.readFileSync(path.join(dir, `${locale}.json`)))]),
        )
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
    // Only the files whose text it changes, whichever line endings it found.
    expect(updated['\r\n']).toBe(updated['\n'])
    for (const locale of LOCALES) {
      expect(results['\r\n'][locale] === results['\n'][locale].replace(/\n/g, '\r\n'), `${script} ${locale}.json`).toBe(true)
    }
  })
})
