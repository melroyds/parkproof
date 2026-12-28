/**
 * Design audit Tier 2 words (t2/words, December 2026): the screens' words
 * the audit found wrong or English-only. Idempotent: running it twice
 * leaves the files byte-identical after the first run.
 *
 * Run order: after scripts/_i18n_inject_perf_language.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park,
 * audit_answers, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check, deleted_records. It writes no key another script
 * writes. Never re-run the T0a to T1b scripts. No other inject script or
 * data file writes the keys this script owns: the copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry any of them, which is
 * checked below before anything is written, so running either of them again
 * after this script changes nothing.
 *
 * Delete forever (audit F42, AuthSettings.tsx). It asked every language to
 * type the English word DELETE, in capitals, and its warning named S3.
 *   ADDITIONS:
 *   - `settings.deleteConfirmWord`: the word to type, in the app's language:
 *     the language's own word for delete, in capitals where the script has
 *     them (en DELETE, vi XOÁ, id HAPUS, it ELIMINA, el ΔΙΑΓΡΑΦΗ), and the
 *     verb of each locale's settings.deleteForever where it has none (zh-CN
 *     删除, ko 삭제, hi हटाएँ, pa ਮਿਟਾਓ). Any case is accepted, accents and
 *     width aside, and DELETE always works (src/lib/delete-confirm.ts).
 *   REWRITES (existing keys this script now owns, rewritten in place; no
 *   earlier script writes them, they came with the original locale files):
 *   - `settings.deleteConfirmLabel`: "Type {{word}} to confirm", the word
 *     from settings.deleteConfirmWord. English reads as before. A word in a
 *     script without capitals is in the locale's own quotation marks, so it
 *     reads as the word to type.
 *   - `settings.deleteTypoError`: no longer "in capitals".
 *   - `settings.deleteCopy` (legal): says "every cloud-stored record and
 *     photo" where it said "every photo from S3". The same claim: the
 *     account's photos are the ones it stored online (privacy.rightsDelete
 *     says the same). Each locale keeps its own words for cloud, record and
 *     photo, from its privacy.rightsDelete.
 *
 * The backup prompt (audit F37, BackupPrompt.tsx). Its one body warned that
 * Safari clears a site's data after 7 days, on Android and computers too,
 * under a warning sign. backupPrompt.body can't be rewritten here (the T10
 * review's el.json carries it) or removed, so it stays in the files, unused.
 *   ADDITIONS:
 *   - `backupPrompt.bodySafari` (legal): Safari on an iPhone or iPad tab.
 *     Safari can clear the records if ParkProof isn't opened for a while,
 *     with no number of days: WebKit counts 7 days of Safari use, not of the
 *     calendar, so "after 7 days" could be wrong either way.
 *   - `backupPrompt.bodyOther` (legal): every other browser. No Safari: the
 *     records are in this browser on this device only, and clearing the
 *     browser's data deletes them.
 *   - `backupPrompt.addToHomeScreen`: the button that opens the browser's
 *     own install dialog, where the browser has offered it (Chrome on
 *     Android), in place of the menu instruction. The words of each locale's
 *     own Home Screen line (backupPrompt.homeScreenOther and homeScreenIos).
 *   Each keeps the words of the locale's backup prompt for records, signed
 *   photos and browser, and zh-CN its full-width punctuation.
 *
 * A sign reading the server failed (audit F13, src/lib/api.ts and the error
 * screen in App.tsx). Any 500, 502, 503, 504 or 529 that survived its one
 * retry read "This sign took too long ... Try a clearer photo", blaming the
 * driver's photo for an outage, and Try again threw the photo away. A
 * second 504 now reads as a timeout (errors.heavyLoad, as a job past its
 * deadline already did), any other as an outage, and Try again sends the
 * same photo. errors.complexSignTimeout stays in the files, unused: the
 * copy pass writes it.
 *   ADDITIONS:
 *   - `errors.signOutage`: ParkProof can't read signs right now, it isn't
 *     the photo, try again in a few minutes. Each locale's words for sign
 *     and reading from its errors.offlineBody and errors.signUnreadable.
 *   - `errors.tryAgainSamePhoto`: the error screen's Try again when it sends
 *     the same photo, so the driver knows no new photo is needed.
 *
 * Registers as the i18n rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你,
 * gender-neutral hi and pa. Terms from docs/legal-pdf-review-worksheet.md.
 * None of these keys is printed in a PDF, so the PDF fonts need no new
 * glyphs.
 *
 * Writes nothing (exit 1) when:
 *   - an addition or rewrite has no text for one of the 9 locales, or a
 *     rewrite's key isn't in a locale already;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - the delete word isn't one word, the English one isn't DELETE, the
 *     label or the typo line leaves out {{word}}, or the warning names S3;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_audit_words.mjs
 * List:  node scripts/_i18n_inject_audit_words.mjs --list
 *        prints every key this script adds or rewrites and the locales it
 *        writes, for a translation review ('legal' marks the statements a
 *        lawyer should read, for docs/legal-review-queue.md). Writes nothing.
 * Other: node scripts/_i18n_inject_audit_words.mjs --dir <locales dir>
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
export const LEGAL = new Set(['settings.deleteCopy', 'backupPrompt.bodySafari', 'backupPrompt.bodyOther'])

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  'settings.deleteConfirmWord': {
    en: 'DELETE',
    'zh-CN': '删除',
    vi: 'XOÁ',
    id: 'HAPUS',
    ko: '삭제',
    it: 'ELIMINA',
    el: 'ΔΙΑΓΡΑΦΗ',
    hi: 'हटाएँ',
    pa: 'ਮਿਟਾਓ',
  },
  'backupPrompt.bodySafari': {
    en: "Your records and their signed photos are kept only in this browser. Safari can clear them if you don't open ParkProof for a while.",
    'zh-CN': '你的记录和已签名的照片只保存在这个浏览器里。如果你一段时间没有打开 ParkProof，Safari 可能会清除它们。',
    vi: 'Các bản ghi và ảnh đã ký của bạn chỉ được lưu trong trình duyệt này. Safari có thể xóa chúng nếu bạn không mở ParkProof trong một thời gian.',
    id: 'Catatan dan foto bertanda tanganmu hanya disimpan di browser ini. Safari bisa menghapusnya kalau kamu tidak membuka ParkProof selama beberapa waktu.',
    ko: '기록과 서명된 사진은 이 브라우저에만 저장됩니다. 한동안 ParkProof를 열지 않으면 Safari가 이를 지울 수 있습니다.',
    it: "I tuoi record e le relative foto firmate sono salvati solo in questo browser. Safari può cancellarli se non apri ParkProof per un po' di tempo.",
    el: 'Οι εγγραφές σου και οι υπογεγραμμένες φωτογραφίες τους φυλάσσονται μόνο σε αυτόν τον browser. Το Safari μπορεί να τις διαγράψει αν δεν ανοίξεις το ParkProof για κάποιο διάστημα.',
    hi: 'आपके रिकॉर्ड और उनकी हस्ताक्षरित फोटो सिर्फ़ इसी ब्राउज़र में रखी हैं। अगर आप कुछ समय तक ParkProof नहीं खोलते, तो Safari उन्हें मिटा सकता है।',
    pa: 'ਤੁਹਾਡੇ ਰਿਕਾਰਡ ਅਤੇ ਉਨ੍ਹਾਂ ਦੀਆਂ ਹਸਤਾਖਰਿਤ ਫੋਟੋਆਂ ਸਿਰਫ਼ ਇਸੇ ਬ੍ਰਾਊਜ਼ਰ ਵਿੱਚ ਰੱਖੀਆਂ ਹਨ। ਜੇ ਤੁਸੀਂ ਕੁਝ ਸਮੇਂ ਲਈ ParkProof ਨਹੀਂ ਖੋਲ੍ਹਦੇ, ਤਾਂ Safari ਉਨ੍ਹਾਂ ਨੂੰ ਮਿਟਾ ਸਕਦਾ ਹੈ।',
  },
  'backupPrompt.bodyOther': {
    en: "Your records and their signed photos are kept only in this browser, on this device. Clearing the browser's data deletes them.",
    'zh-CN': '你的记录和已签名的照片只保存在这台设备的这个浏览器里。清除浏览器数据会删除它们。',
    vi: 'Các bản ghi và ảnh đã ký của bạn chỉ được lưu trong trình duyệt này, trên thiết bị này. Xóa dữ liệu của trình duyệt sẽ xóa cả chúng.',
    id: 'Catatan dan foto bertanda tanganmu hanya disimpan di browser ini, di perangkat ini. Menghapus data browser juga akan menghapusnya.',
    ko: '기록과 서명된 사진은 이 기기의 이 브라우저에만 저장됩니다. 브라우저 데이터를 지우면 함께 삭제됩니다.',
    it: 'I tuoi record e le relative foto firmate sono salvati solo in questo browser, su questo dispositivo. Cancellare i dati del browser li elimina.',
    el: 'Οι εγγραφές σου και οι υπογεγραμμένες φωτογραφίες τους φυλάσσονται μόνο σε αυτόν τον browser, σε αυτή τη συσκευή. Αν διαγράψεις τα δεδομένα του browser, διαγράφονται κι αυτές.',
    hi: 'आपके रिकॉर्ड और उनकी हस्ताक्षरित फोटो सिर्फ़ इस डिवाइस के इसी ब्राउज़र में रखी हैं। ब्राउज़र का डेटा मिटाने पर वे भी मिट जाती हैं।',
    pa: 'ਤੁਹਾਡੇ ਰਿਕਾਰਡ ਅਤੇ ਉਨ੍ਹਾਂ ਦੀਆਂ ਹਸਤਾਖਰਿਤ ਫੋਟੋਆਂ ਸਿਰਫ਼ ਇਸ ਡਿਵਾਈਸ ਦੇ ਇਸੇ ਬ੍ਰਾਊਜ਼ਰ ਵਿੱਚ ਰੱਖੀਆਂ ਹਨ। ਬ੍ਰਾਊਜ਼ਰ ਦਾ ਡੇਟਾ ਮਿਟਾਉਣ ਨਾਲ ਉਹ ਵੀ ਮਿਟ ਜਾਂਦੀਆਂ ਹਨ।',
  },
  'errors.signOutage': {
    en: "ParkProof can't read signs right now. It isn't your photo. Try again in a few minutes.",
    'zh-CN': 'ParkProof 现在无法读取标志。这不是你照片的问题。请过几分钟再试。',
    vi: 'ParkProof hiện không đọc được biển báo. Không phải do ảnh của bạn. Hãy thử lại sau vài phút.',
    id: 'ParkProof sedang tidak bisa membaca rambu. Ini bukan karena fotomu. Coba lagi beberapa menit lagi.',
    ko: '지금은 ParkProof가 표지판을 읽을 수 없습니다. 사진 문제가 아닙니다. 몇 분 후 다시 시도해 주세요.',
    it: 'ParkProof non riesce a leggere i cartelli in questo momento. Non dipende dalla tua foto. Riprova tra qualche minuto.',
    el: 'Το ParkProof δεν μπορεί να διαβάσει πινακίδες αυτή τη στιγμή. Δεν φταίει η φωτογραφία σου. Δοκίμασε ξανά σε λίγα λεπτά.',
    hi: 'ParkProof अभी साइन नहीं पढ़ पा रहा है। यह आपकी फोटो की वजह से नहीं है। कुछ मिनट बाद फिर कोशिश करें।',
    pa: 'ParkProof ਇਸ ਵੇਲੇ ਚਿੰਨ੍ਹ ਨਹੀਂ ਪੜ੍ਹ ਪਾ ਰਿਹਾ। ਇਹ ਤੁਹਾਡੀ ਫੋਟੋ ਕਰਕੇ ਨਹੀਂ ਹੈ। ਕੁਝ ਮਿੰਟਾਂ ਬਾਅਦ ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ।',
  },
  'errors.tryAgainSamePhoto': {
    en: 'Try again with the same photo',
    'zh-CN': '用同一张照片重试',
    vi: 'Thử lại với cùng ảnh đó',
    id: 'Coba lagi dengan foto yang sama',
    ko: '같은 사진으로 다시 시도',
    it: 'Riprova con la stessa foto',
    el: 'Δοκίμασε ξανά με την ίδια φωτογραφία',
    hi: 'उसी फोटो से फिर कोशिश करें',
    pa: 'ਉਸੇ ਫੋਟੋ ਨਾਲ ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ',
  },
  'backupPrompt.addToHomeScreen': {
    en: 'Add to Home Screen',
    'zh-CN': '添加到主屏幕',
    vi: 'Thêm vào Màn hình chính',
    id: 'Tambahkan ke Layar Utama',
    ko: '홈 화면에 추가',
    it: 'Aggiungi alla schermata Home',
    el: 'Προσθήκη στην αρχική οθόνη',
    hi: 'होम स्क्रीन पर जोड़ें',
    pa: "ਹੋਮ ਸਕਰੀਨ 'ਤੇ ਜੋੜੋ",
  },
}

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// Keys that were already there, which this script now owns: a run
// rewrites each in place, and refuses to add one a locale doesn't have.
export const REWRITES = {
  'settings.deleteConfirmLabel': {
    en: 'Type {{word}} to confirm',
    'zh-CN': '输入"{{word}}"以确认',
    vi: 'Nhập {{word}} để xác nhận',
    id: 'Ketik {{word}} untuk konfirmasi',
    ko: '확인하려면 "{{word}}"를 입력',
    it: 'Digita {{word}} per confermare',
    el: 'Πληκτρολόγησε {{word}} για επιβεβαίωση',
    hi: 'पुष्टि के लिए "{{word}}" टाइप करें',
    pa: 'ਪੁਸ਼ਟੀ ਲਈ "{{word}}" ਟਾਈਪ ਕਰੋ',
  },
  'settings.deleteTypoError': {
    en: 'Please type {{word}} to confirm.',
    'zh-CN': '请输入"{{word}}"以确认。',
    vi: 'Vui lòng nhập {{word}} để xác nhận.',
    id: 'Ketik {{word}} untuk konfirmasi.',
    ko: '확인하려면 "{{word}}"를 입력하세요.',
    it: 'Digita {{word}} per confermare.',
    el: 'Πληκτρολόγησε {{word}} για επιβεβαίωση.',
    hi: 'कृपया पुष्टि के लिए "{{word}}" टाइप करें।',
    pa: 'ਕਿਰਪਾ ਕਰਕੇ ਪੁਸ਼ਟੀ ਲਈ "{{word}}" ਟਾਈਪ ਕਰੋ।',
  },
  'settings.deleteCopy': {
    en: 'Removes your account, and every cloud-stored record and photo. Irreversible. Local records on this device are also cleared as part of the sign-out that follows.',
    'zh-CN': '删除你的账户,以及云端存储的每一条记录和每一张照片。无法撤销。随后退出登录时,这台设备上的本地记录也会一并清除。',
    vi: 'Xoá tài khoản, cùng mọi bản ghi và mọi ảnh lưu trên đám mây. Không thể hoàn tác. Các bản ghi cục bộ trên thiết bị này cũng bị xoá trong lần đăng xuất ngay sau đó.',
    id: 'Menghapus akunmu, serta setiap catatan dan foto yang tersimpan di cloud. Tidak bisa dibatalkan. Catatan lokal di perangkat ini ikut terhapus sebagai bagian dari proses keluar setelahnya.',
    ko: '계정, 그리고 클라우드에 저장된 모든 기록과 사진을 삭제합니다. 되돌릴 수 없습니다. 이어지는 로그아웃의 일부로 이 기기의 로컬 기록도 함께 지워집니다.',
    it: "Rimuove la tua registrazione d'accesso e ogni record e foto salvati nel cloud. Irreversibile. Anche i record locali su questo dispositivo vengono cancellati con l'uscita che segue.",
    el: 'Αφαιρεί τον λογαριασμό σου και κάθε αρχείο και φωτογραφία αποθηκευμένα στο cloud. Μη αναστρέψιμο. Τα τοπικά αρχεία σε αυτή τη συσκευή σβήνονται επίσης κατά την αποσύνδεση που ακολουθεί.',
    hi: 'आपका खाता, और क्लाउड पर सहेजा हर रिकॉर्ड और हर फोटो हटा देता है। इसे वापस नहीं लाया जा सकता। उसके बाद होने वाले साइन-आउट के साथ इस डिवाइस के स्थानीय रिकॉर्ड भी साफ़ हो जाते हैं।',
    pa: "ਤੁਹਾਡਾ ਖਾਤਾ, ਅਤੇ ਕਲਾਊਡ 'ਤੇ ਸੰਭਾਲਿਆ ਹਰ ਰਿਕਾਰਡ ਅਤੇ ਹਰ ਫੋਟੋ ਹਟਾ ਦਿੰਦਾ ਹੈ। ਨਾ-ਮੁੜਨਯੋਗ। ਇਸ ਡਿਵਾਈਸ 'ਤੇ ਸਥਾਨਕ ਰਿਕਾਰਡ ਵੀ ਅੱਗੇ ਆਉਣ ਵਾਲੇ ਸਾਈਨ-ਆਊਟ ਦੇ ਹਿੱਸੇ ਵਜੋਂ ਮਿਟਾ ਦਿੱਤੇ ਜਾਂਦੇ ਹਨ।",
  },
}

// ── Removed keys (all 9 locales) ────────────────────────────────────────
// Keys this script deletes from every locale that still has one. None.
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

/** Checks that only make sense for one key: the key, and what each locale's text must hold. */
const KEY_RULES = {
  'settings.deleteConfirmWord': (s, locale) => [
    /\s/.test(s) || s.length === 0 ? `${locale}: the delete word must be one word` : null,
    /[{}"]/.test(s) ? `${locale}: the delete word must be the word alone` : null,
    locale === 'en' && s !== 'DELETE' ? 'en: the delete word must stay DELETE' : null,
  ],
  'settings.deleteConfirmLabel': (s, locale) => [s.includes('{{word}}') ? null : `${locale}: the label leaves out {{word}}`],
  'settings.deleteTypoError': (s, locale) => [s.includes('{{word}}') ? null : `${locale}: the typo line leaves out {{word}}`],
  'settings.deleteCopy': (s, locale) => [/S3/.test(s) ? `${locale}: the delete warning names S3` : null],
  // Safari's line names Safari and no number of days; the other names neither.
  'backupPrompt.bodySafari': (s, locale) => [
    s.includes('Safari') ? null : `${locale}: Safari's line must name Safari`,
    /\d/.test(s) ? `${locale}: Safari's line gives no number of days` : null,
  ],
  'backupPrompt.bodyOther': (s, locale) => [
    /Safari|\d/.test(s) ? `${locale}: the line for other browsers names no Safari and no days` : null,
  ],
}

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
      if (!LOCALES.includes(locale)) problems.push(`${locale}: ${path}: not a ParkProof locale`)
      // Copy rules: no em-dashes, and no symbols or emoji in new copy.
      if (s.includes(EM_DASH)) problems.push(`${locale}: em-dash in new copy at ${path}`)
      if (/[✓⚠→≈≤±⋮\u{1F300}-\u{1FAFF}]/u.test(s)) problems.push(`${locale}: symbol in new copy at ${path}`)
      for (const problem of KEY_RULES[path]?.(s, locale) ?? []) if (problem) problems.push(problem)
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
    // The locale files are CRLF in a Windows working tree (core.autocrlf):
    // compare and write in the file's own line endings, so an unchanged
    // file stays byte for byte, and git sees no change either way.
    const crlf = original[locale].includes('\r\n')
    const out = crlf ? next.replace(/\n/g, '\r\n') : next
    if (out === original[locale]) {
      console.log(`unchanged ${locale}.json`)
      continue
    }
    writeFileSync(join(LOC, `${locale}.json`), out, 'utf8')
    console.log(`updated   ${locale}.json`)
  }
}

// Run only when called as a script, so a test or a one-off can import the data.
const self = fileURLToPath(import.meta.url)
const invoked = process.argv[1] ? resolve(process.argv[1]) : ''
if (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self) main()
