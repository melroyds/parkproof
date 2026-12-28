/**
 * PDF guidance line i18n ("You can park", once "Free to park"): the first
 * words of the guidance line that every PDF showing a record draws
 * (buildGuidance in src/lib/pdf.ts, through sessionRows and drawSessionBlock:
 * the evidence PDF, the appeal letter PDF, the account export PDF and the
 * workday PDF), when the record has no expiry or the PDF is made before it.
 * Idempotent: running it twice leaves the files byte-identical after the
 * first run.
 *
 * Run order: after scripts/_i18n_inject_pdf_windows.mjs, where PR #17 put
 * it. The full chain (CLAUDE.md, "The i18n inject order") is fix_push, t6a,
 * t8, t3, t5, t2, t4, t7, t6bc, fixlist_final, copy_pass, t10_review,
 * last_lows, delete_hardening, android_install, pdf_windows, this script,
 * audit_answers, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check and deleted_records. None of the scripts after it
 * writes either key. Never re-run the T0a to T1b scripts. No earlier script
 * writes these two keys. The copy pass (scripts/copy-pass/<locale>.json) and
 * the T10 review (scripts/t10-review/<locale>.json) must not carry either,
 * which is checked below before anything is written.
 *
 * REWRITES (keys that were already there), all 9 locales:
 *   - `pdf.evidence.guidanceFree`: "You can park. Move by {{when}}."
 *   - `pdf.evidence.guidanceFreeNoExpiry`: "You can park. No expiry shown on
 *     the sign."
 * The line means parking is allowed. The script's name keeps the words it
 * replaced: English said "Free to park", which also reads as "parking costs
 * nothing", and since the Korean and Indonesian locales were added (53a7604,
 * 22 May 2026) ko said "주차 무료" and id said "Bebas parkir", which read only
 * that way: wrong on a paid spot, in documents meant for a dispute. PDFs made
 * before the fix keep the old words.
 * English (en) now says "You can park" (the owner's choice, 28 Dec 2026),
 * the answer screen's own words (result.canPark "You can park here"). On
 * screen Korean and Indonesian already said it right (ko result.canPark
 * "여기 주차 가능합니다", id "Kamu bisa parkir di sini"):
 * ko now says "주차 가능" (parking allowed, the screen's own words, short)
 * and id "Boleh parkir" (parking allowed). Italian (it) keeps
 * "Parcheggio consentito" and loses the "le" before {{when}}: {{when}} is
 * evidenceTime (src/lib/record-times.ts), a whole date and time in every language
 * ("Sun 25 Oct 2026, 1:55 pm AEDT"), and "entro le" fits only an hour
 * ("entro le 13:55"). whenProblems keeps the article out. The other five
 * (zh-CN, vi, el, hi, pa) keep their words, which already say parking is
 * allowed. No native speaker has read the ko, id or it lines yet.
 * PDF text is plain, with straight quotes. The PDF fonts (public/fonts) are
 * cut to the characters the locale files use: 가 and 능 are already in use in
 * ko, so the Korean font needs no new cut (pdf-font-coverage.test.ts checks).
 * The en and it lines are plain ASCII, which Helvetica draws.
 *
 * Writes nothing (exit 1) when:
 *   - a key has no text for one of the 9 locales, or isn't there to rewrite;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash, a curly quote or a symbol, or the en text
 *     says "session" or uses banned wording;
 *   - a line has a word that CHARGE_WORDS lists as "free of charge" for its
 *     language (chargeProblems), such as free, 무료, bebas or gratis;
 *   - the it line puts an article before {{when}} (whenProblems);
 *   - a copy-pass or T10 review file writes either key (running that pass
 *     again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_pdf_free_to_park.mjs
 * List:  node scripts/_i18n_inject_pdf_free_to_park.mjs --list
 *        prints every key this script rewrites and the locales it writes,
 *        for a translation review ('legal' would mark a statement a lawyer
 *        should read: none here). Writes nothing.
 * Other: node scripts/_i18n_inject_pdf_free_to_park.mjs --dir <locales dir>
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

const FREE = 'pdf.evidence.guidanceFree'
const FREE_NO_EXPIRY = 'pdf.evidence.guidanceFreeNoExpiry'

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// This script owns these keys, so a run rewrites each in place, and refuses
// to add one a locale doesn't have. en, ko and id changed both lines and it
// the first one. zh-CN, vi, el, hi and pa kept their words.
export const REWRITES = {
  [FREE]: {
    en: 'You can park. Move by {{when}}.',
    'zh-CN': '可停车。请在 {{when}} 前离开。',
    vi: 'Được phép đỗ. Di chuyển trước {{when}}.',
    id: 'Boleh parkir. Pindahkan sebelum {{when}}.',
    ko: '주차 가능. {{when}}까지 이동.',
    it: "Parcheggio consentito. Sposta l'auto entro {{when}}.",
    el: 'Επιτρέπεται η στάθμευση. Μετακίνηση έως τις {{when}}.',
    hi: 'पार्क करना ठीक है। {{when}} तक हटा लें।',
    pa: 'ਪਾਰਕ ਕਰਨਾ ਠੀਕ ਹੈ। {{when}} ਤੱਕ ਹਟਾ ਲਵੋ।',
  },
  [FREE_NO_EXPIRY]: {
    en: 'You can park. No expiry shown on the sign.',
    'zh-CN': '可停车。标志上未显示到期时间。',
    vi: 'Được phép đỗ. Biển báo không ghi giờ hết hạn.',
    id: 'Boleh parkir. Tidak ada waktu berakhir di rambu.',
    ko: '주차 가능. 표지판에 만료 시간 없음.',
    it: 'Parcheggio consentito. Nessuna scadenza indicata sul cartello.',
    el: 'Επιτρέπεται η στάθμευση. Η πινακίδα δεν αναφέρει χρόνο λήξης.',
    hi: 'पार्क करना ठीक है। साइन पर समाप्ति समय नहीं दिखाया गया।',
    pa: "ਪਾਰਕ ਕਰਨਾ ਠੀਕ ਹੈ। ਚਿੰਨ੍ਹ 'ਤੇ ਕੋਈ ਸਮਾਪਤੀ ਨਹੀਂ ਦਿਖਾਈ ਗਈ।",
  },
}

/**
 * The usual words for "free of charge" or "free parking" in each language,
 * the way "Free to park", "주차 무료" and "Bebas parkir" went wrong. The line
 * says parking is allowed, and says nothing about cost. A word list can't
 * catch every way of saying it: this one stops the old words and the common
 * ones coming back. English bars "free" itself, since "Free to park" was read
 * as "parking costs nothing" too. Italian bars "libero" and "libera" only
 * next to the parking or the space they describe: "parcheggio libero" and
 * "sosta libera" are free parking, while "libero" alone is also "vacant".
 */
