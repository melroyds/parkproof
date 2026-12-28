/**
 * PDF Windows steps i18n (fix/verify-page-powershell): the words around the
 * Windows commands in the PDF's signature appendix (drawSignatureAppendix in
 * src/lib/pdf.ts). Idempotent: running it twice leaves the files
 * byte-identical after the first run.
 *
 * Run order: after scripts/_i18n_inject_android_install.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, this script, pdf_free_to_park,
 * audit_answers, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check and deleted_records. Never re-run the T0a to T1b
 * scripts. The T2 script still carries the old verifyWindows, so running T2
 * again brings it back until this script runs too. The copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry either key, which is
 * checked below before anything is written.
 *
 * REWRITES (keys that were already there):
 *   - `pdf.signature.verifyWindows`: the paragraph above the commands. The
 *     old one said openssl comes with Git for Windows but not how to reach
 *     it (Git's installer normally leaves it off the PATH), and that Git
 *     Bash runs the other commands as written. It doesn't: its base64
 *     rejects the line endings Notepad saves, and the check then fails on a
 *     record nobody touched. The commands are the /verify/ page's own, in
 *     the order of the PDF's steps, and scripts/_build_verify_pages.py says
 *     why each is the way it is. The PDF has to work without the page, so
 *     the paragraph also says how to save the files and how to open
 *     PowerShell in their folder. A PDF can't be corrected once someone has
 *     it and the page can, so the last sentence gives the page's address.
 *   - `pdf.signature.verifyHeader`: the heading above step 1. It said "any
 *     platform", but the commands under it are for macOS and Linux.
 * The words follow the /verify/ page's "On Windows" section in each locale
 * (p_windows_files and p_windows in scripts/_build_verify_pages.py), in the
 * register the i18n rules set (CLAUDE.md): el εσύ, id kamu, zh-CN 你,
 * gender-neutral hi and pa. PDF text is plain, with straight quotes. zh-CN
 * and ko differ from the page in a few words, because the PDF fonts
 * (public/fonts) are cut to the characters in use: both say "close
 * PowerShell", not "close the window", and zh-CN says "where the path is
 * shown", not "address bar". Neither can name File Explorer, so both say the
 * bar is at the top of the folder: a browser showing the PDF has one too.
 *
 * Writes nothing (exit 1) when:
 *   - a key has no text for one of the 9 locales, or isn't there to rewrite;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash, a curly quote or a symbol, or the en text
 *     says "session" or uses banned wording;
 *   - a paragraph leaves out something the reader has to type or find (see
 *     windowsTextProblems), or sends them to Git Bash or cmd;
 *   - a copy-pass or T10 review file writes either key (running that pass
 *     again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_pdf_windows.mjs
 * List:  node scripts/_i18n_inject_pdf_windows.mjs --list
 *        prints every key this script rewrites and the locales it writes,
 *        for a translation review ('legal' would mark a statement a lawyer
 *        should read: none here). Writes nothing.
 * Other: node scripts/_i18n_inject_pdf_windows.mjs --dir <locales dir>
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

const HEADER = 'pdf.signature.verifyHeader'
const WINDOWS = 'pdf.signature.verifyWindows'

// ── Rewritten keys (all 9 locales) ──────────────────────────────────────
// This script owns these keys, so a run rewrites each in place, and refuses
// to add one a locale doesn't have.
export const REWRITES = {
  [HEADER]: {
    en: 'To verify with openssl (the Windows commands are at the end):',
    'zh-CN': '使用 openssl 验证(Windows 命令在最后):',
    vi: 'Xác minh bằng openssl (các lệnh cho Windows ở cuối):',
    id: 'Untuk memverifikasi dengan openssl (perintah untuk Windows ada di bagian akhir):',
    ko: 'openssl로 검증 (Windows 명령은 맨 끝에 있음):',
    it: 'Per verificare con openssl (i comandi per Windows sono alla fine):',
    el: 'Επαλήθευση με openssl (οι εντολές για Windows είναι στο τέλος):',
    hi: 'openssl से सत्यापित करें (Windows के कमांड अंत में दिए हैं):',
    pa: 'openssl ਨਾਲ ਤਸਦੀਕ ਕਰੋ (Windows ਦੀਆਂ ਕਮਾਂਡਾਂ ਅੰਤ ਵਿੱਚ ਹਨ):',
  },
  [WINDOWS]: {
    en: 'On Windows, run the commands below in PowerShell, in place of the ones in steps 1, 3, 4, 5 and 7. If you save the blocks with Notepad, choose "All files" as the file type, or it adds .txt to their names. Then open their folder in File Explorer, type powershell.exe in the address bar and press Enter. That opens PowerShell in the same folder. PowerShell has no base64 -d, so these commands decode with certutil, which comes with Windows. openssl comes with Git for Windows, but PowerShell usually can\'t find it, so the three lines before the openssl command tell it where to look. That lasts until you close the window: in a new one, run those three lines again before any openssl command. www.parkproof.com.au/verify/ explains the same check in more detail.',
    'zh-CN': '在 Windows 上，请在 PowerShell 中运行下面的命令，代替第 1、3、4、5、7 步中的命令。如果用记事本保存这些 base64 块，请把文件类型选为"所有文件"（All files），否则记事本会在文件名后面加上 .txt。然后打开这些文件所在的文件夹，在文件夹上方显示路径的地方输入 powershell.exe 并按 Enter 键，PowerShell 就会在这个文件夹中打开。PowerShell 没有 base64 -d，所以这些命令用 Windows 自带的 certutil 解码。openssl 包含在 Git for Windows 中，但 PowerShell 通常找不到它，所以 openssl 命令前面的三行会告诉 PowerShell 到哪里找它。关闭 PowerShell 后，这个设置就会失效：重新打开 PowerShell 时，请先重新运行这三行，再运行 openssl 命令。www.parkproof.com.au/verify/ 更详细地说明了同样的核对方法。',
    vi: 'Trên Windows, hãy chạy các lệnh bên dưới trong PowerShell, thay cho các lệnh ở bước 1, 3, 4, 5 và 7. Nếu lưu các khối bằng Notepad, hãy chọn loại tệp "Tất cả tệp" (All files), nếu không Notepad sẽ thêm .txt vào tên tệp. Sau đó mở thư mục chứa các tệp này trong File Explorer, gõ powershell.exe vào thanh địa chỉ rồi nhấn Enter. PowerShell sẽ mở ngay trong thư mục đó. PowerShell không có base64 -d, nên các lệnh này giải mã bằng certutil, có sẵn trong Windows. openssl có trong Git for Windows, nhưng PowerShell thường không tìm thấy nó, nên ba dòng trước lệnh openssl sẽ cho PowerShell biết openssl nằm ở đâu. Thiết lập này chỉ có tác dụng cho đến khi bạn đóng cửa sổ: trong cửa sổ mới, hãy chạy lại ba dòng đó trước khi chạy bất kỳ lệnh openssl nào. www.parkproof.com.au/verify/ giải thích cách kiểm tra này chi tiết hơn.',
    id: 'Di Windows, jalankan perintah di bawah ini di PowerShell, sebagai ganti perintah pada langkah 1, 3, 4, 5, dan 7. Jika kamu menyimpan blok-blok itu dengan Notepad, pilih jenis berkas "Semua file" (All files). Kalau tidak, Notepad menambahkan .txt ke nama berkasnya. Lalu buka folder tempat berkas itu disimpan di File Explorer, ketik powershell.exe di bilah alamat, dan tekan Enter. PowerShell akan terbuka di folder itu. PowerShell tidak punya base64 -d, jadi perintah di bawah mendekode dengan certutil, yang sudah ada di Windows. openssl tersedia di Git for Windows, tetapi PowerShell biasanya tidak bisa menemukannya, jadi tiga baris sebelum perintah openssl memberi tahu PowerShell di mana letaknya. Ini berlaku sampai kamu menutup jendelanya: di jendela baru, jalankan lagi tiga baris itu sebelum perintah openssl apa pun. www.parkproof.com.au/verify/ menjelaskan pengecekan yang sama dengan lebih rinci.',
    ko: 'Windows에서는 1, 3, 4, 5, 7단계의 명령 대신 아래 명령을 PowerShell에서 실행하세요. 블록을 메모장으로 저장할 때는 파일 형식으로 "모든 파일"(All files)을 선택하세요. 그러지 않으면 메모장이 파일 이름 뒤에 .txt를 붙입니다. 그런 다음 파일이 있는 폴더를 열고, 폴더 위쪽의 주소 표시줄에 powershell.exe를 입력한 뒤 Enter 키를 누르세요. 그러면 PowerShell이 그 폴더에서 열립니다. PowerShell에는 base64 -d가 없으므로 이 명령들은 Windows에 들어 있는 certutil로 디코딩합니다. openssl은 Git for Windows에 들어 있지만 PowerShell은 보통 이를 찾지 못하므로, openssl 명령 앞의 세 줄이 PowerShell에 그 위치를 알려 줍니다. 이 설정은 PowerShell을 닫으면 사라집니다. PowerShell을 새로 열면 openssl 명령을 실행하기 전에 그 세 줄을 다시 실행하세요. www.parkproof.com.au/verify/ 페이지에서 같은 확인 방법을 더 자세히 설명합니다.',
    it: 'Su Windows, esegui in PowerShell i comandi qui sotto, al posto di quelli dei passaggi 1, 3, 4, 5 e 7. Se salvi i blocchi con Blocco note, scegli "Tutti i file" (All files) come tipo di file, altrimenti Blocco note aggiunge .txt ai nomi. Poi apri la loro cartella in Esplora file, digita powershell.exe nella barra degli indirizzi e premi Invio. PowerShell si apre in quella cartella. PowerShell non ha base64 -d, quindi questi comandi decodificano con certutil, incluso in Windows. openssl è incluso in Git for Windows, ma di solito PowerShell non lo trova, quindi le tre righe prima del comando openssl gli indicano dove cercarlo. L\'indicazione vale finché non chiudi la finestra: in una finestra nuova, esegui di nuovo quelle tre righe prima di qualsiasi comando openssl. www.parkproof.com.au/verify/ spiega la stessa verifica in modo più dettagliato.',
    el: 'Στα Windows, τρέξε τις παρακάτω εντολές στο PowerShell, αντί για εκείνες στα βήματα 1, 3, 4, 5 και 7. Αν αποθηκεύσεις τα μπλοκ με το Σημειωματάριο, διάλεξε "Όλα τα αρχεία" (All files) ως τύπο αρχείου, αλλιώς το Σημειωματάριο προσθέτει .txt στα ονόματά τους. Μετά άνοιξε τον φάκελό τους στην Εξερεύνηση αρχείων, πληκτρολόγησε powershell.exe στη γραμμή διευθύνσεων και πάτησε Enter. Το PowerShell ανοίγει σε αυτόν τον φάκελο. Το PowerShell δεν έχει base64 -d, οπότε αυτές οι εντολές αποκωδικοποιούν με το certutil, που υπάρχει στα Windows. Το openssl υπάρχει στο Git for Windows, αλλά συνήθως το PowerShell δεν το βρίσκει, γι\' αυτό οι τρεις γραμμές πριν από την εντολή openssl τού δείχνουν πού να το βρει. Αυτό ισχύει μέχρι να κλείσεις το παράθυρο: σε νέο παράθυρο, τρέξε ξανά αυτές τις τρεις γραμμές πριν από οποιαδήποτε εντολή openssl. Το www.parkproof.com.au/verify/ εξηγεί τον ίδιο έλεγχο με περισσότερες λεπτομέρειες.',
    hi: 'Windows पर, चरण 1, 3, 4, 5 और 7 के कमांड की जगह नीचे दिए कमांड PowerShell में चलाएँ। अगर ये ब्लॉक Notepad से सहेजने हों, तो फ़ाइल का प्रकार "सभी फ़ाइलें" (All files) चुनें, नहीं तो Notepad फ़ाइल के नाम में .txt जोड़ देता है। फिर फ़ाइल एक्सप्लोरर (File Explorer) में इन फ़ाइलों वाला फ़ोल्डर खोलें, एड्रेस बार में powershell.exe टाइप करें और Enter दबाएँ। PowerShell उसी फ़ोल्डर में खुलेगा। PowerShell में base64 -d नहीं होता, इसलिए ये कमांड Windows के साथ आने वाले certutil से डिकोड करते हैं। openssl, Git for Windows में होता है, लेकिन PowerShell को आम तौर पर यह नहीं मिलता, इसलिए openssl कमांड से पहले की तीन लाइनें PowerShell को बताती हैं कि यह कहाँ है। इसका असर विंडो बंद होने तक ही रहता है: नई विंडो में, कोई भी openssl कमांड चलाने से पहले ये तीन लाइनें फिर से चलाएँ। www.parkproof.com.au/verify/ पर इसी जाँच को ज़्यादा विस्तार से समझाया गया है।',
    pa: 'Windows \'ਤੇ, ਕਦਮ 1, 3, 4, 5 ਅਤੇ 7 ਦੀਆਂ ਕਮਾਂਡਾਂ ਦੀ ਥਾਂ ਹੇਠਾਂ ਦਿੱਤੀਆਂ ਕਮਾਂਡਾਂ PowerShell ਵਿੱਚ ਚਲਾਓ। ਜੇ ਇਹ ਬਲਾਕ Notepad ਨਾਲ ਸੰਭਾਲਣੇ ਹੋਣ, ਤਾਂ ਫ਼ਾਈਲ ਦੀ ਕਿਸਮ "ਸਾਰੀਆਂ ਫ਼ਾਈਲਾਂ" (All files) ਚੁਣੋ, ਨਹੀਂ ਤਾਂ Notepad ਫ਼ਾਈਲ ਦੇ ਨਾਂ ਵਿੱਚ .txt ਜੋੜ ਦਿੰਦਾ ਹੈ। ਫਿਰ ਫ਼ਾਈਲ ਐਕਸਪਲੋਰਰ (File Explorer) ਵਿੱਚ ਇਨ੍ਹਾਂ ਫ਼ਾਈਲਾਂ ਵਾਲਾ ਫੋਲਡਰ ਖੋਲ੍ਹੋ, ਐਡਰੈੱਸ ਬਾਰ ਵਿੱਚ powershell.exe ਟਾਈਪ ਕਰੋ ਅਤੇ Enter ਦਬਾਓ। PowerShell ਉਸੇ ਫੋਲਡਰ ਵਿੱਚ ਖੁੱਲ੍ਹੇਗਾ। PowerShell ਵਿੱਚ base64 -d ਨਹੀਂ ਹੁੰਦਾ, ਇਸ ਲਈ ਇਹ ਕਮਾਂਡਾਂ Windows ਨਾਲ ਆਉਣ ਵਾਲੇ certutil ਨਾਲ ਡੀਕੋਡ ਕਰਦੀਆਂ ਹਨ। openssl, Git for Windows ਵਿੱਚ ਹੁੰਦਾ ਹੈ, ਪਰ PowerShell ਨੂੰ ਆਮ ਤੌਰ \'ਤੇ ਇਹ ਨਹੀਂ ਲੱਭਦਾ, ਇਸ ਲਈ openssl ਕਮਾਂਡ ਤੋਂ ਪਹਿਲਾਂ ਦੀਆਂ ਤਿੰਨ ਲਾਈਨਾਂ PowerShell ਨੂੰ ਦੱਸਦੀਆਂ ਹਨ ਕਿ ਇਹ ਕਿੱਥੇ ਹੈ। ਇਸ ਦਾ ਅਸਰ ਵਿੰਡੋ ਬੰਦ ਹੋਣ ਤੱਕ ਹੀ ਰਹਿੰਦਾ ਹੈ: ਨਵੀਂ ਵਿੰਡੋ ਵਿੱਚ, ਕੋਈ ਵੀ openssl ਕਮਾਂਡ ਚਲਾਉਣ ਤੋਂ ਪਹਿਲਾਂ ਇਹ ਤਿੰਨ ਲਾਈਨਾਂ ਦੁਬਾਰਾ ਚਲਾਓ। www.parkproof.com.au/verify/ \'ਤੇ ਇਸੇ ਜਾਂਚ ਨੂੰ ਹੋਰ ਵਿਸਥਾਰ ਨਾਲ ਸਮਝਾਇਆ ਗਿਆ ਹੈ।',
  },
}

/**
 * What the Windows paragraph has to say in every language, or a reader can't
 * follow it: the names they type or look for, the steps the commands stand in
 * for, and the page's address. The address keeps its last slash (without one
 * the site serves its front page) and is followed by a space, so a copied
 * address doesn't end in a full stop. Returns what is wrong with `text`.
 */
