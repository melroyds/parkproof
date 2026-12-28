/**
 * The reading's own words in the app's language (design audit F4, F23 and
 * A11Y-06, fix/audit-p0-p1): the result screen's scope headings and the
 * accessible parking symbol's name, which the app now translates itself,
 * and the privacy policy's line on the language a scan sends. Idempotent:
 * running it twice leaves the files byte-identical after the first run.
 *
 * Run order: after scripts/_i18n_inject_audit_answers.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park,
 * audit_answers, this script, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check and deleted_records. Never re-run the T0a to T1b
 * scripts. The copy pass (scripts/copy-pass/<locale>.json) and the T10
 * review (scripts/t10-review/<locale>.json) must not carry any key this
 * script owns, which is checked below before anything is written, so running
 * either of them again after this script changes nothing.
 *
 * ADDITIONS (new keys):
 *   - `result.scope.left`, `right`, `up`, `down`, `both`, `wholeSign` and
 *     `bay`: the headings over the rule chips on the result screen ("On the
 *     sign"), one per part of the sign. The sign reader writes each part's
 *     scope in English from a fixed list ("← Left arrow", "Whole sign",
 *     "Bay 12"), because records, re-checks and the "Whole sign" rule rely
 *     on it, and the app shows the translated words (src/lib/model-text.ts,
 *     scopeLabel). For an arrow the app draws the arrow before the words,
 *     so the words carry no arrow. `bay` keeps {{number}}, the bay number
 *     printed on the sign.
 *   - `result.symbol.accessible`: what a screen reader hears where a sign
 *     shows the accessible parking symbol (the wheelchair), which the app
 *     shows as an icon in the chips and in the "With your permit" card
 *     (src/components/SignWords.tsx). It uses each locale's own words for
 *     accessible parking, as in prefs.permitType.accessible (checked below).
 *   - `privacy.anonymousScanLanguage`: the privacy policy sentence right
 *     after privacy.anonymousAnthropic, in the same list item: each scan and
 *     re-check now sends the app's language too. A new key, because
 *     privacy.anonymousAnthropic is written by the T4 script, the copy pass
 *     and the T10 review. Marked legal: it says what leaves the phone
 *     (docs/legal-review-queue.md, Privacy policy).
 * The terms follow each locale's existing strings: "re-check" and "scan" as
 * privacy.anonymousAnthropic says them, "bay" as the workday and accessible
 * bay strings do, in the register the i18n rules set (CLAUDE.md): el εσύ,
 * id kamu, zh-CN 你, gender-neutral hi and pa. The zh-CN privacy sentence
 * uses full-width punctuation, as the newest privacy strings do.
 *
 * Writes nothing (exit 1) when:
 *   - a key has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol (an arrow included: the app draws
 *     the arrows), or the en text says "session", uses banned wording or
 *     says "ticket" alone;
 *   - the symbol's name doesn't use its locale's words for accessible
 *     parking, or the privacy sentence doesn't name ParkProof;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_audit_language.mjs
 * List:  node scripts/_i18n_inject_audit_language.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review ('legal' marks a statement a lawyer should
 *        read). Writes nothing.
 * Other: node scripts/_i18n_inject_audit_language.mjs --dir <locales dir>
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

/** Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md, Privacy policy). */
export const LEGAL = new Set(['privacy.anonymousScanLanguage'])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  // Heading over the rule chips for the part of the sign under a left
  // arrow. The app shows the arrow before it.
  'result.scope.left': {
    en: 'Left arrow',
    'zh-CN': '左箭头',
    vi: 'Mũi tên trái',
    id: 'Panah kiri',
    ko: '왼쪽 화살표',
    it: 'Freccia a sinistra',
    el: 'Βέλος αριστερά',
    hi: 'बायाँ तीर',
    pa: 'ਖੱਬਾ ਤੀਰ',
  },
  // As above, right arrow.
  'result.scope.right': {
    en: 'Right arrow',
    'zh-CN': '右箭头',
    vi: 'Mũi tên phải',
    id: 'Panah kanan',
    ko: '오른쪽 화살표',
    it: 'Freccia a destra',
    el: 'Βέλος δεξιά',
    hi: 'दायाँ तीर',
    pa: 'ਸੱਜਾ ਤੀਰ',
  },
  // As above, up arrow.
  'result.scope.up': {
    en: 'Up arrow',
    'zh-CN': '上箭头',
    vi: 'Mũi tên lên',
    id: 'Panah atas',
    ko: '위쪽 화살표',
    it: 'Freccia in alto',
    el: 'Βέλος πάνω',
    hi: 'ऊपर का तीर',
    pa: 'ਉੱਪਰ ਵਾਲਾ ਤੀਰ',
  },
  // As above, down arrow.
  'result.scope.down': {
    en: 'Down arrow',
    'zh-CN': '下箭头',
    vi: 'Mũi tên xuống',
    id: 'Panah bawah',
    ko: '아래쪽 화살표',
    it: 'Freccia in basso',
    el: 'Βέλος κάτω',
    hi: 'नीचे का तीर',
    pa: 'ਹੇਠਾਂ ਵਾਲਾ ਤੀਰ',
  },
  // Rules that apply on both sides of the sign (a two-way arrow).
  'result.scope.both': {
    en: 'Both directions',
    'zh-CN': '两个方向',
    vi: 'Cả hai hướng',
    id: 'Kedua arah',
    ko: '양방향',
    it: 'Entrambe le direzioni',
    el: 'Και οι δύο κατευθύνσεις',
    hi: 'दोनों दिशाएँ',
    pa: 'ਦੋਵੇਂ ਦਿਸ਼ਾਵਾਂ',
  },
  // Rules for the whole sign, shown only when the sign has several parts.
  'result.scope.wholeSign': {
    en: 'Whole sign',
    'zh-CN': '整个标志',
    vi: 'Toàn bộ biển báo',
    id: 'Seluruh rambu',
    ko: '표지판 전체',
    it: 'Tutto il cartello',
    el: 'Ολόκληρη η πινακίδα',
    hi: 'पूरा साइन',
    pa: 'ਪੂਰਾ ਚਿੰਨ੍ਹ',
  },
  // {{number}} is the bay number printed on the sign, such as 12.
  'result.scope.bay': {
    en: 'Bay {{number}}',
    'zh-CN': '{{number}} 号车位',
    vi: 'Chỗ đỗ số {{number}}',
    id: 'Petak parkir {{number}}',
    ko: '{{number}}번 주차 칸',
    it: 'Posto {{number}}',
    el: 'Θέση {{number}}',
    hi: 'पार्किंग जगह नंबर {{number}}',
    pa: 'ਪਾਰਕਿੰਗ ਥਾਂ ਨੰਬਰ {{number}}',
  },
  // Read out where the sign shows the wheelchair symbol, which the app
  // shows as an icon.
  'result.symbol.accessible': {
    en: 'Accessible parking symbol',
    'zh-CN': '无障碍停车符号',
    vi: 'Biểu tượng đỗ xe tiếp cận',
    id: 'Simbol parkir aksesibel',
    ko: '장애인 주차 표시',
    it: 'Simbolo di parcheggio accessibile',
    el: 'Σύμβολο προσβάσιμης στάθμευσης',
    hi: 'सुलभ पार्किंग का चिह्न',
    pa: 'ਪਹੁੰਚਯੋਗ ਪਾਰਕਿੰਗ ਦਾ ਨਿਸ਼ਾਨ',
  },
  // Privacy policy sentence right after the one about Anthropic
  // (privacy.anonymousAnthropic), in the same list item.
  'privacy.anonymousScanLanguage': {
    en: 'Each scan and re-check also sends the language ParkProof is set to, so questions and notes about the sign can come back in that language.',
    'zh-CN': '每次扫描和重新检查还会发送你为 ParkProof 设置的语言，这样关于标志的问题和说明就能用这种语言返回。',
    vi: 'Mỗi lần quét và kiểm tra lại cũng gửi kèm ngôn ngữ bạn đã đặt cho ParkProof, để các câu hỏi và ghi chú về biển báo có thể được trả về bằng ngôn ngữ đó.',
    id: 'Setiap pemindaian dan cek ulang juga mengirim bahasa yang kamu atur untuk ParkProof, supaya pertanyaan dan catatan tentang rambu bisa dikirim balik dalam bahasa itu.',
    ko: '스캔하거나 다시 확인할 때마다 ParkProof에 설정한 언어도 함께 전송되어, 표지판에 관한 질문과 설명을 그 언어로 받을 수 있습니다.',
    it: 'Ogni scansione e ogni ricontrollo inviano anche la lingua impostata in ParkProof, così le domande e le note sul cartello possono arrivare in quella lingua.',
    el: 'Κάθε σάρωση και κάθε νέος έλεγχος στέλνουν επίσης τη γλώσσα που έχεις ορίσει στο ParkProof, ώστε οι ερωτήσεις και οι σημειώσεις για την πινακίδα να μπορούν να έρχονται σε αυτή τη γλώσσα.',
    hi: 'हर स्कैन और दोबारा जाँच के साथ वह भाषा भी भेजी जाती है जो ParkProof में चुनी गई है, ताकि साइन के बारे में सवाल और टिप्पणियाँ उसी भाषा में आ सकें।',
    pa: 'ਹਰ ਸਕੈਨ ਅਤੇ ਮੁੜ ਜਾਂਚ ਨਾਲ ਉਹ ਭਾਸ਼ਾ ਵੀ ਭੇਜੀ ਜਾਂਦੀ ਹੈ ਜੋ ParkProof ਵਿੱਚ ਚੁਣੀ ਗਈ ਹੈ, ਤਾਂ ਜੋ ਚਿੰਨ੍ਹ ਬਾਰੇ ਸਵਾਲ ਅਤੇ ਟਿੱਪਣੀਆਂ ਉਸੇ ਭਾਸ਼ਾ ਵਿੱਚ ਆ ਸਕਣ।',
  },
}

