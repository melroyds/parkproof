/**
 * The design audit's leftovers on PR #18 (fix/audit-p0-p1, audit F28): the
 * accessible permit's question asked from the holder's side, and the
 * accessible bay's warning without Victoria's fine outside Victoria.
 * Idempotent: running it twice leaves the files byte-identical after the
 * first run.
 *
 * Run order: after scripts/_i18n_inject_audit_a11y.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park,
 * audit_answers, audit_language, audit_a11y, this one, then the Tier 2
 * scripts perf_language, audit_words, file_check and deleted_records. Never
 * re-run the T0a to T1b scripts. No other inject script or data file writes
 * the keys this script owns: the copy pass (scripts/copy-pass/<locale>.json)
 * and the T10 review (scripts/t10-review/<locale>.json) must not carry any
 * of them, which is checked below before anything is written, so running
 * either of them again after this script changes nothing. Both are new keys
 * rather than rewrites: the T10 review carries
 * `result.permit.accessibleQuestion` (el, id, vi), and
 * `result.permitRequired.copy` keeps its reviewed text as the Victorian
 * line. The T4 script still writes the old question, which nothing shows any
 * more.
 *
 * ADDITIONS (new keys), both on the result screen:
 *   - `result.permit.accessibleHolderQuestion`: the question for a saved
 *     accessible permit (T4 item 5's safeguard), in the answer card at an
 *     accessible bay or in the "With your permit" card where the sign prints
 *     an exception. The old question ("The permit holder is in the car with
 *     me and getting out here, and their permit is displayed.") was written
 *     for a carer, so a holder who drives themselves couldn't answer it
 *     cleanly (audit F28). This one covers both, and keeps every condition
 *     the old one checked: the holder is travelling in the car (me, or
 *     someone in the car with me), is getting out here, and the permit is
 *     displayed. A statement the driver says Yes or No to, in the first
 *     person, as the old one was. Its Yes is still saved as holder_present
 *     in the permit context.
 *   - `result.permitRequired.copyNoAmount`: the accessible bay's warning when
 *     the car isn't known to be in Victoria (another state, or a place the
 *     phone can't put in a state for sure: parkingStateForCoords never
 *     guesses). `result.permitRequired.copy` said "In Victoria the fine is
 *     $400 or more" in every state (audit F28); it now shows only when the
 *     parking state is VIC. This line is that one with its middle sentence
 *     swapped for the risk with no amount ("You can be fined"), so its first
 *     and last sentences stay the reviewed text of each locale (checked
 *     below), and it names no state and no amount in any locale.
 * The terms follow each locale's existing result screen strings, in the
 * register the i18n rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你,
 * gender-neutral hi and pa (both questions use the honorific plural, as the
 * old question did). zh-CN keeps the ASCII comma its result strings use and
 * the full-width brackets of result.payRequired.ack. Both keys are marked
 * legal: they tell a driver when an accessible permit may be used and what
 * parking without one risks (docs/legal-review-queue.md, Permits). These
 * keys are never printed in a PDF, so the PDF fonts need no new glyphs.
 *
 * Writes nothing (exit 1) when:
 *   - an addition has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - the en question leaves out one of the old question's conditions;
 *   - the no-amount line has a digit, a dollar sign or Victoria's name in
 *     any locale, or its first or last sentence isn't the Victorian line's;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_audit_leftovers.mjs
 * List:  node scripts/_i18n_inject_audit_leftovers.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review ('legal' marks a statement a lawyer should
 *        read). Writes nothing.
 * Other: node scripts/_i18n_inject_audit_leftovers.mjs --dir <locales dir>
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

const QUESTION = 'result.permit.accessibleHolderQuestion'
const NO_AMOUNT = 'result.permitRequired.copyNoAmount'
/** The Victorian line, whose first and last sentences the no-amount line keeps. */
const VICTORIA_LINE = 'result.permitRequired.copy'

/** Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md, Permits). */
export const LEGAL = new Set([QUESTION, NO_AMOUNT])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  [QUESTION]: {
    en: 'The permit holder (me, or someone in the car with me) is getting out here, and the permit is displayed.',
    'zh-CN': '许可证持有人（我本人或和我同车的人）会在这里下车,而且许可证已展示。',
    vi: 'Người có giấy phép (là tôi, hoặc người đi cùng xe với tôi) sẽ xuống xe tại đây, và giấy phép đang được hiển thị trên xe.',
    id: 'Pemegang izin (saya sendiri, atau orang yang semobil dengan saya) turun di sini, dan izinnya dipajang di mobil.',
    ko: '허가증 소지자(저 또는 저와 함께 차에 탄 사람)가 여기서 내리며, 허가증이 보이게 놓여 있습니다.',
    it: 'La persona titolare del permesso (io, o qualcuno in auto con me) scende qui, e il permesso è esposto.',
    el: 'Το άτομο που έχει την άδεια (εγώ ή κάποιος που είναι στο αυτοκίνητο μαζί μου) κατεβαίνει εδώ, και η άδεια είναι σε εμφανές σημείο.',
    hi: 'परमिट धारक (मैं, या मेरे साथ गाड़ी में मौजूद व्यक्ति) यहीं उतर रहे हैं, और परमिट दिखाई दे रहा है।',
    pa: 'ਪਰਮਿਟ ਧਾਰਕ (ਮੈਂ, ਜਾਂ ਮੇਰੇ ਨਾਲ ਕਾਰ ਵਿੱਚ ਮੌਜੂਦ ਵਿਅਕਤੀ) ਇੱਥੇ ਉਤਰ ਰਹੇ ਹਨ, ਅਤੇ ਪਰਮਿਟ ਦਿਖਾਈ ਦੇ ਰਿਹਾ ਹੈ।',
  },
  [NO_AMOUNT]: {
    en: "Parking here without a valid accessible parking permit clearly displayed is an offence. You can be fined, and the bay is reserved for people who need it. If you don't have one, scan a different spot.",
    'zh-CN':
      '在这里停车却没有清楚出示有效的无障碍停车许可证属于违法。你可能会被罚款,而这个车位是留给真正需要的人的。如果你没有许可证,请换个车位扫描。',
    vi: 'Đỗ xe ở đây mà không có giấy phép đỗ xe tiếp cận hợp lệ được hiển thị rõ ràng là vi phạm. Bạn có thể bị phạt, và chỗ đỗ này dành riêng cho người cần đến nó. Nếu bạn không có giấy phép, hãy quét một chỗ khác.',
    id: 'Parkir di sini tanpa izin parkir aksesibel sah yang ditampilkan dengan jelas adalah pelanggaran. Kamu bisa didenda, dan tempat ini dikhususkan untuk orang yang membutuhkannya. Jika kamu tidak punya, pindai tempat lain.',
    ko: '유효한 장애인 주차 허가증을 잘 보이게 두지 않고 여기 주차하면 위반입니다. 벌금을 물 수 있고, 이 자리는 정말 필요한 분들을 위한 곳이에요. 허가증이 없으시면 다른 자리를 스캔해보세요.',
    it: "Parcheggiare qui senza un permesso di parcheggio accessibile valido chiaramente esposto è un'infrazione. Puoi ricevere una multa, e il posto è riservato a chi ne ha bisogno. Se non ne hai uno, scansiona un altro posto.",
    el: 'Αν παρκάρεις εδώ χωρίς έγκυρη άδεια προσβάσιμης στάθμευσης σε εμφανές σημείο, διαπράττεις παράβαση. Μπορεί να σου επιβληθεί πρόστιμο, και η θέση προορίζεται για όσους τη χρειάζονται. Αν δεν έχεις άδεια, σάρωσε άλλη θέση.',
    hi: 'वैध सुलभ पार्किंग परमिट साफ़ दिखाए बिना यहाँ पार्क करना अपराध है। आप पर जुर्माना लग सकता है, और यह जगह उन लोगों के लिए आरक्षित है जिन्हें इसकी ज़रूरत है। अगर आपके पास परमिट नहीं है, तो कोई दूसरी जगह स्कैन करें।',
    pa: "ਜਾਇਜ਼ ਪਹੁੰਚਯੋਗ ਪਾਰਕਿੰਗ ਪਰਮਿਟ ਨੂੰ ਸਪਸ਼ਟ ਤੌਰ 'ਤੇ ਦਿਖਾਏ ਬਿਨਾਂ ਇੱਥੇ ਪਾਰਕਿੰਗ ਕਰਨਾ ਅਪਰਾਧ ਹੈ। ਤੁਹਾਨੂੰ ਜੁਰਮਾਨਾ ਹੋ ਸਕਦਾ ਹੈ, ਅਤੇ ਇਹ ਥਾਂ ਉਨ੍ਹਾਂ ਲਈ ਰਾਖਵੀਂ ਹੈ ਜਿਨ੍ਹਾਂ ਨੂੰ ਇਸਦੀ ਲੋੜ ਹੈ। ਜੇ ਤੁਹਾਡੇ ਕੋਲ ਨਹੀਂ ਹੈ, ਤਾਂ ਕੋਈ ਹੋਰ ਥਾਂ ਸਕੈਨ ਕਰੋ।",
  },
}

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// Keys that were already there, which this script would own: a run
// rewrites each in place, and refuses to add one a locale doesn't have.
// None (see the run order above for why both are new keys).
export const REWRITES = {}