export function windowsTextProblems(text) {
  const problems = []
  for (const name of ['Windows', 'PowerShell', 'base64 -d', 'certutil', 'openssl', 'Git for Windows', '.txt', 'All files']) {
    if (!text.includes(name)) problems.push(`doesn't say ${name}`)
  }
  // The word typed in the folder's address bar, with its .exe: powershell alone
  // opens Documents\PowerShell where there is one (_build_verify_pages.py).
  if (!/(?<!\w)powershell\.exe(?!\w)/.test(text)) problems.push("doesn't say how to open PowerShell in the folder (type powershell.exe)")
  if (!/1\D+3\D+4\D+5\D+7/.test(text)) problems.push("doesn't name steps 1, 3, 4, 5 and 7")
  if (!text.includes('www.parkproof.com.au/verify/ ')) problems.push("doesn't give the page's address, with its last slash, before a space")
  if (/Git Bash|\bcmd\b/.test(text)) problems.push('sends the reader to Git Bash or cmd')
  return problems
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
    for (const p of windowsTextProblems(String(flat[WINDOWS] ?? ''))) problems.push(`${locale}: ${WINDOWS} ${p}`)
    if (!/openssl.*Windows/.test(String(flat[HEADER] ?? ''))) problems.push(`${locale}: ${HEADER} doesn't say where the Windows commands are`)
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
