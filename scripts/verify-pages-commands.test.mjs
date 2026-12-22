// @vitest-environment node
//
// The /verify page's commands, and the ones the PDF's signature appendix
// prints, run for real, in the order a reader runs them: the Windows ones in
// Windows PowerShell 5.1 and in PowerShell 7, the others in bash.
// src/lib/verify-pages.test.ts checks what the 9 pages say and that all 9 have
// the same commands, so this follows the English one. The PDF's commands are
// in its code, so they are the same in every language too.
//
// Everything is made here: a throwaway P-256 key, a payload signed with it,
// the appendix and an evidence file from the app's own code. The key's address
// is swapped for a file:// one, so nothing here touches the live site, the
// real key or a real record.
//
// What is checked:
// - The PDF's blocks and the evidence file both lead to "Verified OK", and to
//   "Verification failure" after one character of the payload is changed.
// - So do the PDF's own commands, for a reader who has only the PDF.
// - PowerShell is an ordinary window: none of Git's folders is on its PATH
//   (the runner stops if it finds openssl by itself), so openssl works only
//   if the page says where it is. That is the fault this file was written for,
//   with the openssl command split over two lines, which PowerShell can't join.
// - The retry the page asks for after a bad copy works.
// - Git installed without administrator rights, in the user's own folder.
// - The chain step and the photo step print the right SHA-256.
//
// The PowerShell half needs Windows with Git for Windows, the bash half needs
// bash and openssl (and jq for the evidence file). What's missing is skipped
// with a warning: CI's ubuntu runner runs the bash half, a Windows PC with jq
// runs everything.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { jsPDF } from 'jspdf'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildEvidenceFile } from '../src/lib/evidence-bundle.ts'
import { drawSignatureAppendix } from '../src/lib/pdf.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = readFileSync(
  join(ROOT, 'migrations', 'two-app-architecture', 'landing-from-claude-design', 'verify', 'index.html'),
  'utf8',
).replace(/\r\n/g, '\n')
const TIMEOUT = 60_000
const WINDOWS = process.platform === 'win32'

// ─── The page ───────────────────────────────────────────────────────────────

/** The command blocks under one of the page's h2 headings, as a reader copies them. */
function blocksUnder(heading) {
  const start = PAGE.indexOf(`<h2>${heading}</h2>`)
  if (start === -1) throw new Error(`The page has no heading "${heading}"`)
  const section = PAGE.slice(start, PAGE.indexOf('<h2>', start + 1))
  return [...section.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
  )
}

const [unixSteps, windowsSteps] = blocksUnder('Step-by-step')
const [chainStep] = blocksUnder('Check the links are joined in order')
const [unixPhoto, windowsPhoto] = blocksUnder('Check the photos')
const [unixFile, windowsFile] = blocksUnder('Using the evidence file instead of the PDF')

/** A block from its "# <number>." comment to the end. */
function fromStep(number, block) {
  const start = block.indexOf(`# ${number}. `)
  if (start === -1) throw new Error(`No step ${number} in:\n${block}`)
  return block.slice(start)
}

// ─── What the reader has ────────────────────────────────────────────────────

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const PHOTO = randomBytes(40_000)
const PAYLOAD = JSON.stringify({
  rules: '2P, 8:30 am to 6:30 pm. "Permit holders excepted" (许可证持有者除外)',
  schema: 'parkproof-evidence-v2',
  session_id: 'rec-1',
  sign_photo_sha256: sha256(PHOTO),
  signed_at: '2026-11-08T01:00:04.000Z',
})
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const SIGNATURE = {
  schema: 'parkproof-evidence-v2',
  signed_at: '2026-11-08T01:00:04.000Z',
  algorithm: 'ECDSA_SHA_256',
  key_alias: 'test-local',
  canonical_payload: PAYLOAD,
  // DER, as KMS signs.
  signature_base64: sign('sha256', Buffer.from(PAYLOAD), privateKey).toString('base64'),
}

