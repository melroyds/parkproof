// @vitest-environment node
//
// The line under the language button when a language can't be downloaded
// (design audit PERF-02: only English is in the main chunk now), written by
// scripts/_i18n_inject_perf_language.mjs (after audit_leftovers in the i18n inject order).
// Every locale carries the script's text, so running it again changes
// nothing and a hand edit shows up here. It takes no value: the language on
// screen says it, whichever one was picked. Nothing in it is for a lawyer.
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
  LEGAL: Set<string>
  ADDITIONS: Record<string, Record<string, string>>
  REWRITES: Record<string, Record<string, string>>
  REMOVED: string[]
}
// A dynamic import, so the browser tsconfig needs no types for the script.
// It runs nothing when imported.
const script = (await import('../../scripts/_i18n_inject_perf_language.mjs' as string)) as InjectScript

const LOCALES: Record<string, unknown> = { en, 'zh-CN': zhCN, vi, id, ko, it: it_, el, hi, pa }

/** The string at a dotted path, or undefined. */
function at(root: unknown, path: string): unknown {
  let node = root
  for (const p of path.split('.')) {
    if (node && typeof node === 'object' && Object.hasOwn(node, p)) node = (node as Record<string, unknown>)[p]
    else return undefined
  }
  return node
}

describe('the line when a language does not download', () => {
  it('the script writes all 9 locales, and only the one key the language list reads', () => {
    expect([...script.LOCALES].sort()).toEqual(Object.keys(LOCALES).sort())
    expect(Object.keys(script.ADDITIONS)).toEqual(['language.loadFailed'])
    expect(script.REWRITES).toEqual({})
    expect(script.REMOVED).toEqual([])
  })

  it('nothing here is for a lawyer: none goes in docs/legal-review-queue.md', () => {
    expect([...script.LEGAL]).toEqual([])
  })

  it.each(Object.keys(LOCALES))("%s carries the script's text, so running it again changes nothing", (locale) => {
    for (const [path, byLocale] of Object.entries(script.ADDITIONS)) {
      expect(at(LOCALES[locale], path), path).toBe(byLocale[locale])
    }
  })

  it.each(Object.keys(LOCALES))('%s: one sentence to say it, one to say what to do, no value and no em-dash', (locale) => {
    const s = at(LOCALES[locale], 'language.loadFailed')
    expect(typeof s).toBe('string')
    expect(s).not.toContain('{{')
    expect(s).not.toContain(String.fromCharCode(0x2014))
  })

  it('the en line follows the reconnect line it is modelled on', () => {
    expect(at(en, 'language.loadFailed')).toBe("Couldn't load this language. Check your connection and try again.")
    expect(String(at(en, 'reminders.reconnect.failed'))).toMatch(/Check your connection and try again\.$/)
  })
})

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

// The locale files are CRLF in a Windows checkout (core.autocrlf). Like the other inject scripts written
// since audit_leftovers, this one keeps each file's own line endings: it wrote LF, so its first run on a
// Windows checkout rewrote all nine files, and every later script then kept the LF.
describe('running the script', () => {
  it.each([
    ['CRLF', '\r\n'],
    ['LF', '\n'],
  ])('keeps %s line endings, and with its key already in every file writes nothing', (_name, eol) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-perf-language-'))
    try {
      const before: Record<string, string> = {}
      for (const locale of script.LOCALES) {
        const source = decode(fs.readFileSync(url.fileURLToPath(new URL(`../locales/${locale}.json`, import.meta.url))))
        before[locale] = source.replace(/\r\n/g, '\n').replace(/\n/g, eol)
        fs.writeFileSync(path.join(dir, `${locale}.json`), before[locale])
      }
      const scriptPath = url.fileURLToPath(new URL('../../scripts/_i18n_inject_perf_language.mjs', import.meta.url))
      const out = child.execFileSync(nodeBinary, [scriptPath, '--dir', dir], { encoding: 'utf8' })
      expect(out.match(/^unchanged /gm)).toHaveLength(script.LOCALES.length)
      for (const locale of script.LOCALES) {
        expect(decode(fs.readFileSync(path.join(dir, `${locale}.json`))), locale).toBe(before[locale])
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
