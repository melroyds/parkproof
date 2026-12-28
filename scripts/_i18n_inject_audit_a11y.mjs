/**
 * Audit Tier 1 accessibility i18n (fix/audit-a11y, audit A11Y-09): the
 * notice at the top of History that says records or photos were deleted to
 * make space on the device. Idempotent: running it twice leaves the files
 * byte-identical after the first run.
 *
 * Run order: after scripts/_i18n_inject_audit_language.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park, the Tier
 * 1 audit scripts (audit_answers, audit_language and this one), then
 * audit_leftovers, perf_language, audit_words, file_check and
 * deleted_records. None of the three Tier 1 scripts writes another's keys.
 * Never re-run the T0a to T1b scripts. No other inject script or data file
 * writes the keys this script owns: the copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry any of them, which is
 * checked below before anything is written, so running either of them again
 * after this script changes nothing.
 *
 * ADDITIONS (new keys):
 *   - `history.storageEvicted_one` and `_other`, `history.storagePhotos_one`
 *     and `_other`: the notice at the top of History (SessionHistory.tsx),
 *     one line per kind of loss, kept until the driver closes it
 *     (src/lib/storage-notice.ts, parkproof.storageNotice.v1). When the
 *     device's storage is full, quota recovery (persistWithQuotaRecovery in
 *     src/lib/storage.ts) removes photos from older records, or deletes
 *     older records, to make space. The toast that says so
 *     (errors.storageEvicted, errors.storageRecovered) now stays until it is
 *     closed, but a driver who closed it, or never opened the app on that
 *     screen, still has to be able to find out later what went (audit
 *     A11Y-09: the toast used to vanish after 7 seconds and the loss was
 *     recorded nowhere). {{when}} is the latest loss, a date and time from
 *     formatInZone in the phone's own time zone ("Sun 27 Dec 2026, 3:04 pm
 *     AEDT", English in every app language, as every date in the app is
 *     today), and {{count}} adds up every loss since the driver last closed
 *     the notice. The words follow each locale's errors.storageEvicted and
 *     errors.storageRecovered, without their "Sign in" sentence (History is
 *     a record of what happened, not a prompt), and with the record noun of
 *     its History heading (el αρχείο στάθμευσης, it record di parcheggio).
 *     zh-CN keeps those strings' punctuation. Every form says {{count}}, the
 *     _one forms too: hi and pa use _one for 0 as well, and the count is
 *     the point of the line. Registers as the i18n rules set (CLAUDE.md):
 *     el εσύ, id kamu, zh-CN 你, gender-neutral hi and pa. These keys are
 *     never printed in a PDF, so the PDF fonts need no new glyphs.
 *
 * Writes nothing (exit 1) when:
 *   - an addition has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - one of its strings leaves out {{when}} or {{count}};
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_audit_a11y.mjs
 * List:  node scripts/_i18n_inject_audit_a11y.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review ('legal' would mark a statement a lawyer should
 *        read: none here). Writes nothing.
 * Other: node scripts/_i18n_inject_audit_a11y.mjs --dir <locales dir>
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

/** Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md). None here. */
export const LEGAL = new Set([])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  'history.storageEvicted_one': {
    en: 'On {{when}}, your device storage was full, so {{count}} older parking record was deleted to make space.',
    'zh-CN': '在 {{when}},你的设备存储已满,因此为了腾出空间,删除了 {{count}} 条较旧的停车记录。',
    vi: 'Vào {{when}}, bộ nhớ thiết bị của bạn đã đầy, nên {{count}} bản ghi đỗ xe cũ đã bị xoá để lấy chỗ trống.',
    id: 'Pada {{when}}, penyimpanan perangkatmu penuh, jadi {{count}} catatan parkir lama dihapus untuk memberi ruang.',
    ko: '{{when}}에 기기 저장 공간이 가득 차서, 공간 확보를 위해 오래된 주차 기록 {{count}}개가 삭제되었습니다.',
    it: 'In data {{when}}, lo storage del dispositivo era pieno, quindi {{count}} vecchio record di parcheggio è stato eliminato per fare spazio.',
    el: 'Στις {{when}}, ο αποθηκευτικός χώρος της συσκευής σου ήταν γεμάτος, οπότε {{count}} παλαιότερο αρχείο στάθμευσης διαγράφηκε για να ελευθερωθεί χώρος.',
    hi: '{{when}} को आपके डिवाइस का स्टोरेज भर गया था, इसलिए जगह बनाने के लिए {{count}} पुराना पार्किंग रिकॉर्ड हटा दिया गया।',
    pa: '{{when}} ਨੂੰ ਤੁਹਾਡੇ ਡਿਵਾਈਸ ਦੀ ਸਟੋਰੇਜ ਭਰ ਗਈ ਸੀ, ਇਸ ਲਈ ਥਾਂ ਬਣਾਉਣ ਵਾਸਤੇ {{count}} ਪੁਰਾਣਾ ਪਾਰਕਿੰਗ ਰਿਕਾਰਡ ਮਿਟਾ ਦਿੱਤਾ ਗਿਆ।',
  },
  'history.storageEvicted_other': {
    en: 'On {{when}}, your device storage was full, so {{count}} older parking records were deleted to make space.',
    'zh-CN': '在 {{when}},你的设备存储已满,因此为了腾出空间,删除了 {{count}} 条较旧的停车记录。',
    vi: 'Vào {{when}}, bộ nhớ thiết bị của bạn đã đầy, nên {{count}} bản ghi đỗ xe cũ đã bị xoá để lấy chỗ trống.',
    id: 'Pada {{when}}, penyimpanan perangkatmu penuh, jadi {{count}} catatan parkir lama dihapus untuk memberi ruang.',
    ko: '{{when}}에 기기 저장 공간이 가득 차서, 공간 확보를 위해 오래된 주차 기록 {{count}}개가 삭제되었습니다.',
    it: 'In data {{when}}, lo storage del dispositivo era pieno, quindi {{count}} vecchi record di parcheggio sono stati eliminati per fare spazio.',
    el: 'Στις {{when}}, ο αποθηκευτικός χώρος της συσκευής σου ήταν γεμάτος, οπότε {{count}} παλαιότερα αρχεία στάθμευσης διαγράφηκαν για να ελευθερωθεί χώρος.',
    hi: '{{when}} को आपके डिवाइस का स्टोरेज भर गया था, इसलिए जगह बनाने के लिए {{count}} पुराने पार्किंग रिकॉर्ड हटा दिए गए।',
    pa: '{{when}} ਨੂੰ ਤੁਹਾਡੇ ਡਿਵਾਈਸ ਦੀ ਸਟੋਰੇਜ ਭਰ ਗਈ ਸੀ, ਇਸ ਲਈ ਥਾਂ ਬਣਾਉਣ ਵਾਸਤੇ {{count}} ਪੁਰਾਣੇ ਪਾਰਕਿੰਗ ਰਿਕਾਰਡ ਮਿਟਾ ਦਿੱਤੇ ਗਏ।',
  },
  'history.storagePhotos_one': {
    en: 'On {{when}}, your device storage was full, so the photo from {{count}} older parking record was removed to make space.',
    'zh-CN': '在 {{when}},你的设备存储已满,因此为了腾出空间,移除了 {{count}} 条较旧停车记录中的照片。',
    vi: 'Vào {{when}}, bộ nhớ thiết bị của bạn đã đầy, nên ảnh từ {{count}} bản ghi đỗ xe cũ đã bị xoá để lấy chỗ trống.',
    id: 'Pada {{when}}, penyimpanan perangkatmu penuh, jadi foto dari {{count}} catatan parkir lama dihapus untuk memberi ruang.',
    ko: '{{when}}에 기기 저장 공간이 가득 차서, 공간 확보를 위해 오래된 주차 기록 {{count}}개의 사진이 삭제되었습니다.',
    it: 'In data {{when}}, lo storage del dispositivo era pieno, quindi la foto di {{count}} vecchio record di parcheggio è stata rimossa per fare spazio.',
    el: 'Στις {{when}}, ο αποθηκευτικός χώρος της συσκευής σου ήταν γεμάτος, οπότε η φωτογραφία από {{count}} παλαιότερο αρχείο στάθμευσης αφαιρέθηκε για να ελευθερωθεί χώρος.',
    hi: '{{when}} को आपके डिवाइस का स्टोरेज भर गया था, इसलिए जगह बनाने के लिए {{count}} पुराने पार्किंग रिकॉर्ड की फोटो हटा दी गई।',
    pa: '{{when}} ਨੂੰ ਤੁਹਾਡੇ ਡਿਵਾਈਸ ਦੀ ਸਟੋਰੇਜ ਭਰ ਗਈ ਸੀ, ਇਸ ਲਈ ਥਾਂ ਬਣਾਉਣ ਵਾਸਤੇ {{count}} ਪੁਰਾਣੇ ਪਾਰਕਿੰਗ ਰਿਕਾਰਡ ਦੀ ਫੋਟੋ ਹਟਾ ਦਿੱਤੀ ਗਈ।',
  },
  'history.storagePhotos_other': {
    en: 'On {{when}}, your device storage was full, so photos from {{count}} older parking records were removed to make space.',
    'zh-CN': '在 {{when}},你的设备存储已满,因此为了腾出空间,移除了 {{count}} 条较旧停车记录中的照片。',
    vi: 'Vào {{when}}, bộ nhớ thiết bị của bạn đã đầy, nên ảnh từ {{count}} bản ghi đỗ xe cũ đã bị xoá để lấy chỗ trống.',
    id: 'Pada {{when}}, penyimpanan perangkatmu penuh, jadi foto dari {{count}} catatan parkir lama dihapus untuk memberi ruang.',
    ko: '{{when}}에 기기 저장 공간이 가득 차서, 공간 확보를 위해 오래된 주차 기록 {{count}}개의 사진이 삭제되었습니다.',
    it: 'In data {{when}}, lo storage del dispositivo era pieno, quindi le foto di {{count}} vecchi record di parcheggio sono state rimosse per fare spazio.',
    el: 'Στις {{when}}, ο αποθηκευτικός χώρος της συσκευής σου ήταν γεμάτος, οπότε οι φωτογραφίες από {{count}} παλαιότερα αρχεία στάθμευσης αφαιρέθηκαν για να ελευθερωθεί χώρος.',
    hi: '{{when}} को आपके डिवाइस का स्टोरेज भर गया था, इसलिए जगह बनाने के लिए {{count}} पुराने पार्किंग रिकॉर्ड की फोटो हटा दी गईं।',
    pa: '{{when}} ਨੂੰ ਤੁਹਾਡੇ ਡਿਵਾਈਸ ਦੀ ਸਟੋਰੇਜ ਭਰ ਗਈ ਸੀ, ਇਸ ਲਈ ਥਾਂ ਬਣਾਉਣ ਵਾਸਤੇ {{count}} ਪੁਰਾਣੇ ਪਾਰਕਿੰਗ ਰਿਕਾਰਡਾਂ ਦੀਆਂ ਫੋਟੋਆਂ ਹਟਾ ਦਿੱਤੀਆਂ ਗਈਆਂ।',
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
      // The line says when, and how many, in every form of every language.
      if (!s.includes('{{when}}')) problems.push(`${locale}: ${path} leaves out {{when}}`)
      if (!s.includes('{{count}}')) problems.push(`${locale}: ${path} leaves out {{count}}`)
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
    // Keep the file's own line endings (a Windows checkout has CRLF), so a
    // run that changes no string writes nothing, as the scripts after it do.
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