export const CHARGE_WORDS = {
  en: /\bfree\b|no charge|no fee|without charge|at no cost|costs nothing|complimentary|gratis/i,
  'zh-CN': /免费|不收费|无需付费/,
  vi: /miễn phí|không (mất|thu|tính) phí/i,
  id: /\bbebas\b|\bgratis\b|cuma-cuma|tanpa biaya|dipungut biaya|\b(tidak|tak) berbayar\b/i,
  ko: /무료|공짜/,
  it: /gratis|gratuit|\b(?:sosta|parcheggio|posto)\s+(?:è\s+)?(?:libera|libero)\b|senza\s+(?:pagare|pagamento|costi|costo|spese)\b|nessun\s+costo|a\s+costo\s+zero|non\s+si\s+paga|non\s+(?:è\s+)?a\s+pagamento/i,
  el: /δωρεάν|ελεύθερη στάθμευση|ελεύθερης στάθμευσης/i,
  hi: /मुफ़्त|मुफ्त|निःशुल्क|निशुल्क|फ्री/,
  pa: /ਮੁਫ਼ਤ|ਮੁਫਤ|ਫ੍ਰੀ/,
}

/**
 * What is wrong with `text` as the `locale` line: a word CHARGE_WORDS lists.
 * Checked in NFC, the form the PDF draws (pdf-text.ts), so a word typed with
 * combining marks, or a precomposed Hindi or Punjabi nukta letter, still
 * counts.
 */
