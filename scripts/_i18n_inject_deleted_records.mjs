/**
 * Deleted records i18n (t2/xdel, the owner's test step C11, XDEL-1): one new
 * sentence in the privacy policy, under "Your rights", right after what
 * deleting the account keeps (privacy.rightsDeleteOtherDevices). Idempotent:
 * running it twice leaves the files byte-identical after the first run.
 *
 * Why: a record deleted on one device used to come back from another, which
 * found no row in its next listing and uploaded its copy again. The server
 * now keeps a tombstone in place of a deleted record's row: the record's
 * random id, when it was deleted and a revision number, none of the record
 * ("Deleted records" in lambda/cloud-sync.js). The driver's other devices
 * remove their copy when a listing names it (src/lib/record-removal.ts). A
 * tombstone has no expiry: it goes with every other row of the account when
 * the account is deleted (/me/delete). The server's log line for a refused
 * upload of a deleted record names neither the account nor the record, so
 * this sentence adds no log disclosure.
 *
 * Run order: after scripts/_i18n_inject_file_check.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park,
 * audit_answers, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check, deleted_records. It writes no other script's
 * keys. Never re-run the T0a to T1b scripts. No other inject script or data
 * file writes the key this script owns: the copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry it, which is checked
 * below before anything is written, so running either of them again after
 * this script changes nothing.
 *
 * ADDITIONS (new keys):
 *   - `privacy.rightsDeletedRecords` (legal): what ParkProof keeps when the
 *     driver deletes a record while signed in (its random ID and when it was
 *     deleted), why (so their other devices signed in to the account can
 *     remove it too), and until when (deleting the account removes them).
 *     PrivacyPolicy.tsx shows it as its own item, after
 *     privacy.rightsDeleteOtherDevices. The wording follows that key's
 *     reviewed translations ("random ID", and each locale's record noun:
 *     el αρχείο στάθμευσης, it record, id catatan, vi bản ghi). "can remove
 *     it" rather than "removes it": a device signed out, or on an app
 *     version from before tombstones, keeps its copy. Registers as the i18n
 *     rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你, gender-neutral hi
 *     and pa. zh-CN keeps the full-width punctuation of the policy's other
 *     strings. Never printed in a PDF, so the PDF fonts need no new glyphs.
 *
 * Writing a privacy.* string moves the policy's "Last updated" date:
 * PRIVACY_LAST_UPDATED in src/lib/privacy-version.ts, and the fingerprint
 * in src/lib/privacy-version.test.tsx, change in the same commit.
 *
 * Writes nothing (exit 1) when:
 *   - an addition has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash, a symbol, a digit (the sentence names no
 *     number), {{vars}} or <tags>, or the en text says "session", uses
 *     banned wording or says "ticket" alone;
 *   - a copy-pass or T10 review file writes its key (running that pass
 *     again would overwrite it).
 *
 * Line endings: each locale file is written back with the line endings it
 * had (CRLF in a Windows checkout with core.autocrlf, LF elsewhere), so a
 * run changes only the lines it means to.
 *
 * Run:   node scripts/_i18n_inject_deleted_records.mjs
 * List:  node scripts/_i18n_inject_deleted_records.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review ('legal' marks a statement a lawyer should read).
 *        Writes nothing.
 * Other: node scripts/_i18n_inject_deleted_records.mjs --dir <locales dir>
 *        runs against another copy of the locale files (replay checks).
 *        --pass <copy-pass dir> and --review <review dir> read the copy-pass
 *        and T10 review files from other folders.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const argAfter = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i > -1 ? resolve(process.argv[i + 1]) : fallback
}
const LOC = argAfter('--dir', join(ROOT, 'src', 'locales'))
const PASS = argAfter('--pass', join(ROOT, 'scripts', 'copy-pass'))
const REVIEW = argAfter('--review', join(ROOT, 'scripts', 't10-review'))
export const LOCALES = ['en', 'zh-CN', 'vi', 'id', 'ko', 'it', 'el', 'hi', 'pa']

/** Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md). */
export const LEGAL = new Set(['privacy.rightsDeletedRecords'])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  'privacy.rightsDeletedRecords': {
    en: 'When you delete a record, we keep its random ID and when you deleted it, so your other devices signed in to your account can remove it as well. Deleting your account removes these.',
    'zh-CN': '你删除一条记录时，我们会保留它的随机 ID 和你删除它的时间，这样登录着你账户的其他设备也能把它删除。删除账户时，这些也会一并删除。',
    vi: 'Khi bạn xoá một bản ghi, chúng tôi giữ mã ngẫu nhiên của bản ghi đó và thời điểm bạn xoá nó, để các thiết bị khác đang đăng nhập vào tài khoản của bạn cũng có thể xoá nó. Khi bạn xoá tài khoản, những thông tin này cũng bị xoá.',
    id: 'Saat kamu menghapus sebuah catatan, kami menyimpan ID acak catatan itu dan waktu kamu menghapusnya, supaya perangkat lain yang masuk ke akunmu juga bisa menghapusnya. Menghapus akunmu juga akan menghapus data ini.',
    ko: '기록을 삭제하면, 계정에 로그인되어 있는 다른 기기에서도 그 기록을 삭제할 수 있도록 기록의 임의 ID와 삭제한 시각을 보관합니다. 계정을 삭제하면 이 정보도 삭제됩니다.',
    it: "Quando elimini un record, ne conserviamo l'ID casuale e il momento in cui lo hai eliminato, così anche gli altri dispositivi connessi al tuo account possono rimuoverlo. Eliminando l'account elimini anche questi dati.",
    el: 'Όταν διαγράφεις ένα αρχείο στάθμευσης, κρατάμε το τυχαίο αναγνωριστικό του και την ώρα που το διέγραψες, ώστε να μπορούν να το αφαιρέσουν και οι άλλες συσκευές που είναι συνδεδεμένες στον λογαριασμό σου. Η διαγραφή του λογαριασμού σου διαγράφει και αυτά.',
    hi: 'जब आप कोई रिकॉर्ड हटाते हैं, तो हम उसकी रैंडम ID और उसे हटाने का समय रखते हैं, ताकि आपके खाते में साइन इन बाकी डिवाइस भी उसे हटा सकें। खाता हटाने पर ये भी हट जाते हैं।',
    pa: "ਜਦੋਂ ਤੁਸੀਂ ਕੋਈ ਰਿਕਾਰਡ ਮਿਟਾਉਂਦੇ ਹੋ, ਤਾਂ ਅਸੀਂ ਉਸ ਦੀ ਰੈਂਡਮ ID ਅਤੇ ਉਸ ਨੂੰ ਮਿਟਾਉਣ ਦਾ ਸਮਾਂ ਰੱਖਦੇ ਹਾਂ, ਤਾਂ ਜੋ ਤੁਹਾਡੇ ਖਾਤੇ ਵਿੱਚ ਸਾਈਨ ਇਨ ਬਾਕੀ ਡਿਵਾਈਸਾਂ ਵੀ ਉਸ ਨੂੰ ਮਿਟਾ ਸਕਣ। ਖਾਤਾ ਮਿਟਾਉਣ 'ਤੇ ਇਹ ਵੀ ਮਿਟ ਜਾਂਦੇ ਹਨ।",
  },
}

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// Keys that were already there, which this script would own: a run
// rewrites each in place, and refuses to add one a locale doesn't have.
// None yet.
export const REWRITES = {}