// ── Rewritten and removed keys ──────────────────────────────────────────
// None: this script only adds keys.
export const REWRITES = {}
export const REMOVED = []

/** Every key this script owns. */
const OWNED = { ...ADDITIONS, ...REWRITES }

/** The scope headings: the app draws an arrow's glyph itself, before the words. */
export const SCOPE_KEYS = Object.keys(ADDITIONS).filter((k) => k.startsWith('result.scope.'))

/**
 * Each locale's own words for accessible parking (as in
 * prefs.permitType.accessible and result.answer.accessibleOnly), which the
 * symbol's name must use.
 */
export const ACCESSIBLE_PARKING_TERM = {
  en: 'accessible parking',
  'zh-CN': '无障碍停车',
  vi: 'đỗ xe tiếp cận',
  id: 'parkir aksesibel',
  ko: '장애인 주차',
  it: 'parcheggio accessibile',
  el: 'προσβάσιμης στάθμευσης',
  hi: 'सुलभ पार्किंग',
  pa: 'ਪਹੁੰਚਯੋਗ ਪਾਰਕਿੰਗ',
}

const SYMBOL = 'result.symbol.accessible'
const PRIVACY = 'privacy.anonymousScanLanguage'
const BAY = 'result.scope.bay'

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

/** Symbols and emoji new copy never uses, arrows included (the app draws a scope's arrow itself). */
export const SYMBOL_RE = /[\u2190-\u21FF\u2B05-\u2B07\u2B0C✓⚠≈≤±⋮·\u{1F300}-\u{1FAFF}]/u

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
    // The symbol's name says accessible parking the way the rest of the locale does.
    if (!String(flat[SYMBOL] ?? '').toLowerCase().includes(ACCESSIBLE_PARKING_TERM[locale].toLowerCase())) {
      problems.push(`${locale}: ${SYMBOL} doesn't use "${ACCESSIBLE_PARKING_TERM[locale]}"`)
    }
    // The app's name is never translated.
    if (!String(flat[PRIVACY] ?? '').includes('ParkProof')) problems.push(`${locale}: ${PRIVACY} doesn't name ParkProof`)
    // The bay number stays a variable.
    if (!String(flat[BAY] ?? '').includes('{{number}}')) problems.push(`${locale}: ${BAY} has no {{number}}`)
  }
  for (const [path, byLocale] of Object.entries(OWNED)) {
    if (typeof byLocale.en !== 'string') problems.push(`${path} has no en text`)
    for (const [locale, s] of Object.entries(byLocale)) {
      if (!LOCALES.includes(locale)) problems.push(`${path}: ${locale} is not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (SYMBOL_RE.test(s)) problems.push(`${locale}: symbol in new copy at ${path}`)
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
  for (const path of LEGAL) if (!(path in OWNED)) problems.push(`${path} is marked legal but this script doesn't write it`)
  return problems
}

/**
 * The copy pass and the T10 review run before this script and would win if
 * run again after it, so a key this script owns must not be in any of their
 * files.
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
    }
  }
  return problems
}

function main() {
  if (process.argv.includes('--list')) {
    for (const [path, byLocale] of Object.entries(OWNED)) {
      const tags = [`added: ${Object.keys(byLocale).join(' ')}`, LEGAL.has(path) ? 'legal' : null].filter(Boolean)
      console.log(`      ${path}  (${tags.join(', ')})`)
    }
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
    for (const [path, byLocale] of Object.entries(ADDITIONS)) {
      if (typeof byLocale[locale] !== 'string') fail(`no ${locale} text for new key ${path}`)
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