export function chargeProblems(locale, text) {
  const words = CHARGE_WORDS[locale]
  if (!words) return [`no charge words for ${locale}`]
  const nfc = text.normalize('NFC')
  return words.test(nfc) ? [`reads as "free of charge" (${nfc.match(words)[0]})`] : []
}

/**
 * Articles that can't stand before {{when}}, by language. {{when}} is
 * evidenceTime (src/lib/record-times.ts), a whole date and time in every
 * language ("Sun 25 Oct 2026, 1:55 pm AEDT"). Italian puts "le" or "alle"
 * before an hour ("entro le 13:55") and "il" before a date, and none of them
 * fits before a weekday, so the line takes no article: "entro {{when}}".
 * Greek's "έως τις {{when}}" stays: Greek puts τις before dates and hours
 * alike, as most Greek lines with a time here do. The other locales put no
 * article there.
 */
export const ARTICLE_BEFORE_WHEN = {
  it: /(?:^|\s)(?:le|alle|dalle|il|al|dal|la|alla|lo|allo|i|ai|gli|agli)\s+\{\{when\}\}|(?:^|\s)(?:l|all|dall)'\s*\{\{when\}\}/i,
}

/** What is wrong with where `text`, the `locale` line, puts {{when}}: an article ARTICLE_BEFORE_WHEN lists. */
export function whenProblems(locale, text) {
  const article = ARTICLE_BEFORE_WHEN[locale]
  if (!article) return []
  const match = text.normalize('NFC').match(article)
  return match ? [`puts an article before {{when}}, a whole date and time (${match[0].trim()})`] : []
}

// ── helpers ─────────────────────────────────────────────────────────────
function fail(msg) {
  console.error(`ABORT (nothing written): ${msg}`)
  process.exit(1)
}

/** Rewrite a key this script owns, in place. */
function rewrite(root, path, value, locale) {
  const parts = path.split('.')
  const leaf = parts.pop()
  let node = root
  for (const p of parts) node = node && typeof node === 'object' && Object.hasOwn(node, p) ? node[p] : undefined
  if (!node || typeof node !== 'object' || typeof node[leaf] !== 'string') fail(`${locale}: ${path} isn't there to rewrite`)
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
    for (const path of [FREE, FREE_NO_EXPIRY]) {
      const line = String(flat[path] ?? '')
      for (const p of [...chargeProblems(locale, line), ...whenProblems(locale, line)]) problems.push(`${locale}: ${path} ${p}`)
    }
  }
  for (const [path, byLocale] of Object.entries(REWRITES)) {
    for (const [locale, s] of Object.entries(byLocale)) {
      if (!LOCALES.includes(locale)) problems.push(`${path}: ${locale} is not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy. PDF text also keeps to straight quotes.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (/[✓⚠→≈≤±⋮\u2018\u2019\u201C\u201D\u{1F300}-\u{1FAFF}]/u.test(s)) problems.push(`${locale}: symbol or curly quote in new copy at ${path}`)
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
  }
  for (const path of LEGAL) if (!(path in REWRITES)) problems.push(`${path} is marked legal but this script doesn't write it`)
  return problems
}

/**
 * The copy pass and the T10 review run before this script and would win if
 * run again after it, so neither key may be in any of their files.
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
      for (const path of Object.keys(REWRITES)) {
        if (path in data) problems.push(`${label}/${locale}.json writes ${path}, which this script owns`)
      }
    }
  }
  return problems
}

function main() {
  if (process.argv.includes('--list')) {
    for (const [path, byLocale] of Object.entries(REWRITES)) {
      const tags = [`rewritten: ${Object.keys(byLocale).join(' ')}`, LEGAL.has(path) ? 'legal' : null].filter(Boolean)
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
    for (const [path, byLocale] of Object.entries(REWRITES)) {
      if (typeof byLocale[locale] !== 'string') fail(`no ${locale} text for ${path}`)
      rewrite(data[locale], path, byLocale[locale], locale)
    }
  }

  const problems = validate(data)
  if (problems.length) fail(`\n  ${problems.join('\n  ')}`)

  for (const locale of LOCALES) {
    // Keep the file's own line endings (a Windows checkout has CRLF), so a
    // locale whose text didn't change stays byte-identical.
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