/** The lines the English PDF's signature appendix prints, from the top. */
const APPENDIX = (() => {
  const en = JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'en.json'), 'utf8'))
  const t = (key, values = {}) =>
    String(key.split('.').reduce((node, part) => node[part], en)).replace(/\{\{(\w+)\}\}/g, (_, name) => values[name])
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const lines = []
  const draw = doc.text.bind(doc)
  doc.text = (text, ...where) => {
    lines.push(...[text].flat())
    return draw(text, ...where)
  }
  drawSignatureAppendix(doc, { id: 'rec-1', signature: SIGNATURE }, t, 'helvetica', 'Australia/Melbourne')
  return lines
})()
/** Its commands, which it prints indented: the ones under steps 1 to 7, then the ones for Windows. */
const [pdfSteps, pdfWindowsSteps] = (() => {
  const windows = APPENDIX.findIndex((line) => line.startsWith('On Windows, '))
  if (windows === -1) throw new Error('The PDF has no Windows steps')
  const commands = (lines) => lines.filter((line) => line.startsWith('   ')).join('\n')
  return [commands(APPENDIX.slice(0, windows)), commands(APPENDIX.slice(windows))]
})()

/** The base64 block the PDF says to save as `file`, copied out of it line by line and saved (Notepad ends lines with CRLF). */
function copiedBlock(file) {
  const block = APPENDIX.slice(APPENDIX.findIndex((line) => line.includes(`Save it as ${file}`)) + 1)
  const newline = WINDOWS ? '\r\n' : '\n'
  return block.slice(0, block.findIndex((line) => !/^[A-Za-z0-9+/]+=*$/.test(line))).join(newline) + newline
}

const scratch = mkdtempSync(join(tmpdir(), 'pp-verify-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
let evidenceFile = ''
beforeAll(async () => {
  mkdirSync(join(scratch, 'site'))
  writeFileSync(join(scratch, 'site', 'parkproof-public-key.pem'), publicKey.export({ type: 'spki', format: 'pem' }))
  const record = { id: 'rec-1', arrived_at: '2026-11-08T01:00:00.000Z', rules: '2P', observations: [], signature: SIGNATURE }
  const photoBytes = new Map([[sha256(PHOTO), { bytes: new Uint8Array(PHOTO), type: 'image/jpeg' }]])
  evidenceFile = JSON.stringify(await buildEvidenceFile(record, { photoBytes, includePermit: false, now: 0 }))
})

let folders = 0
/** A new folder with these files in it: where the reader opens the shell. */
function folder(files) {
  const dir = join(scratch, `folder-${++folders}`)
  mkdirSync(dir)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content)
  return dir
}
const pdfBlocks = () => ({ 'link0-payload.b64': copiedBlock('link0-payload.b64'), 'link0-sig.b64': copiedBlock('link0-sig.b64') })
/** A photo's bytes_base64, copied out of the evidence file and saved, as the PDF's step 7 says. */
const copiedPhoto = () => ({ 'photo1.b64': PHOTO.toString('base64') + (WINDOWS ? '\r\n' : '\n') })

/** Change one character of the decoded payload, as the test plan's tamper check does. */
function changeOneCharacter(dir) {
  const path = join(dir, 'link0-payload.txt')
  const text = readFileSync(path, 'utf8')
  expect(text).toBe(PAYLOAD)
  writeFileSync(path, text.replace('2P,', '4P,'))
}

// ─── The shells ─────────────────────────────────────────────────────────────

/** Runs a shell with these lines typed into it, and gives back everything it printed. */
function type(shell, args, lines, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, args, { ...options, timeout: TIMEOUT })
    let printed = ''
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (printed += text))
    child.on('error', reject)
    child.on('close', () => resolve(printed))
    child.stdin.end(lines.replaceAll('https://www.parkproof.com.au/', `${pathToFileURL(join(scratch, 'site')).href}/`) + '\n')
  })
}

