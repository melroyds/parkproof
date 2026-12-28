/**
 * The evidence file check (design audit F31, t2/verify): the screen the
 * /verify pages' button opens (/app/?check=open), also reached from About.
 * Whoever was given a record's evidence file picks it, and the browser
 * verifier checks it in that browser: each signed part's signature against
 * ParkProof's published key, its place in the chain, and each photo in the
 * file against its signed fingerprint (src/lib/evidence-file-check.ts,
 * src/components/EvidenceFileCheck.tsx). Idempotent: running it twice leaves
 * the files byte-identical after the first run, line endings included (each
 * locale file keeps the ones it has).
 *
 * Run order: after scripts/_i18n_inject_audit_words.mjs. The full chain
 * (CLAUDE.md, "The i18n inject order") is fix_push, t6a, t8, t3, t5, t2, t4,
 * t7, t6bc, fixlist_final, copy_pass, t10_review, last_lows,
 * delete_hardening, android_install, pdf_windows, pdf_free_to_park,
 * audit_answers, audit_language, audit_a11y, audit_leftovers, perf_language,
 * audit_words, file_check, deleted_records. It writes no other script's
 * keys. Never re-run the T0a to T1b scripts. No other inject script or data
 * file writes the keys this script owns: the copy pass
 * (scripts/copy-pass/<locale>.json) and the T10 review
 * (scripts/t10-review/<locale>.json) must not carry any of them, which is
 * checked below before anything is written, so running either of them again
 * after this script changes nothing.
 *
 * ADDITIONS (new keys, all under `fileCheck`):
 *   - `title` (the screen's title, and About's link to it), `intro` and
 *     `choose` (the file button). The intro says the file is checked in this
 *     browser and nothing is uploaded: true, because the file is read and
 *     hashed on the device and the verifier makes no network call.
 *   - `pdfNote` (always under the button, its <a> a link to the reader's own
 *     /verify page; not <link>, which Trans reads as the empty HTML element)
 *     and `isPdf` (when the file picked is one): a PDF's photos
 *     are re-encoded copies, so only /verify's commands check a PDF. "The
 *     signature check page" is /verify's own name for itself (its eyebrow,
 *     "Signature check", in each language).
 *   - `unreadable` and `tooBig`: a file that isn't the shape ParkProof writes
 *     (or was changed so it can't be read), and one over the size cap.
 *   - The record screen's check says "this device" where a file's must say
 *     "this file". These are its words, with that one change:
 *     `validPhotosNotInFile_one` and `_other` (chain.checkValidPhotosUnchecked),
 *     `chainBroken` (verifier.link.chainBroken), `photoNotInFile`
 *     (session.photoNotOnDevice) and `photoNotInFileDevKey`
 *     (verifier.photo.notOnDeviceDevKey). Each locale's text follows that
 *     locale's own sibling string, its punctuation and word order included.
 *   - `photoUnsigned`: a photo in the file that no valid signature carries
 *     the fingerprint of (only a changed or hand-made file has one).
 *   Everything else on the screen reuses keys that exist: chain.intro,
 *   chain.heading, chain.photosHeading, chain.checking, chain.checkValid,
 *   chain.checkProblem, chain.checkDevKey, chain.checkUnavailable,
 *   chain.checkFailed, chain.signedAt, chain.devKeySignedAt, chain.kind.*,
 *   chain.photoRole.*, verifier.link.*, verifier.photo.*, verifier.fork and
 *   the common Back labels. Registers as the i18n rules set (CLAUDE.md): el
 *   εσύ, id kamu, zh-CN 你, gender-neutral hi and pa. Terms as the evidence
 *   file's own keys (evidenceFile.*) and the /verify pages have them. These
 *   keys are never printed in a PDF, so the PDF fonts need no new glyphs.
 *
 * Writes nothing (exit 1) when:
 *   - an addition has no text for one of the 9 locales;
 *   - after applying, any locale fails the parity checks
 *     src/lib/locales.test.ts enforces (keys, array lengths, {{vars}},
 *     <tags>, plural pairs);
 *   - its text has an em-dash or a symbol, or the en text says "session",
 *     uses banned wording or says "ticket" alone;
 *   - a string leaves out the {{count}} or {{fingerprint}} it needs;
 *   - a copy-pass or T10 review file writes any of its keys (running that
 *     pass again would overwrite it).
 *
 * Run:   node scripts/_i18n_inject_file_check.mjs
 * List:  node scripts/_i18n_inject_file_check.mjs --list
 *        prints every key this script adds and the locales it writes, for a
 *        translation review, with 'legal' on a statement a lawyer should read
 *        (docs/legal-review-queue.md). Writes nothing.
 * Other: node scripts/_i18n_inject_file_check.mjs --dir <locales dir>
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

/**
 * Keys whose wording makes a claim a lawyer should read (docs/legal-review-queue.md):
 * what is uploaded, what a result shows and doesn't, and what a failed check
 * says about the file. Their record-screen twins are in the queue already.
 */
