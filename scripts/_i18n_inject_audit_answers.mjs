/**
 * Answer card i18n (design audit F1, F2 and F6, fix/audit-p0-p1): the
 * strings for the result screen's four answer states (src/lib/answer-state.ts,
 * ParkingResult.tsx). Idempotent: running it twice leaves the files
 * byte-identical after the first run.
 *
 * Run order: after scripts/_i18n_inject_pdf_free_to_park.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park, this
 * script, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check and deleted_records. Never re-run the T0a to T1b
 * scripts. The T4 script still carries the old
 * `result.permit.noStandardApplies`, so running T4 again brings it back
 * until this script runs too. The copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry any key this script
 * owns, which is checked below before anything is written, so running either
 * of them again after this script changes nothing.
 *
 * ADDITIONS (new keys), all shown in the answer card:
 *   - `result.answer.accessibleOnly`, `permitHoldersOnly` and
 *     `permitAreaOnly`: the headline when parking is allowed now only for
 *     accessible parking permit holders, or only for permit holders in a
 *     permit zone in force (with the sign's area when it names one). Before
 *     the audit the card said "You can park here" there, sometimes with an
 *     "Until" time that was really when the permit zone ends (F1). Each
 *     uses its locale's own terms: the accessible permit as in
 *     prefs.permitType.accessible, and "Permit Area" as in
 *     result.permitZone.headerWithArea (checked below).
 *   - `result.answer.noPermitDontPark`: the red line under those headlines
 *     when no saved permit fits.
 *   - `result.answer.withoutPermit`: the label for the answer that applies
 *     to anyone without a permit, which replaces "Standard answer" (F2):
 *     above the headline when the sign prints an exception for one of the
 *     driver's saved permit types, and on the "Without a permit" line beside
 *     "With your permit" (result.permit.kicker). A short label, no full stop.
 *   - `result.answer.payToPark`: the headline when parking is allowed now
 *     but must be paid for.
 *   - `result.answer.probably`, `probablyUntil`, `checkEndTime`, `checkSign`
 *     and `reasonLowConfidence`: the unsure answer (F6), when part of the
 *     sign is hard to read, two parts disagree or the reading is low
 *     confidence. The reason line reuses unclearSign.obscuredTitle and
 *     unclearSign.contradictoryTitle, and adds reasonLowConfidence for a sign
 *     that looked readable. checkEndTime goes under an unsure answer that
 *     shows a time, checkSign under one that shows none.
 * REWRITES (keys that were already there):
 *   - `result.permit.noStandardApplies`: the line after No to a permit's
 *     question in the "With your permit" card. It said "Only the standard
 *     answer applies", and the card no longer says "Standard answer": the
 *     answer it means is labelled "Without a permit".
 * The terms follow each locale's existing result screen strings, in the
 * register the i18n rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你,
 * gender-neutral hi and pa. zh-CN keeps the ASCII comma most of its result
 * strings use. Five additions and the rewrite are marked legal: they tell a
 * driver who may park, and they are in docs/legal-review-queue.md (Permits).
 *
 * Writes nothing (exit 1) when:
 *   - a key has no text for one of the 9 locales, or a rewritten key isn't
 *     there to rewrite;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - the "Without a permit" label ends in a full stop, an accessible
 *     headline doesn't use its locale's accessible permit term, or the area
 *     headline doesn't use the "Permit Area" words its locale's permit zone
 *     heading uses;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_audit_answers.mjs
 * List:  node scripts/_i18n_inject_audit_answers.mjs --list
 *        prints every key this script adds or rewrites and the locales it
 *        writes, for a translation review ('legal' marks a statement a
 *        lawyer should read). Writes nothing.
 * Other: node scripts/_i18n_inject_audit_answers.mjs --dir <locales dir>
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

/** Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md, Permits). */
export const LEGAL = new Set([
  'result.answer.accessibleOnly',
  'result.answer.permitHoldersOnly',
  'result.answer.permitAreaOnly',
  'result.answer.noPermitDontPark',
  'result.answer.withoutPermit',
  'result.permit.noStandardApplies',
])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  'result.answer.accessibleOnly': {
    en: 'Accessible permit holders only',
    'zh-CN': '仅限无障碍停车许可证持有者',
    vi: 'Chỉ dành cho người có giấy phép đỗ xe tiếp cận',
    id: 'Hanya pemegang izin parkir aksesibel',
    ko: '장애인 주차 허가증 소지자 전용',
    it: 'Solo titolari di permesso di parcheggio accessibile',
    el: 'Μόνο για κατόχους άδειας προσβάσιμης στάθμευσης',
    hi: 'केवल सुलभ पार्किंग परमिट धारकों के लिए',
    pa: 'ਸਿਰਫ਼ ਪਹੁੰਚਯੋਗ ਪਾਰਕਿੰਗ ਪਰਮਿਟ ਧਾਰਕਾਂ ਲਈ',
  },
  'result.answer.permitHoldersOnly': {
    en: 'Permit holders only',
    'zh-CN': '仅限许可证持有者',
    vi: 'Chỉ dành cho người có giấy phép',
    id: 'Hanya pemegang izin',
    ko: '허가증 소지자 전용',
    it: 'Solo titolari di permesso',
    el: 'Μόνο για κατόχους άδειας',
    hi: 'केवल परमिट धारकों के लिए',
    pa: 'ਸਿਰਫ਼ ਪਰਮਿਟ ਧਾਰਕਾਂ ਲਈ',
  },
  'result.answer.permitAreaOnly': {
    en: 'Permit Area {{area}} holders only',
    'zh-CN': '仅限许可证区域 {{area}} 持有者',
    vi: 'Chỉ dành cho người có giấy phép cho Khu vực Giấy phép {{area}}',
    id: 'Hanya pemegang izin untuk Area Izin {{area}}',
    ko: '허가 구역 {{area}} 허가증 소지자 전용',
    it: "Solo titolari di permesso per l'Area Permesso {{area}}",
    el: 'Μόνο για κατόχους άδειας για την Περιοχή Άδειας {{area}}',
    hi: 'केवल परमिट क्षेत्र {{area}} के परमिट धारकों के लिए',
    pa: 'ਸਿਰਫ਼ ਪਰਮਿਟ ਖੇਤਰ {{area}} ਦੇ ਪਰਮਿਟ ਧਾਰਕਾਂ ਲਈ',
  },
  'result.answer.noPermitDontPark': {
    en: "Don't park here without a permit.",
    'zh-CN': '没有许可证,请不要在此停车。',
    vi: 'Đừng đỗ ở đây nếu không có giấy phép.',
    id: 'Jangan parkir di sini tanpa izin.',
    ko: '허가증 없이 여기 주차하지 마세요.',
    it: 'Non parcheggiare qui senza un permesso.',
    el: 'Μην παρκάρεις εδώ χωρίς άδεια.',
    hi: 'परमिट के बिना यहाँ पार्क न करें।',
    pa: 'ਪਰਮਿਟ ਤੋਂ ਬਿਨਾਂ ਇੱਥੇ ਪਾਰਕ ਨਾ ਕਰੋ।',
  },
  'result.answer.withoutPermit': {
    en: 'Without a permit',
    'zh-CN': '没有许可证',
    vi: 'Không có giấy phép',
    id: 'Tanpa izin',
    ko: '허가증 없이',
    it: 'Senza permesso',
    el: 'Χωρίς άδεια',
    hi: 'परमिट के बिना',
    pa: 'ਪਰਮਿਟ ਤੋਂ ਬਿਨਾਂ',
  },
  'result.answer.payToPark': {
    en: 'You can park if you pay',
    'zh-CN': '付费后可以在此停车',
    vi: 'Bạn có thể đỗ xe ở đây nếu trả phí',
    id: 'Kamu bisa parkir di sini kalau membayar',
    ko: '결제하면 여기 주차할 수 있습니다',
    it: 'Puoi parcheggiare qui se paghi',
    el: 'Μπορείς να παρκάρεις εδώ αν πληρώσεις',
    hi: 'भुगतान करके आप यहाँ पार्क कर सकते हैं',
    pa: 'ਭੁਗਤਾਨ ਕਰਕੇ ਤੁਸੀਂ ਇੱਥੇ ਪਾਰਕ ਕਰ ਸਕਦੇ ਹੋ',
  },
  'result.answer.probably': {
    en: 'You can probably park here',
    'zh-CN': '大概可以在此停车',
    vi: 'Có lẽ bạn có thể đỗ xe ở đây',
    id: 'Kemungkinan besar kamu bisa parkir di sini',
    ko: '아마 여기 주차할 수 있습니다',
    it: 'Probabilmente puoi parcheggiare qui',
    el: 'Μάλλον μπορείς να παρκάρεις εδώ',
    hi: 'शायद आप यहाँ पार्क कर सकते हैं',
    pa: 'ਸ਼ਾਇਦ ਤੁਸੀਂ ਇੱਥੇ ਪਾਰਕ ਕਰ ਸਕਦੇ ਹੋ',
  },
  'result.answer.probablyUntil': {
    en: 'Probably until {{when}}',
    'zh-CN': '大概到 {{when}}',
    vi: 'Có lẽ đến {{when}}',
    id: 'Kemungkinan sampai {{when}}',
    ko: '아마 {{when}}까지',
    it: 'Probabilmente fino alle {{when}}',
    el: 'Μάλλον μέχρι {{when}}',
    hi: 'शायद {{when}} तक',
    pa: 'ਸ਼ਾਇਦ {{when}} ਤੱਕ',
  },
  'result.answer.checkEndTime': {
    en: 'Check the end time on the sign before you leave the car.',
    'zh-CN': '离开车之前,请你在标志上核对结束时间。',
    vi: 'Hãy kiểm tra giờ kết thúc trên biển báo trước khi rời xe.',
    id: 'Periksa jam berakhirnya di rambu sebelum kamu meninggalkan mobil.',
    ko: '차를 떠나기 전에 표지판에서 끝나는 시간을 확인하세요.',
    it: "Controlla l'orario di fine sul cartello prima di lasciare l'auto.",
    el: 'Έλεγξε την ώρα λήξης στην πινακίδα πριν φύγεις από το αυτοκίνητο.',
    hi: 'कार छोड़ने से पहले साइन पर ख़त्म होने का समय देख लें।',
    pa: "ਕਾਰ ਛੱਡਣ ਤੋਂ ਪਹਿਲਾਂ ਚਿੰਨ੍ਹ 'ਤੇ ਖ਼ਤਮ ਹੋਣ ਦਾ ਸਮਾਂ ਦੇਖ ਲਓ।",
  },
  'result.answer.checkSign': {
    en: 'Check the sign before you leave the car.',
    'zh-CN': '离开车之前,请你看一下标志。',
    vi: 'Hãy kiểm tra biển báo trước khi rời xe.',
    id: 'Periksa rambunya sebelum kamu meninggalkan mobil.',
    ko: '차를 떠나기 전에 표지판을 확인하세요.',
    it: "Controlla il cartello prima di lasciare l'auto.",
    el: 'Έλεγξε την πινακίδα πριν φύγεις από το αυτοκίνητο.',
    hi: 'कार छोड़ने से पहले साइन देख लें।',
    pa: 'ਕਾਰ ਛੱਡਣ ਤੋਂ ਪਹਿਲਾਂ ਚਿੰਨ੍ਹ ਦੇਖ ਲਓ।',
  },
  'result.answer.reasonLowConfidence': {
    en: "ParkProof isn't sure it read this sign right.",
    'zh-CN': 'ParkProof 不确定是否正确读取了这个标志。',
    vi: 'ParkProof không chắc đã đọc đúng biển báo này.',
    id: 'ParkProof tidak yakin sudah membaca rambu ini dengan benar.',
    ko: 'ParkProof가 이 표지판을 제대로 읽었는지 확실하지 않습니다.',
    it: 'ParkProof non è sicuro di aver letto bene questo cartello.',
    el: 'Το ParkProof δεν είναι σίγουρο ότι διάβασε σωστά αυτή την πινακίδα.',
    hi: 'ParkProof को पक्का नहीं है कि उसने यह साइन सही पढ़ा है।',
    pa: 'ParkProof ਨੂੰ ਪੱਕਾ ਨਹੀਂ ਹੈ ਕਿ ਉਸ ਨੇ ਇਹ ਚਿੰਨ੍ਹ ਠੀਕ ਪੜ੍ਹਿਆ ਹੈ।',
  },
}

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// Keys that were already there, which this script owns from now on: a run
// rewrites each in place, and refuses to add one a locale doesn't have.
export const REWRITES = {
  'result.permit.noStandardApplies': {
    en: "Then the permit can't be used for this park. Only the answer without a permit applies.",
    'zh-CN': '那么这次停车不能使用该许可证。只适用没有许可证时的答复。',
    vi: 'Vậy thì không thể dùng giấy phép cho lần đỗ xe này. Chỉ áp dụng câu trả lời cho trường hợp không có giấy phép.',
    id: 'Kalau begitu, izin ini tidak bisa dipakai untuk parkir kali ini. Hanya jawaban tanpa izin yang berlaku.',
    ko: '그렇다면 이번 주차에는 허가증을 사용할 수 없습니다. 허가증이 없을 때의 답변만 적용됩니다.',
    it: 'Allora il permesso non può essere usato per questo parcheggio. Vale solo la risposta senza permesso.',
    el: 'Τότε η άδεια δεν μπορεί να χρησιμοποιηθεί για αυτή τη στάθμευση. Ισχύει μόνο η απάντηση χωρίς άδεια.',
    hi: 'तो इस पार्किंग के लिए परमिट का इस्तेमाल नहीं हो सकता। सिर्फ़ परमिट के बिना वाला जवाब लागू होता है।',
    pa: 'ਤਾਂ ਇਸ ਪਾਰਕਿੰਗ ਲਈ ਪਰਮਿਟ ਵਰਤਿਆ ਨਹੀਂ ਜਾ ਸਕਦਾ। ਸਿਰਫ਼ ਪਰਮਿਟ ਤੋਂ ਬਿਨਾਂ ਵਾਲਾ ਜਵਾਬ ਲਾਗੂ ਹੁੰਦਾ ਹੈ।',
  },
}