// ── Removed keys (all 9 locales) ────────────────────────────────────────
// Keys this script deletes from every locale that still has one. None yet.
export const REMOVED = []

/** Every key this script owns, added or rewritten. */
const OWNED = { ...ADDITIONS, ...REWRITES }

// ── helpers ─────────────────────────────────────────────────────────────
function fail(msg) {
  console.error(`ABORT (nothing written): ${msg}`)
  process.exit(1)
}

/** Set a key this script owns: appended at the end of its parent when new, rewritten in place when present. */
function setOwned(root, path, value, locale) {
  const parts = path.split('.')
  const leaf = parts.pop()
  let node = root
  for (const p of parts) {
    if (node[p] === undefined) node[p] = {}
    if (!node[p] || typeof node[p] !== 'object' || Array.isArray(node[p])) fail(`${locale}: "${p}" in ${path} is not an object`)
    node = node[p]
  }
  if (node[leaf] !== undefined && typeof node[leaf] !== 'string') fail(`${locale}: ${path} is not a string`)
  node[leaf] = value
}

/** Delete a key this script removes, when the locale still has it. */
function removeKey(root, path, locale) {
  const parts = path.split('.')
  const leaf = parts.pop()
  let node = root
  for (const p of parts) {
    if (!node || typeof node !== 'object' || Array.isArray(node) || !Object.hasOwn(node, p)) return
    node = node[p]
  }
  if (!node || typeof node !== 'object' || Array.isArray(node) || !Object.hasOwn(node, leaf)) return
  if (typeof node[leaf] !== 'string') fail(`${locale}: ${path} is not a string`)
  delete node[leaf]
}