export const LEGAL = new Set([
  'fileCheck.intro',
  'fileCheck.unreadable',
  'fileCheck.validPhotosNotInFile_one',
  'fileCheck.validPhotosNotInFile_other',
  'fileCheck.chainBroken',
  'fileCheck.photoNotInFile',
  'fileCheck.photoNotInFileDevKey',
  'fileCheck.photoUnsigned',
])

/** The {{vars}} a key must use, in every language (its _one form too: hi and pa use _one for 0). */
const NEEDS = {
  'fileCheck.validPhotosNotInFile_one': ['count'],
  'fileCheck.validPhotosNotInFile_other': ['count'],
  'fileCheck.photoNotInFile': ['fingerprint'],
  'fileCheck.photoNotInFileDevKey': ['fingerprint'],
}

// ── New keys (all 9 locales) ────────────────────────────────────────────
// This script owns these keys, so a re-run rewrites them to the text below
// (in place, keeping their position). A new key is appended at the end of
// its parent object.
export const ADDITIONS = {
  'fileCheck.title': {
    en: 'Check an evidence file',
    'zh-CN': '核验证据文件',
    vi: 'Kiểm tra tệp bằng chứng',
    id: 'Cek berkas bukti',
    ko: '증거 파일 확인',
    it: 'Verifica un file delle prove',
    el: 'Έλεγχος αρχείου αποδεικτικών',
    hi: 'साक्ष्य फ़ाइल जाँचें',
    pa: 'ਸਬੂਤ ਫ਼ਾਈਲ ਜਾਂਚੋ',
  },
  'fileCheck.intro': {
    en: 'Choose a ParkProof evidence file (.json) to check its signatures and photos in this browser. Nothing is uploaded.',
    'zh-CN': '选择一个 ParkProof 证据文件（.json），在这个浏览器中核验它的签名和照片。不会上传任何内容。',
    vi: 'Chọn một tệp bằng chứng ParkProof (.json) để kiểm tra chữ ký và ảnh của tệp ngay trong trình duyệt này. Không có gì được tải lên.',
    id: 'Pilih berkas bukti ParkProof (.json) untuk mengecek tanda tangan dan fotonya di browser ini. Tidak ada yang diunggah.',
    ko: 'ParkProof 증거 파일(.json)을 선택하면 이 브라우저에서 서명과 사진을 확인합니다. 아무것도 업로드되지 않습니다.',
    it: 'Scegli un file delle prove ParkProof (.json) per verificarne firme e foto in questo browser. Non viene caricato nulla.',
    el: 'Διάλεξε ένα αρχείο αποδεικτικών ParkProof (.json) για να ελέγξεις τις υπογραφές και τις φωτογραφίες του σε αυτόν τον browser. Δεν ανεβαίνει τίποτα.',
    hi: 'ParkProof की साक्ष्य फ़ाइल (.json) चुनें, ताकि इसी ब्राउज़र में उसके हस्ताक्षर और फ़ोटो जाँचे जा सकें। कुछ भी अपलोड नहीं होता।',
    pa: 'ParkProof ਦੀ ਸਬੂਤ ਫ਼ਾਈਲ (.json) ਚੁਣੋ, ਤਾਂ ਜੋ ਇਸੇ ਬ੍ਰਾਊਜ਼ਰ ਵਿੱਚ ਉਸ ਦੇ ਹਸਤਾਖਰ ਅਤੇ ਫੋਟੋਆਂ ਜਾਂਚੀਆਂ ਜਾ ਸਕਣ। ਕੁਝ ਵੀ ਅੱਪਲੋਡ ਨਹੀਂ ਹੁੰਦਾ।',
  },
  'fileCheck.choose': {
    en: 'Choose evidence file',
    'zh-CN': '选择证据文件',
    vi: 'Chọn tệp bằng chứng',
    id: 'Pilih berkas bukti',
    ko: '증거 파일 선택',
    it: 'Scegli il file delle prove',
    el: 'Διάλεξε αρχείο αποδεικτικών',
    hi: 'साक्ष्य फ़ाइल चुनें',
    pa: 'ਸਬੂਤ ਫ਼ਾਈਲ ਚੁਣੋ',
  },
  'fileCheck.pdfNote': {
    en: "A PDF can't be checked here. Use the commands on the <a>signature check page</a>, or ask the driver for the evidence file.",
    'zh-CN': 'PDF 无法在这里核验。请使用<a>签名核对页面</a>上的命令，或者向驾驶员索取证据文件。',
    vi: 'Không thể kiểm tra PDF ở đây. Hãy dùng các lệnh trên <a>trang kiểm tra chữ ký</a>, hoặc xin tài xế tệp bằng chứng.',
    id: 'PDF tidak bisa dicek di sini. Gunakan perintah di <a>halaman cek tanda tangan</a>, atau minta berkas bukti kepada pengemudi.',
    ko: 'PDF는 여기서 확인할 수 없습니다. <a>서명 확인 페이지</a>의 명령어를 사용하거나, 운전자에게 증거 파일을 요청하세요.',
    it: 'Un PDF non si può verificare qui. Usa i comandi della <a>pagina di controllo delle firme</a>, oppure chiedi al conducente il file delle prove.',
    el: 'Ένα PDF δεν μπορεί να ελεγχθεί εδώ. Χρησιμοποίησε τις εντολές στη <a>σελίδα ελέγχου υπογραφών</a> ή ζήτησε από τον οδηγό το αρχείο αποδεικτικών.',
    hi: 'PDF यहाँ नहीं जाँची जा सकती। <a>हस्ताक्षर जाँच पेज</a> पर दिए कमांड इस्तेमाल करें, या चालक से साक्ष्य फ़ाइल माँगें।',
    pa: "PDF ਇੱਥੇ ਨਹੀਂ ਜਾਂਚੀ ਜਾ ਸਕਦੀ। <a>ਹਸਤਾਖਰ ਜਾਂਚ ਪੰਨੇ</a> 'ਤੇ ਦਿੱਤੀਆਂ ਕਮਾਂਡਾਂ ਵਰਤੋ, ਜਾਂ ਡਰਾਈਵਰ ਤੋਂ ਸਬੂਤ ਫ਼ਾਈਲ ਮੰਗੋ।",
  },
  'fileCheck.isPdf': {
    en: "This file is a PDF, so it can't be checked here. Use the commands on the signature check page, or ask the driver for the evidence file.",
    'zh-CN': '这个文件是 PDF，所以无法在这里核验。请使用签名核对页面上的命令，或者向驾驶员索取证据文件。',
    vi: 'Tệp này là PDF nên không thể kiểm tra ở đây. Hãy dùng các lệnh trên trang kiểm tra chữ ký, hoặc xin tài xế tệp bằng chứng.',
    id: 'Berkas ini PDF, jadi tidak bisa dicek di sini. Gunakan perintah di halaman cek tanda tangan, atau minta berkas bukti kepada pengemudi.',
    ko: '이 파일은 PDF라서 여기서 확인할 수 없습니다. 서명 확인 페이지의 명령어를 사용하거나, 운전자에게 증거 파일을 요청하세요.',
    it: 'Questo file è un PDF, quindi non si può verificare qui. Usa i comandi della pagina di controllo delle firme, oppure chiedi al conducente il file delle prove.',
    el: 'Αυτό το αρχείο είναι PDF, οπότε δεν μπορεί να ελεγχθεί εδώ. Χρησιμοποίησε τις εντολές στη σελίδα ελέγχου υπογραφών ή ζήτησε από τον οδηγό το αρχείο αποδεικτικών.',
    hi: 'यह फ़ाइल PDF है, इसलिए यहाँ नहीं जाँची जा सकती। हस्ताक्षर जाँच पेज पर दिए कमांड इस्तेमाल करें, या चालक से साक्ष्य फ़ाइल माँगें।',
    pa: "ਇਹ ਫ਼ਾਈਲ PDF ਹੈ, ਇਸ ਲਈ ਇੱਥੇ ਨਹੀਂ ਜਾਂਚੀ ਜਾ ਸਕਦੀ। ਹਸਤਾਖਰ ਜਾਂਚ ਪੰਨੇ 'ਤੇ ਦਿੱਤੀਆਂ ਕਮਾਂਡਾਂ ਵਰਤੋ, ਜਾਂ ਡਰਾਈਵਰ ਤੋਂ ਸਬੂਤ ਫ਼ਾਈਲ ਮੰਗੋ।",
  },
  'fileCheck.unreadable': {
    en: "This file can't be checked. It isn't a ParkProof evidence file, or it was changed so it can't be read.",
    'zh-CN': '无法核验这个文件。它不是 ParkProof 证据文件，或者被改动过，已无法读取。',
    vi: 'Không thể kiểm tra tệp này. Đây không phải tệp bằng chứng ParkProof, hoặc tệp đã bị thay đổi nên không đọc được.',
    id: 'Berkas ini tidak bisa dicek. Ini bukan berkas bukti ParkProof, atau berkasnya sudah diubah sehingga tidak bisa dibaca.',
    ko: '이 파일은 확인할 수 없습니다. ParkProof 증거 파일이 아니거나, 변경되어 읽을 수 없습니다.',
    it: 'Questo file non si può verificare. Non è un file delle prove ParkProof, oppure è stato modificato e non si può leggere.',
    el: 'Αυτό το αρχείο δεν μπορεί να ελεγχθεί. Δεν είναι αρχείο αποδεικτικών ParkProof ή έχει αλλάξει και δεν μπορεί να διαβαστεί.',
    hi: 'यह फ़ाइल जाँची नहीं जा सकती। यह ParkProof की साक्ष्य फ़ाइल नहीं है, या इसे बदला गया है, इसलिए यह पढ़ी नहीं जा सकती।',
    pa: 'ਇਹ ਫ਼ਾਈਲ ਜਾਂਚੀ ਨਹੀਂ ਜਾ ਸਕਦੀ। ਇਹ ParkProof ਦੀ ਸਬੂਤ ਫ਼ਾਈਲ ਨਹੀਂ ਹੈ, ਜਾਂ ਇਸ ਨੂੰ ਬਦਲਿਆ ਗਿਆ ਹੈ, ਇਸ ਲਈ ਇਹ ਪੜ੍ਹੀ ਨਹੀਂ ਜਾ ਸਕਦੀ।',
  },
  'fileCheck.tooBig': {
    en: 'This file is too big to be a ParkProof evidence file.',
    'zh-CN': '这个文件太大了，不可能是 ParkProof 证据文件。',
    vi: 'Tệp này quá lớn, không thể là tệp bằng chứng ParkProof.',
    id: 'Berkas ini terlalu besar untuk sebuah berkas bukti ParkProof.',
    ko: '이 파일은 너무 커서 ParkProof 증거 파일일 수 없습니다.',
    it: 'Questo file è troppo grande per essere un file delle prove ParkProof.',
    el: 'Αυτό το αρχείο είναι πολύ μεγάλο για να είναι αρχείο αποδεικτικών ParkProof.',
    hi: 'यह फ़ाइल ParkProof की साक्ष्य फ़ाइल होने के लिए बहुत बड़ी है।',
    pa: 'ਇਹ ਫ਼ਾਈਲ ParkProof ਦੀ ਸਬੂਤ ਫ਼ਾਈਲ ਹੋਣ ਲਈ ਬਹੁਤ ਵੱਡੀ ਹੈ।',
  },
  'fileCheck.validPhotosNotInFile_one': {
    en: "{{count}} signature is valid. Some photos aren't in this file, so they couldn't be compared with their fingerprints. That doesn't show what the record says is true.",
    'zh-CN': '{{count}} 个签名有效。有些照片不在这个文件中,无法与其指纹比对。但这不能说明记录的内容属实。',
    vi: 'Tất cả chữ ký đều hợp lệ ({{count}}). Một số ảnh không có trong tệp này nên không thể so với dấu vân tay số của chúng. Điều đó không cho thấy nội dung bản ghi là đúng.',
    id: 'Semua tanda tangan valid ({{count}}). Beberapa foto tidak ada di berkas ini, jadi tidak bisa dicocokkan dengan sidik jarinya. Itu tidak menunjukkan bahwa isi catatan ini benar.',
    ko: '서명이 모두 유효합니다({{count}}개). 일부 사진이 이 파일에 없어 디지털 지문과 비교하지 못했습니다. 그렇다고 기록 내용이 사실임을 보여 주는 것은 아닙니다.',
    it: '{{count}} firma è valida. Alcune foto non sono in questo file, quindi non è stato possibile confrontarle con le loro impronte digitali. Questo non mostra che quanto dice il record sia vero.',
    el: '{{count}} υπογραφή είναι έγκυρη. Κάποιες φωτογραφίες δεν βρίσκονται σε αυτό το αρχείο, οπότε δεν ήταν δυνατό να συγκριθούν με τα αποτυπώματά τους. Η έγκυρη υπογραφή δεν δείχνει ότι όσα λέει η εγγραφή είναι αληθινά.',
    hi: '{{count}} हस्ताक्षर मान्य है। कुछ फ़ोटो इस फ़ाइल में नहीं हैं, इसलिए उनका मिलान उनके फिंगरप्रिंट से नहीं किया जा सका। इससे यह पता नहीं चलता कि रिकॉर्ड में लिखी बातें सच हैं।',
    pa: '{{count}} ਹਸਤਾਖਰ ਵੈਧ ਹੈ। ਕੁਝ ਫੋਟੋਆਂ ਇਸ ਫ਼ਾਈਲ ਵਿੱਚ ਨਹੀਂ ਹਨ, ਇਸ ਲਈ ਉਨ੍ਹਾਂ ਦਾ ਮਿਲਾਨ ਉਨ੍ਹਾਂ ਦੇ ਫਿੰਗਰਪ੍ਰਿੰਟ ਨਾਲ ਨਹੀਂ ਹੋ ਸਕਿਆ। ਇਸ ਤੋਂ ਇਹ ਪਤਾ ਨਹੀਂ ਲੱਗਦਾ ਕਿ ਰਿਕਾਰਡ ਵਿੱਚ ਲਿਖੀਆਂ ਗੱਲਾਂ ਸੱਚ ਹਨ।',
  },
  'fileCheck.validPhotosNotInFile_other': {
    en: "All {{count}} signatures are valid. Some photos aren't in this file, so they couldn't be compared with their fingerprints. That doesn't show what the record says is true.",
    'zh-CN': '{{count}} 个签名均有效。有些照片不在这个文件中,无法与其指纹比对。但这不能说明记录的内容属实。',
    vi: 'Tất cả chữ ký đều hợp lệ ({{count}}). Một số ảnh không có trong tệp này nên không thể so với dấu vân tay số của chúng. Điều đó không cho thấy nội dung bản ghi là đúng.',
    id: 'Semua tanda tangan valid ({{count}}). Beberapa foto tidak ada di berkas ini, jadi tidak bisa dicocokkan dengan sidik jarinya. Itu tidak menunjukkan bahwa isi catatan ini benar.',
    ko: '서명이 모두 유효합니다({{count}}개). 일부 사진이 이 파일에 없어 디지털 지문과 비교하지 못했습니다. 그렇다고 기록 내용이 사실임을 보여 주는 것은 아닙니다.',
    it: 'Tutte le {{count}} firme sono valide. Alcune foto non sono in questo file, quindi non è stato possibile confrontarle con le loro impronte digitali. Questo non mostra che quanto dice il record sia vero.',
    el: 'Και οι {{count}} υπογραφές είναι έγκυρες. Κάποιες φωτογραφίες δεν βρίσκονται σε αυτό το αρχείο, οπότε δεν ήταν δυνατό να συγκριθούν με τα αποτυπώματά τους. Οι έγκυρες υπογραφές δεν δείχνουν ότι όσα λέει η εγγραφή είναι αληθινά.',
    hi: 'सभी {{count}} हस्ताक्षर मान्य हैं। कुछ फ़ोटो इस फ़ाइल में नहीं हैं, इसलिए उनका मिलान उनके फिंगरप्रिंट से नहीं किया जा सका। इससे यह पता नहीं चलता कि रिकॉर्ड में लिखी बातें सच हैं।',
    pa: 'ਸਾਰੇ {{count}} ਹਸਤਾਖਰ ਵੈਧ ਹਨ। ਕੁਝ ਫੋਟੋਆਂ ਇਸ ਫ਼ਾਈਲ ਵਿੱਚ ਨਹੀਂ ਹਨ, ਇਸ ਲਈ ਉਨ੍ਹਾਂ ਦਾ ਮਿਲਾਨ ਉਨ੍ਹਾਂ ਦੇ ਫਿੰਗਰਪ੍ਰਿੰਟ ਨਾਲ ਨਹੀਂ ਹੋ ਸਕਿਆ। ਇਸ ਤੋਂ ਇਹ ਪਤਾ ਨਹੀਂ ਲੱਗਦਾ ਕਿ ਰਿਕਾਰਡ ਵਿੱਚ ਲਿਖੀਆਂ ਗੱਲਾਂ ਸੱਚ ਹਨ।',
  },
  'fileCheck.chainBroken': {
    en: "Its place in the record can't be checked. The part signed before it is missing from this file or doesn't match.",
    'zh-CN': '无法核对这部分在记录中的位置。在它之前签名的那部分不在这个文件中,或者对不上。',
    vi: 'Không thể kiểm tra vị trí của phần này trong bản ghi. Phần được ký trước nó không có trong tệp này hoặc không khớp.',
    id: 'Posisi bagian ini dalam catatan tidak bisa dicek. Bagian yang ditandatangani sebelum bagian ini tidak ada di berkas ini atau tidak cocok.',
    ko: '기록에서 이 부분의 위치를 확인할 수 없습니다. 바로 앞에 서명된 부분이 이 파일에 없거나 일치하지 않습니다.',
    it: 'Non si può verificare la posizione di questa parte nel record. La parte firmata prima di questa non è in questo file o non corrisponde.',
    el: 'Η θέση αυτού του τμήματος στην εγγραφή δεν μπορεί να ελεγχθεί. Το τμήμα που υπογράφηκε πριν από αυτό λείπει από αυτό το αρχείο ή δεν ταιριάζει.',
    hi: 'रिकॉर्ड में इस हिस्से की जगह जाँची नहीं जा सकती। इससे पहले हस्ताक्षरित हिस्सा इस फ़ाइल में नहीं है या मेल नहीं खाता।',
    pa: 'ਰਿਕਾਰਡ ਵਿੱਚ ਇਸ ਹਿੱਸੇ ਦੀ ਥਾਂ ਜਾਂਚੀ ਨਹੀਂ ਜਾ ਸਕਦੀ। ਇਸ ਤੋਂ ਪਹਿਲਾਂ ਹਸਤਾਖਰਿਤ ਹਿੱਸਾ ਇਸ ਫ਼ਾਈਲ ਵਿੱਚ ਨਹੀਂ ਹੈ ਜਾਂ ਮੇਲ ਨਹੀਂ ਖਾਂਦਾ।',
  },
  'fileCheck.photoNotInFile': {
    en: 'Photo not in this file. Signed fingerprint {{fingerprint}}.',
    'zh-CN': '这个文件中没有这张照片。已签名的指纹 {{fingerprint}}。',
    vi: 'Ảnh này không có trong tệp này. Dấu vân tay số đã ký: {{fingerprint}}.',
    id: 'Foto ini tidak ada di berkas ini. Sidik jari yang ditandatangani: {{fingerprint}}.',
    ko: '이 파일에 사진이 없습니다. 서명된 디지털 지문: {{fingerprint}}.',
    it: 'Foto non presente in questo file. Impronta digitale firmata: {{fingerprint}}.',
    el: 'Η φωτογραφία δεν υπάρχει σε αυτό το αρχείο. Υπογεγραμμένο αποτύπωμα: {{fingerprint}}.',
    hi: 'यह फ़ोटो इस फ़ाइल में नहीं है। हस्ताक्षरित फिंगरप्रिंट: {{fingerprint}}।',
    pa: 'ਇਹ ਫੋਟੋ ਇਸ ਫ਼ਾਈਲ ਵਿੱਚ ਨਹੀਂ ਹੈ। ਹਸਤਾਖਰਿਤ ਫਿੰਗਰਪ੍ਰਿੰਟ: {{fingerprint}}।',
  },
  'fileCheck.photoNotInFileDevKey': {
    en: 'Photo not in this file. Fingerprint {{fingerprint}}. Signed with a development key.',
    'zh-CN': '这个文件中没有这张照片。指纹 {{fingerprint}}。使用开发密钥签名。',
    vi: 'Ảnh này không có trong tệp này. Dấu vân tay số: {{fingerprint}}. Đã ký bằng khóa phát triển.',
    id: 'Foto ini tidak ada di berkas ini. Sidik jari: {{fingerprint}}. Ditandatangani dengan kunci pengembangan.',
    ko: '이 파일에 사진이 없습니다. 디지털 지문: {{fingerprint}}. 개발용 키로 서명되었습니다.',
    it: 'Foto non presente in questo file. Impronta digitale: {{fingerprint}}. Firmata con una chiave di sviluppo.',
    el: 'Η φωτογραφία δεν υπάρχει σε αυτό το αρχείο. Αποτύπωμα: {{fingerprint}}. Υπογράφηκε με κλειδί ανάπτυξης.',
    hi: 'यह फ़ोटो इस फ़ाइल में नहीं है। फिंगरप्रिंट: {{fingerprint}}। डेवलपमेंट कुंजी से हस्ताक्षरित।',
    pa: 'ਇਹ ਫੋਟੋ ਇਸ ਫ਼ਾਈਲ ਵਿੱਚ ਨਹੀਂ ਹੈ। ਫਿੰਗਰਪ੍ਰਿੰਟ: {{fingerprint}}। ਡਿਵੈਲਪਮੈਂਟ ਕੁੰਜੀ ਨਾਲ ਹਸਤਾਖਰਿਤ।',
  },
  'fileCheck.photoUnsigned': {
    en: "No valid signature carries this photo's fingerprint, so it can't be checked.",
    'zh-CN': '没有任何有效的签名包含这张照片的指纹，所以无法核验它。',
    vi: 'Không có chữ ký hợp lệ nào chứa dấu vân tay số của ảnh này, nên không thể kiểm tra ảnh.',
    id: 'Tidak ada tanda tangan valid yang memuat sidik jari foto ini, jadi foto ini tidak bisa dicek.',
    ko: '이 사진의 디지털 지문이 담긴 유효한 서명이 없어 확인할 수 없습니다.',
    it: "Nessuna firma valida contiene l'impronta digitale di questa foto, quindi non si può verificare.",
    el: 'Καμία έγκυρη υπογραφή δεν περιέχει το αποτύπωμα αυτής της φωτογραφίας, οπότε δεν μπορεί να ελεγχθεί.',
    hi: 'किसी भी मान्य हस्ताक्षर में इस फ़ोटो का फिंगरप्रिंट नहीं है, इसलिए इसे जाँचा नहीं जा सकता।',
    pa: 'ਕਿਸੇ ਵੀ ਵੈਧ ਹਸਤਾਖਰ ਵਿੱਚ ਇਸ ਫੋਟੋ ਦਾ ਫਿੰਗਰਪ੍ਰਿੰਟ ਨਹੀਂ ਹੈ, ਇਸ ਲਈ ਇਸ ਨੂੰ ਜਾਂਚਿਆ ਨਹੀਂ ਜਾ ਸਕਦਾ।',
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
      // A line that names a count or a fingerprint does, in every form of every language.
      for (const v of NEEDS[path] ?? []) {
        if (!s.includes(`{{${v}}}`)) problems.push(`${locale}: ${path} leaves out {{${v}}}`)
      }
    }
    const en_ = byLocale.en ?? ''
    // The en record noun is "record", never "session".
    if (/\bsessions?\b/i.test(en_)) problems.push(`"session" in en copy at ${path}`)
    // Words and claims the copy rules ban outright.
    if (
      /\b(reset|compliant|compliance proven|admissible|authentic|verified location|verified record|accepted by (insurers|council)|strong evidence|proves?|proved)\b/i.test(
        en_,
      )
    ) {
      problems.push(`banned wording in en copy at ${path}`)
    }
    // Only a signature is checked, never the record's truth (the copy lint's "verify a record").
    if (/\bverif(y|ies|ied|ying) (a |the |this |your )?(record|evidence|spot|location)\b/i.test(en_)) {
      problems.push(`"verify" a record in en copy at ${path}: only signatures are checked`)
    }
    if (loneTicket(en_)) problems.push(`"ticket" alone in en copy at ${path}: say "fine", "notice" or "meter ticket"`)
    for (const locale of LOCALES) if (typeof byLocale[locale] !== 'string') problems.push(`no ${locale} text for ${path}`)
  }
  for (const path of Object.keys(ADDITIONS)) if (path in REWRITES) problems.push(`${path} is both added and rewritten`)
  for (const path of LEGAL) if (!(path in OWNED)) problems.push(`${path} is marked legal but this script doesn't write it`)
  for (const path of Object.keys(NEEDS)) if (!(path in OWNED)) problems.push(`${path} needs vars but this script doesn't write it`)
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
    // run that changes nothing writes nothing.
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