// ── Removed keys (all 9 locales) ────────────────────────────────────────
// Keys this script deletes from every locale that still has one. None:
// result.permit.standardKicker ("Standard answer") is no longer shown, but
// the T4 script still writes it, so it stays until a clean-up retires it
// there too.
export const REMOVED = []

/** Every key this script owns, added or rewritten. */
const OWNED = { ...ADDITIONS, ...REWRITES }

/**
 * Each locale's own words for an accessible parking permit (as in
 * prefs.permitType.accessible), which the accessible headline must use.
 * Greek declines the noun, so its check is the two words after it.
 */
export const ACCESSIBLE_TERM = {
  en: 'accessible permit',
  'zh-CN': '无障碍停车许可证',
  vi: 'giấy phép đỗ xe tiếp cận',
  id: 'izin parkir aksesibel',
  ko: '장애인 주차 허가증',
  it: 'permesso di parcheggio accessibile',
  el: 'προσβάσιμης στάθμευσης',
  hi: 'सुलभ पार्किंग परमिट',
  pa: 'ਪਹੁੰਚਯੋਗ ਪਾਰਕਿੰਗ ਪਰਮਿਟ',
}

/**
 * Each locale's "Permit Area 25", as its permit zone heading
 * (result.permitZone.headerWithArea) and its area tick box say it, which the
 * area headline must say the same way.
 */