// ── Removed keys (all 9 locales) ────────────────────────────────────────
// Keys this script deletes from every locale that still has one. None.
export const REMOVED = []

/** Every key this script owns, added or rewritten. */
const OWNED = { ...ADDITIONS, ...REWRITES }

/** Victoria's name in each locale's Victorian line: the no-amount line never says it. */
export const VICTORIA = {
  en: 'Victoria',
  'zh-CN': '维多利亚',
  vi: 'Victoria',
  id: 'Victoria',
  ko: 'Victoria',
  it: 'Victoria',
  el: 'Βικτώρια',
  hi: 'विक्टोरिया',
  pa: 'ਵਿਕਟੋਰੀਆ',
}

/** The conditions the old question checked, in its en words: the en question keeps each. */
export const EN_CONDITIONS = ['permit holder', 'in the car with me', 'getting out here', 'displayed']

/** A sentence ends at a full stop: Latin, Chinese or Devanagari (Punjabi uses the danda too). */
const SENTENCE_END = /[.。।]/g

/** The text up to and including its first full stop. */
export function firstSentence(s) {
  SENTENCE_END.lastIndex = 0
  const m = SENTENCE_END.exec(s)
  return m ? s.slice(0, m.index + 1) : s
}

/** The text after its last full stop but one: its last sentence. */
export function lastSentence(s) {
  const ends = [...s.matchAll(SENTENCE_END)].map((m) => m.index)
  if (ends.length < 2) return s
  return s.slice(ends[ends.length - 2] + 1).trimStart()
}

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
    // The no-amount line: no amount and no state, and the Victorian line's first and last sentences.
    const noAmount = String(flat[NO_AMOUNT] ?? '')
    const victorian = String(flat[VICTORIA_LINE] ?? '')
    if (/[0-9$]/.test(noAmount)) problems.push(`${locale}: ${NO_AMOUNT} has an amount`)
    if (noAmount.includes(VICTORIA[locale])) problems.push(`${locale}: ${NO_AMOUNT} names Victoria`)
    if (!victorian.includes(VICTORIA[locale])) problems.push(`${locale}: ${VICTORIA_LINE} doesn't name "${VICTORIA[locale]}"`)
    if (firstSentence(noAmount) !== firstSentence(victorian)) problems.push(`${locale}: ${NO_AMOUNT} doesn't open as ${VICTORIA_LINE} does`)
    if (lastSentence(noAmount) !== lastSentence(victorian)) problems.push(`${locale}: ${NO_AMOUNT} doesn't end as ${VICTORIA_LINE} does`)
  }
  for (const [path, byLocale] of Object.entries(OWNED)) {
    if (typeof byLocale.en !== 'string') problems.push(`${path} has no en text`)
    for (const [locale, s] of Object.entries(byLocale)) {
      if (!LOCALES.includes(locale)) problems.push(`${path}: ${locale} is not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (/[✓⚠→≈≤±⋮\u{1F300}-\u{1FAFF}]/u.test(s)) problems.push(`${locale}: symbol in new copy at ${path}`)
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
  // The question keeps every condition the old one checked.
  for (const words of EN_CONDITIONS) {
    if (!String(ADDITIONS[QUESTION].en).includes(words)) problems.push(`the en question leaves out "${words}"`)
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
    // Each file keeps its own line endings: core.autocrlf checks them out
    // with CRLF on Windows, and git stores LF either way.
    const eol = original[locale].includes('\r\n') ? '\r\n' : '\n'
    const next = JSON.stringify(data[locale], null, 2).replace(/\n/g, eol) + eol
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