function flatten(value, prefix = '', out = {}) {
  if (Array.isArray(value)) {
    out[prefix] = { array: value.length }
    value.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out))
  } else if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) flatten(value[k], prefix ? `${prefix}.${k}` : k, out)
  } else {
    out[prefix] = value
  }
  return out
}

const varsOf = (s, isOne) =>
  [...new Set((s.match(/\{\{\s*[\w.]+\s*\}\}/g) || []).map((m) => m.replace(/[{}\s]/g, '')))]
    .filter((v) => !(isOne && v === 'count'))
    .sort()
    .join(',')
const tagsOf = (s) => [...new Set(s.match(/<\/?[a-zA-Z][\w-]*\s*\/?>/g) || [])].sort().join(',')

/** U+2014, which the copy rules ban. */
const EM_DASH = String.fromCharCode(0x2014)

/**
 * "ticket" alone, which can read as a fine in English. A pay-and-display
 * ticket is "meter ticket" or "pay-and-display ticket" (the same rule as
 * src/lib/copy-lint.test.ts).
 */
const loneTicket = (s) => /\btickets?\b|\bticket(ed|ing)\b/i.test(s.replace(/\b(meter|pay-and-display) tickets?\b/gi, ''))

function validate(all) {
  const problems = []
  const en = flatten(all.en)
  for (const locale of LOCALES) {
    const flat = flatten(all[locale])
    for (const k of Object.keys(en)) if (!(k in flat)) problems.push(`${locale}: missing ${k}`)
    for (const k of Object.keys(flat)) if (!(k in en)) problems.push(`${locale}: extra ${k}`)
    for (const [k, v] of Object.entries(flat)) {
      if (!(k in en)) continue
      const ref = en[k]
      if (ref && typeof ref === 'object') {
        if (!v || typeof v !== 'object' || v.array !== ref.array) problems.push(`${locale}: array length ${k}`)
        continue
      }
      if (typeof ref !== 'string' || typeof v !== 'string') continue
      const isOne = k.endsWith('_one')
      if (varsOf(v, isOne) !== varsOf(ref, isOne)) problems.push(`${locale}: {{vars}} differ at ${k}`)
      if (tagsOf(v) !== tagsOf(ref)) problems.push(`${locale}: <tags> differ at ${k}`)
      if (isOne && !(`${k.slice(0, -'_one'.length)}_other` in flat)) problems.push(`${locale}: ${k} has no _other`)
      if (isOne && (locale === 'hi' || locale === 'pa') && !v.includes('{{count}}')) {
        problems.push(`${locale}: ${k} must use {{count}} (its _one form also covers 0)`)
      }
    }
  }
  for (const [path, byLocale] of Object.entries(OWNED)) {
    if (typeof byLocale.en !== 'string') problems.push(`${path} has no en text`)
    for (const [locale, s] of Object.entries(byLocale)) {
      if (!LOCALES.includes(locale)) problems.push(`${path}: ${locale} is not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (/[✓⚠→≈≤±⋮\u{1F300}-\u{1FAFF}]/u.test(s)) problems.push(`${locale}: symbol in new copy at ${path}`)
      // Plain text for a list item: no variables, no markup, and no number
      // (ASCII, Devanagari, Gurmukhi or full-width digits).
      if (/\{\{|<[a-zA-Z/]/.test(s)) problems.push(`${locale}: {{vars}} or <tags> in ${path}`)
      if (/[0-9०-९੦-੯０-９]/.test(s)) problems.push(`${locale}: a digit in ${path}`)
    }
    const en_ = byLocale.en ?? ''
    // The en record noun is "record", never "session".
    if (/\bsessions?\b/i.test(en_)) problems.push(`"session" in en copy at ${path}`)
    // Words and claims the copy rules ban outright.
    if (
      /\b(reset|compliant|compliance proven|admissible|authentic|verified location|accepted by (insurers|council)|strong evidence|proves?|proved)\b/i.test(
        en_,
      )
    ) {
      problems.push(`banned wording in en copy at ${path}`)
    }
    if (loneTicket(en_)) problems.push(`"ticket" alone in en copy at ${path}: say "fine", "notice" or "meter ticket"`)
    for (const locale of LOCALES) if (typeof byLocale[locale] !== 'string') problems.push(`no ${locale} text for ${path}`)
  }
  for (const path of Object.keys(ADDITIONS)) if (path in REWRITES) problems.push(`${path} is both added and rewritten`)
  for (const path of LEGAL) if (!(path in OWNED)) problems.push(`${path} is marked legal but this script doesn't write it`)
  for (const path of REMOVED) {
    if (path in OWNED) problems.push(`${path} is both removed and written`)
    for (const locale of LOCALES) if (path in flatten(all[locale])) problems.push(`${locale}: ${path} is still there`)
  }
  return problems
}

/**
 * The copy pass and the T10 review run before this script and would win if
 * run again after it, so a key this script adds, rewrites or removes must
 * not be in any of their files.
 */
function laterRunProblems() {
  const problems = []
  for (const [dir, label] of [
    [PASS, 'scripts/copy-pass'],
    [REVIEW, 'scripts/t10-review'],
  ]) {
    for (const locale of LOCALES) {
      const file = join(dir, `${locale}.json`)
      if (!existsSync(file)) continue
      const data = JSON.parse(readFileSync(file, 'utf8'))
      for (const path of Object.keys(OWNED)) {
        if (path in data) problems.push(`${label}/${locale}.json writes ${path}, which this script owns`)
      }
      for (const path of REMOVED) {
        if (path in data) problems.push(`${label}/${locale}.json writes ${path}, which this script removes`)
      }
    }
  }
  return problems
}

function main() {
  if (process.argv.includes('--list')) {
    for (const [path, byLocale] of Object.entries(OWNED)) {
      const how = path in REWRITES ? 'rewritten' : 'added'
      const tags = [`${how}: ${Object.keys(byLocale).join(' ')}`, LEGAL.has(path) ? 'legal' : null].filter(Boolean)
      console.log(`      ${path}  (${tags.join(', ')})`)
    }
    for (const path of REMOVED) console.log(`      ${path}  (removed: ${LOCALES.join(' ')})`)
    return
  }

  const later = laterRunProblems()
  if (later.length) fail(`\n  ${later.join('\n  ')}`)

  const original = {}
  const data = {}
  for (const locale of LOCALES) {
    original[locale] = readFileSync(join(LOC, `${locale}.json`), 'utf8')
    data[locale] = JSON.parse(original[locale])
  }

  for (const locale of LOCALES) {
    for (const path of REMOVED) removeKey(data[locale], path, locale)
    for (const [path, byLocale] of Object.entries(ADDITIONS)) {
      if (typeof byLocale[locale] !== 'string') fail(`no ${locale} text for new key ${path}`)
      setOwned(data[locale], path, byLocale[locale], locale)
    }
    for (const [path, byLocale] of Object.entries(REWRITES)) {
      if (typeof byLocale[locale] !== 'string') fail(`no ${locale} text for rewritten key ${path}`)
      if (typeof flatten(data[locale])[path] !== 'string') fail(`${locale}: ${path} isn't there to rewrite`)
      setOwned(data[locale], path, byLocale[locale], locale)
    }
  }

  const problems = validate(data)
  if (problems.length) fail(`\n  ${problems.join('\n  ')}`)

  for (const locale of LOCALES) {
    // The file's own line endings: JSON.stringify escapes a newline inside a
    // string, so every line break it writes is formatting.
    const eol = original[locale].includes('\r\n') ? '\r\n' : '\n'
    const next = (JSON.stringify(data[locale], null, 2) + '\n').replace(/\n/g, eol)
    if (next === original[locale]) {
      console.log(`unchanged ${locale}.json`)
      continue
    }
    writeFileSync(join(LOC, `${locale}.json`), next, 'utf8')
    console.log(`updated   ${locale}.json`)
  }
}

// Run only when called as a script, so a test or a one-off can import the data.
const self = fileURLToPath(import.meta.url)
const invoked = process.argv[1] ? resolve(process.argv[1]) : ''
if (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self) main()
