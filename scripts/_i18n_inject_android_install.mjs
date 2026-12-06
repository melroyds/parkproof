/**
 * Android install hint i18n (fix/android-back-install): the strings for the
 * hint Home shows on Android when the browser gives no install offer.
 * Idempotent: running it twice leaves the files byte-identical after the
 * first run.
 *
 * Run order: LAST, after scripts/_i18n_inject_delete_hardening.mjs. The full
 * chain is fix_push, t6a, t8, t3, t5, t2, t4, t7, t6bc, fixlist_final,
 * copy_pass, t10_review, last_lows, delete_hardening, then this script.
 * Never re-run the T0a to T1b scripts. No other inject script or data file
 * writes the keys this script owns: the copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry any of them, which is
 * checked below before anything is written, so running either of them again
 * after this script changes nothing.
 *
 * ADDITIONS (new keys):
 *   - `installPrompt.androidTitle`, `installPrompt.androidBody` and
 *     `installPrompt.androidDismiss`: the hint on Home
 *     (InstallPromptBanner.tsx, AndroidInstallHint) for an Android browser
 *     tab that got no `beforeinstallprompt` within a few seconds of
 *     startup (src/lib/install-offer.ts, androidInstallHintAvailable).
 *     Chrome holds that event back until it judges the site used enough,
 *     so a first visit usually gets none, and Firefox never fires it, but
 *     the browser's menu installs ParkProof all the same. Got it closes the
 *     hint for good on this browser. It looks like the iPhone hint
 *     (installPrompt.iosTitle, iosBody, iosDismiss), and its title says
 *     what installPrompt.available says in each locale (el takes the
 *     iPhone title's imperative, as the hint's heading).
 * The body names the browser's two menu items exactly as
 * `backupPrompt.homeScreenOther` already does in each locale (MENU_ITEMS
 * below, checked against both), so the two never disagree. The terms follow
 * each locale's existing install, menu and Home screen strings
 * (installPrompt.*, backupPrompt.homeScreenOther), in the register the i18n
 * rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你, gender-neutral hi and pa.
 * The hi and pa Got it is "OK" (ठीक है, ਠੀਕ ਹੈ): the iPhone hint's समझ गया
 * and ਸਮਝ ਗਿਆ are masculine.
 *
 * Writes nothing (exit 1) when:
 *   - an addition has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - a title doesn't say ParkProof, or a locale's body or its
 *     `backupPrompt.homeScreenOther` doesn't name both of that locale's
 *     MENU_ITEMS;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_android_install.mjs
 * List:  node scripts/_i18n_inject_android_install.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review ('legal' would mark a statement a lawyer should
 *        read: none here). Writes nothing.
 * Other: node scripts/_i18n_inject_android_install.mjs --dir <locales dir>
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
  'installPrompt.androidTitle': {
    en: 'Install ParkProof',
    'zh-CN': '安装 ParkProof',
    vi: 'Cài đặt ParkProof',
    id: 'Pasang ParkProof',
    ko: 'ParkProof 설치',
    it: 'Installa ParkProof',
    el: 'Εγκατάστησε το ParkProof',
    hi: 'ParkProof इंस्टॉल करें',
    pa: 'ParkProof ਇੰਸਟਾਲ ਕਰੋ',
  },
  'installPrompt.androidBody': {
    en: "Open your browser's menu (the three dots), then tap Install app or Add to Home screen.",
    'zh-CN': '打开浏览器菜单（三个点），然后点击“安装应用”或“添加到主屏幕”。',
    vi: "Mở menu của trình duyệt (biểu tượng ba chấm), rồi nhấn 'Cài đặt ứng dụng' hoặc 'Thêm vào Màn hình chính'.",
    id: "Buka menu browsermu (ikon titik tiga), lalu ketuk 'Instal aplikasi' atau 'Tambahkan ke Layar utama'.",
    ko: "브라우저 메뉴(점 세 개 아이콘)를 연 다음 '앱 설치' 또는 '홈 화면에 추가'를 누르세요.",
    it: 'Apri il menu del browser (i tre puntini), poi tocca "Installa app" o "Aggiungi a schermata Home".',
    el: 'Άνοιξε το μενού του browser σου (το εικονίδιο με τις τρεις τελείες) και μετά πάτα «Εγκατάσταση εφαρμογής» ή «Προσθήκη στην αρχική οθόνη».',
    hi: "अपने ब्राउज़र का मेन्यू खोलें (तीन बिंदुओं वाला आइकॉन), फिर 'Install app' या 'Add to Home screen' पर टैप करें।",
    pa: "ਆਪਣੇ ਬ੍ਰਾਊਜ਼ਰ ਦਾ ਮੀਨੂ ਖੋਲ੍ਹੋ (ਤਿੰਨ ਬਿੰਦੀਆਂ ਵਾਲਾ ਆਈਕਨ), ਫਿਰ 'Install app' ਜਾਂ 'Add to Home screen' 'ਤੇ ਟੈਪ ਕਰੋ।",
  },
  'installPrompt.androidDismiss': {
    en: 'Got it',
    'zh-CN': '知道了',
    vi: 'Đã hiểu',
    id: 'Mengerti',
    ko: '알겠습니다',
    it: 'Ho capito',
    el: 'Το κατάλαβα',
    hi: 'ठीक है',
    pa: 'ਠੀਕ ਹੈ',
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

/**
 * The browser's two menu items in each locale (Chrome's Install app and Add
 * to Home screen), as `backupPrompt.homeScreenOther` names them. The body
 * must name both, and so must that key, so a later change to one shows up
 * here before the two disagree.
 */
export const MENU_ITEMS = {
  en: ['Install app', 'Add to Home screen'],
  'zh-CN': ['安装应用', '添加到主屏幕'],
  vi: ['Cài đặt ứng dụng', 'Thêm vào Màn hình chính'],
  id: ['Instal aplikasi', 'Tambahkan ke Layar utama'],
  ko: ['앱 설치', '홈 화면에 추가'],
  it: ['Installa app', 'Aggiungi a schermata Home'],
  el: ['Εγκατάσταση εφαρμογής', 'Προσθήκη στην αρχική οθόνη'],
  hi: ['Install app', 'Add to Home screen'],
  pa: ['Install app', 'Add to Home screen'],
}
const BODY = 'installPrompt.androidBody'
const TITLE = 'installPrompt.androidTitle'
const MENU_KEY = 'backupPrompt.homeScreenOther'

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
    // The hint and the backup prompt name the browser's menu items alike.
    const items = MENU_ITEMS[locale]
    if (!Array.isArray(items) || items.length !== 2) {
      problems.push(`${locale}: no MENU_ITEMS`)
    } else {
      for (const item of items) {
        if (!String(flat[BODY] ?? '').includes(item)) problems.push(`${locale}: ${BODY} doesn't name "${item}"`)
        if (!String(flat[MENU_KEY] ?? '').includes(item)) {
          problems.push(`${locale}: ${MENU_KEY} doesn't name "${item}" any more: change MENU_ITEMS and ${BODY} with it`)
        }
      }
    }
    if (!String(flat[TITLE] ?? '').includes('ParkProof')) problems.push(`${locale}: ${TITLE} doesn't say ParkProof`)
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
    const next = JSON.stringify(data[locale], null, 2) + '\n'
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