const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows'
const POWERSHELLS = [
  ['Windows PowerShell 5.1', join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')],
  ['PowerShell 7', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'],
].filter(([, exe]) => WINDOWS && existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe') && existsSync(exe))
if (POWERSHELLS.length < 2) {
  const found = POWERSHELLS.map(([name]) => name).join() || 'none'
  console.warn(`[verify-pages-commands] PowerShell with Git for Windows: ${found} of 2, the rest skipped`)
}

/**
 * An ordinary PowerShell window in `dir`. Its PATH has Windows' own folders
 * and nothing of Git's, whatever this test was started from (Git Bash, or an
 * app that adds them). PSModulePath is left out too: PowerShell 7's, passed
 * on, keeps 5.1 from its own modules.
 */
async function powershell(exe, dir, lines, variables = {}) {
  const env = { ...process.env, ...variables }
  for (const name of Object.keys(env)) if (/^(path|psmodulepath)$/i.test(name)) delete env[name]
  env.Path = [join(SYSTEM_ROOT, 'System32'), SYSTEM_ROOT, dirname(POWERSHELLS[0][1])].join(';')
  const alreadyThere = "if (Get-Command openssl -ErrorAction SilentlyContinue) { 'openssl was already found' }\n"
  const printed = await type(exe, ['-NoLogo', '-NoProfile', '-Command', '-'], alreadyThere + lines, { cwd: dir, env })
  expect(printed).not.toContain('openssl was already found')
  return printed
}

/** Git Bash on Windows (never WSL's bash, which can't run these paths), bash elsewhere. */
function findBash() {
  const bash = WINDOWS ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash'
  return spawnSync(bash, ['-c', 'command -v openssl'], { encoding: 'utf8' }).status === 0 ? bash : null
}
const BASH = findBash()
const JQ = BASH !== null && spawnSync(BASH, ['-c', 'command -v jq'], { encoding: 'utf8' }).status === 0
if (!BASH) console.warn('[verify-pages-commands] no bash with openssl: skipped the macOS and Linux commands')
else if (!JQ) console.warn('[verify-pages-commands] no jq: skipped the macOS and Linux commands that read the evidence file')
/**
 * base64 as macOS has it, as far as these commands go: it reads the file it
 * gets through "<", and stops at a file name (bintrans.c in Apple's text_cmds).
 */
const MAC_BASE64 = `base64() {
  for word in "$@"; do case $word in -*) ;; *) echo "base64: invalid argument $word" >&2; return 64 ;; esac; done
  command base64 "$@"
}
`
const bash = (dir, lines) => type(BASH, ['-s'], MAC_BASE64 + lines, { cwd: dir, env: process.env })

// ─── The page and the PDF, followed ─────────────────────────────────────────

/**
 * Follows `steps` in PowerShell with a block copied wrong, then again with it
 * copied right, then runs `openssl` (the lines from the first that says where
 * openssl is) in a new window on a changed payload. Gives back what the second
 * try printed.
 */
async function followInPowershell(exe, files, steps, openssl) {
  const wrong = files['link0-payload.b64'].replace(/^.{20}/, (start) => start.toLowerCase())
  const dir = folder({ ...files, 'link0-payload.b64': wrong })
  const first = await powershell(exe, dir, steps)
  expect(first).toContain('Verification failure')
  expect(first).not.toContain('Verified OK')

  // "Copy the base64 blocks again in full and retry": the first try's files are still there.
  writeFileSync(join(dir, 'link0-payload.b64'), files['link0-payload.b64'])
  const retry = await powershell(exe, dir, steps)
  expect(retry).toContain('Verified OK')

  changeOneCharacter(dir)
  const changed = await powershell(exe, dir, openssl)
  expect(changed).toContain('Verification failure')
  expect(changed).not.toContain('Verified OK')
  return retry
}

describe.each(POWERSHELLS)('the Windows commands in %s', (_name, exe) => {
  it.concurrent('the page, with the PDF: a block copied wrong fails, the retry passes, and a changed character fails', async () => {
    const printed = await followInPowershell(exe, pdfBlocks(), `${windowsSteps}\n${chainStep}`, fromStep(4, windowsSteps))
    expect(printed).toContain(`= ${sha256(PAYLOAD)}`)
  }, TIMEOUT)

  it.concurrent("the PDF's own commands do the same without the page, and print the photo's SHA-256", async () => {
    const openssl = pdfWindowsSteps.slice(pdfWindowsSteps.indexOf('$git = '))
    const printed = await followInPowershell(exe, { ...pdfBlocks(), ...copiedPhoto() }, pdfWindowsSteps, openssl)
    expect(printed.replace(/ /g, '')).toContain(sha256(PHOTO))
  }, TIMEOUT)

  it.concurrent('the evidence file: "In PowerShell", then steps 3 and 4 under "On Windows" and step 5', async () => {
    const dir = folder({ 'evidence.json': evidenceFile })
    const printed = await powershell(exe, dir, [windowsFile, fromStep(3, windowsSteps), chainStep].join('\n'))
    expect(printed).toContain('Verified OK')
    expect(printed).toContain(`= ${sha256(PAYLOAD)}`)
    changeOneCharacter(dir)
    expect(await powershell(exe, dir, fromStep(4, windowsSteps))).toContain('Verification failure')
  }, TIMEOUT)

  it.concurrent('the photo step gives the photo in the evidence file, its SHA-256 and where it is signed', async () => {
    const dir = folder({ 'evidence.json': evidenceFile })
    const printed = await powershell(exe, dir, windowsPhoto)
    expect(readFileSync(join(dir, 'photo1.jpg')).equals(PHOTO)).toBe(true)
    expect(printed.replace(/ /g, '')).toContain(sha256(PHOTO))
    expect(printed).toContain('sign_photo_sha256')
  }, TIMEOUT)

  it.concurrent("finds openssl where Git goes without administrator rights, when it isn't in Program Files", async () => {
    // The page's lines before the openssl command, on a PC with no Git in Program Files.
    const setUp = fromStep(4, windowsSteps).split('\nopenssl ')[0].replaceAll('C:\\Program Files\\Git', join(scratch, 'no-git-here'))
    expect(setUp).toContain('no-git-here')
    const printed = await powershell(exe, folder({}), `${setUp}\n(Get-Alias openssl).Definition`, { LOCALAPPDATA: 'C:\\Someone\\AppData\\Local' })
    expect(printed.trim()).toBe('C:\\Someone\\AppData\\Local\\Programs\\Git\\usr\\bin\\openssl.exe')
  }, TIMEOUT)
})

describe.skipIf(!BASH)("the macOS and Linux commands in bash, with macOS's rule for base64", () => {
  /** Saved on a Mac or on Linux, where lines end in LF. */
  const withLf = (files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(/\r\n/g, '\n')]))

  it.concurrent("the PDF's own commands: Verified OK, and the photo's SHA-256", async () => {
    const printed = await bash(folder(withLf({ ...pdfBlocks(), ...copiedPhoto() })), pdfSteps)
    expect(printed).toContain('Verified OK')
    expect(printed).toContain(`= ${sha256(PHOTO)}`)
  }, TIMEOUT)

  it.concurrent('the page, with the PDF: Verified OK, the chain value, and a changed character fails', async () => {
    const dir = folder(withLf(pdfBlocks()))
    const printed = await bash(dir, `${unixSteps}\n${chainStep}`)
    expect(printed).toContain('Verified OK')
    expect(printed).toContain(`= ${sha256(PAYLOAD)}`)
    changeOneCharacter(dir)
    const changed = await bash(dir, fromStep(4, unixSteps))
    expect(changed).toContain('Verification failure')
    expect(changed).not.toContain('Verified OK')
  }, TIMEOUT)

  it.skipIf(!JQ).concurrent('the evidence file: steps 3 to 5, and the photo step', async () => {
    const dir = folder({ 'evidence.json': evidenceFile })
    const printed = await bash(dir, [unixFile, fromStep(3, unixSteps), chainStep, unixPhoto].join('\n'))
    expect(printed).toContain('Verified OK')
    expect(printed).toContain(`= ${sha256(PAYLOAD)}`)
    expect(printed).toContain(`= ${sha256(PHOTO)}`)
    expect(printed).toContain('"sign_photo_sha256"')
  }, TIMEOUT)
})