export const PERMIT_AREA_TERM = {
  en: 'Permit Area {{area}}',
  'zh-CN': '许可证区域 {{area}}',
  vi: 'Khu vực Giấy phép {{area}}',
  id: 'Area Izin {{area}}',
  ko: '허가 구역 {{area}}',
  it: 'Area Permesso {{area}}',
  el: 'Περιοχή Άδειας {{area}}',
  hi: 'परमिट क्षेत्र {{area}}',
  pa: 'ਪਰਮਿਟ ਖੇਤਰ {{area}}',
}

const ACCESSIBLE_ONLY = 'result.answer.accessibleOnly'
const AREA_ONLY = 'result.answer.permitAreaOnly'
const WITHOUT = 'result.answer.withoutPermit'
const AREA_HEADER = 'result.permitZone.headerWithArea'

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

/** A full stop at the end, in any of the 9 locales' scripts. */
export const ENDS_IN_FULL_STOP = /[.。।]\s*$/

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
    // The label is a label: no full stop.
    if (ENDS_IN_FULL_STOP.test(String(flat[WITHOUT] ?? ''))) problems.push(`${locale}: ${WITHOUT} ends in a full stop`)
    // The accessible headline says the accessible permit the way Settings does.
    if (!String(flat[ACCESSIBLE_ONLY] ?? '').toLowerCase().includes(ACCESSIBLE_TERM[locale].toLowerCase())) {
      problems.push(`${locale}: ${ACCESSIBLE_ONLY} doesn't use "${ACCESSIBLE_TERM[locale]}"`)
    }
    // The area headline says "Permit Area 25" the way the permit zone's own heading does.
    for (const key of [AREA_ONLY, AREA_HEADER]) {
      if (!String(flat[key] ?? '').includes(PERMIT_AREA_TERM[locale])) {
        problems.push(`${locale}: ${key} doesn't say "${PERMIT_AREA_TERM[locale]}"`)
      }
    }
  }
  for (const [path, byLocale] of Object.entries(OWNED)) {
    if (typeof byLocale.en !== 'string') problems.push(`${path} has no en text`)
    for (const [locale, s] of Object.entries(byLocale)) {
      if (!LOCALES.includes(locale)) problems.push(`${path}: ${locale} is not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (/[✓⚠→≈≤±⋮·\u{1F300}-\u{1FAFF}]/u.test(s)) problems.push(`${locale}: symbol in new copy at ${path}`)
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
