// @vitest-environment node
//
// What the service worker precaches: every phone downloads it once, so the
// app opens with no connection (design audit PERF-04, which found 565 KiB of
// it the app never shows or runs, competing with the first sign photo's
// upload on a weak connection and costing metered data).
// - From public/, only what the app shows or uses: index.html's icons, the
//   manifest's, the reminders' and the images the screens draw. Left out:
//   the link-preview image (og-image.png), the iPhone startup images (iOS
//   fetches its own from the network when the app is added to the Home
//   Screen) and SVGs nothing uses. workbox-build, which makes the real
//   precache, applies the rules here to public/ itself.
// - Every language file (src/lib/i18n.ts), so switching language works with
//   no connection once the app is saved on the phone. The build minifies them.
// - Nothing twice: VitePWA's includeAssets adds what it names on top of the
//   glob, which already had the favicon and the touch icon.
// - Workday mode's chunks while the flag is off: found by walking the
//   build's chunks from the app's entry without entering a workday screen.
// - jsPDF's html2canvas, canvg and DOMPurify, which it loads only for html()
//   and addSvgAsImage(): ParkProof calls neither, so vite.config.ts points
//   the three at a stub and the build leaves them out.
import { describe, expect, it } from 'vitest'
import { PRECACHE_GLOB_PATTERNS, PRECACHE_IGNORES, WORKDAY_ENTRY, chunksOnlyForWorkday, type ChunkInfo } from './precache-rules'
import leftOut from './jspdf-optional-stub'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
  mkdtempSync: (prefix: string) => string
  mkdirSync: (p: string) => void
  writeFileSync: (p: string, data: string) => void
  rmSync: (p: string, options: { recursive: boolean; force: boolean }) => void
}
interface Manifest {
  manifestEntries: { url: string }[]
}
// node:fs and workbox-build through dynamic imports, so the browser tsconfig needs no types for them.
const fs = (await import('node:fs' as string)) as Fs
const { fileURLToPath } = (await import('node:url' as string)) as { fileURLToPath: (u: URL) => string }
const { join } = (await import('node:path' as string)) as { join: (...parts: string[]) => string }
const { tmpdir } = (await import('node:os' as string)) as { tmpdir: () => string }
const { getManifest } = (await import('workbox-build' as string)) as {
  getManifest: (options: { globDirectory: string; globPatterns: string[]; globIgnores?: string[] }) => Promise<Manifest>
}

const ROOT = new URL('../../', import.meta.url)
const PUBLIC = fileURLToPath(new URL('public/', ROOT))
const text = (path: string): string => fs.readFileSync(new URL(path, ROOT), 'utf8')
/** Code without its comments, so a comment naming something isn't the code doing it. */
const codeOnly = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** The public/ files the precache takes, as workbox-build works it out. */
async function precachedFromPublic(globIgnores: string[] = PRECACHE_IGNORES): Promise<string[]> {
  const { manifestEntries } = await getManifest({ globDirectory: PUBLIC, globPatterns: PRECACHE_GLOB_PATTERNS, globIgnores })
  return manifestEntries.map((e) => e.url).sort()
}

// The app's own source, as text: every file in src but the tests, their
// helpers, and the two modules of this build's own (the rules here, which
// name what they leave out, and the stub, which names what it stands in for).
const SOURCES = import.meta.glob<string>(
  [
    '../**/*.{ts,tsx}',
    '!../**/*.test.{ts,tsx}',
    '!../**/test-support/**',
    '!./precache-rules.ts',
    '!./jspdf-optional-stub.ts',
  ],
  { eager: true, query: '?raw', import: 'default' },
)

/** The public/ files the app itself shows or uses: index.html's icons, the manifest's, the reminders' and the screens'. */
function usedByApp(): Set<string> {
  const used = new Set<string>()
  const html = text('index.html')
  for (const m of html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="\/([\w./-]+)"/g)) used.add(m[1])
  const manifest = text('vite.config.ts').slice(text('vite.config.ts').indexOf('manifest: {'))
  for (const m of manifest.matchAll(/src:\s*'\/app\/([\w./-]+)'/g)) used.add(m[1])
  for (const m of text('src/service-worker.ts').matchAll(/(?:icon|badge):\s*'([\w./-]+)'/g)) used.add(m[1])
  for (const src of Object.values(SOURCES)) {
    for (const m of src.matchAll(/\$\{import\.meta\.env\.BASE_URL\}([\w./-]+\.(?:svg|png|ico|woff2))/g)) used.add(m[1])
  }
  return used
}

/** Where index.html names a file only for something other than the app: a link preview's picture, an iPhone startup image. */
function namedOnlyForOthers(file: string): boolean {
  const html = text('index.html')
  const lines = html.split(/\r?\n/).filter((line) => line.includes(file))
  return lines.length > 0 && lines.every((l) => /property="og:image"|name="twitter:image"|rel="apple-touch-startup-image"/.test(l))
}

describe('the precache takes from public/ what the app shows or uses', () => {
  it('every public/ file it takes is one the app uses', async () => {
    const used = usedByApp()
    const precached = await precachedFromPublic()
    expect(precached.length).toBeGreaterThan(5)
    expect(precached.filter((file) => !used.has(file))).toEqual([])
  })

  it('it leaves out nothing the app uses', async () => {
    const all = await precachedFromPublic([])
    const precached = new Set(await precachedFromPublic())
    const used = usedByApp()
    expect(used.size).toBeGreaterThan(5)
    expect([...used].filter((file) => all.includes(file) && !precached.has(file))).toEqual([])
  })

  it('it leaves out the link-preview image and the iPhone startup images, which only others fetch', async () => {
    const precached = await precachedFromPublic()
    expect(precached).not.toContain('og-image.png')
    expect(precached.filter((file) => file.startsWith('splash/'))).toEqual([])
    expect(namedOnlyForOthers('og-image.png')).toBe(true)
    const splashes = (await precachedFromPublic([])).filter((file) => file.startsWith('splash/'))
    expect(splashes.length).toBe(12)
    for (const file of splashes) expect(namedOnlyForOthers(file), file).toBe(true)
  })

  it('what it leaves out, nothing in the app uses: each is unnamed, or named only for a link preview or an iPhone startup image', async () => {
    const all = await precachedFromPublic([])
    const precached = new Set(await precachedFromPublic())
    const leftOutFiles = all.filter((file) => !precached.has(file))
    expect(leftOutFiles.length).toBeGreaterThan(12)
    const appCode = [...Object.values(SOURCES), text('src/service-worker.ts'), codeOnly(text('vite.config.ts'))].join('\n')
    for (const file of leftOutFiles) {
      const name = file.split('/').pop() as string
      expect(appCode.includes(name), `${file} is named in the app's code`).toBe(false)
      if (text('index.html').includes(name)) expect(namedOnlyForOthers(file), file).toBe(true)
    }
  })

  it('every rule leaves something out: no rule for a file that has gone', async () => {
    const all = await precachedFromPublic([])
    for (const rule of PRECACHE_IGNORES) {
      const withoutIt = await precachedFromPublic(PRECACHE_IGNORES.filter((r) => r !== rule))
      const withIt = await precachedFromPublic()
      expect(withoutIt.length, rule).toBeGreaterThan(withIt.length)
      expect(all.length).toBeGreaterThanOrEqual(withoutIt.length)
    }
  })

  it('it takes every language file, so switching works with no connection once the app is saved', async () => {
    // A built app's folder, as the language files come out of the build: assets/<code>-<hash>.json.
    const dir = fs.mkdtempSync(join(tmpdir(), 'pp-precache-'))
    try {
      fs.mkdirSync(join(dir, 'assets'))
      const built = ['assets/index-Ab1.js', 'assets/hi-DHR5hpMd.json', 'assets/zh-CN-yigjLX4a.json', 'assets/pa-Buh9ffD_.json']
      for (const file of built) fs.writeFileSync(join(dir, file), '{}')
      const { manifestEntries } = await getManifest({ globDirectory: dir, globPatterns: PRECACHE_GLOB_PATTERNS, globIgnores: PRECACHE_IGNORES })
      expect(manifestEntries.map((e) => e.url).sort()).toEqual([...built].sort())
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('the build minifies the language files: the sources are indented, and CRLF on a Windows checkout', () => {
    const code = codeOnly(text('vite.config.ts'))
    expect(code).toMatch(/^\s+minifyJsonAssets\(\),$/m)
    expect(code).toMatch(/if \(file\.type !== 'asset' \|\| !file\.fileName\.endsWith\('\.json'\)\) continue/)
    expect(code).toMatch(/file\.source = JSON\.stringify\(JSON\.parse\(text\)\)/)
  })

  it('nothing twice: vite.config.ts names no includeAssets, which VitePWA adds on top of the glob', () => {
    expect(codeOnly(text('vite.config.ts'))).not.toMatch(/\bincludeAssets\s*:/)
  })

  it('vite.config.ts uses these rules, and the workday chunks found in the build', () => {
    const code = codeOnly(text('vite.config.ts'))
    expect(code).toMatch(/globPatterns:\s*PRECACHE_GLOB_PATTERNS,/)
    expect(code).toMatch(/globIgnores:\s*PRECACHE_IGNORES,/)
    expect(code).toMatch(/manifestTransforms:\s*\[\(entries\) => \(\{ manifest: entries\.filter\(\(entry\) => !workdayOnlyFiles\.has\(entry\.url\)\) \}\)\]/)
    expect(code).toMatch(/for \(const file of chunksOnlyForWorkday\(chunks\)\) workdayOnlyFiles\.add\(file\)/)
    expect(code).toMatch(/workdayOn = workdayFlagFrom\(config\.env\)/)
    expect(code).toMatch(/^\s+workdayChunks\(\),$/m)
  })
})

/** A chunk of a made-up build. */
function chunk(fileName: string, over: Partial<ChunkInfo> = {}): ChunkInfo {
  return { fileName, isEntry: false, isDynamicEntry: false, facadeModuleId: null, imports: [], dynamicImports: [], ...over }
}
const lazy = (fileName: string, module: string, over: Partial<ChunkInfo> = {}) =>
  chunk(fileName, { isDynamicEntry: true, facadeModuleId: `/repo/src/${module}`, ...over })

describe('workday mode chunks', () => {
  const BUILD: ChunkInfo[] = [
    chunk('assets/index.js', {
      isEntry: true,
      facadeModuleId: '/repo/index.html',
      imports: ['assets/shared.js'],
      dynamicImports: ['assets/pdf.js', 'assets/hi.js', 'assets/WorkdayView.js', 'assets/pdf-workday.js'],
    }),
    // The app's own code, a workday screen's too: reached from the entry.
    chunk('assets/shared.js'),
    lazy('assets/pdf.js', 'lib/pdf.ts', { imports: ['assets/pdf-common.js'] }),
    chunk('assets/pdf-common.js'),
    // A language: reached, so precached, and a switch works offline.
    lazy('assets/hi.js', 'locales/hi.json'),
    // A workday screen, and a chunk only it uses.
    lazy('assets/WorkdayView.js', 'components/WorkdayView.tsx', { imports: ['assets/shared.js', 'assets/workday-only.js'] }),
    chunk('assets/workday-only.js'),
    // The workday PDF, which reuses the PDF's own code.
    lazy('assets/pdf-workday.js', 'lib/pdf-workday.ts', { imports: ['assets/pdf-common.js'] }),
  ]

  it('are the workday screens, the workday PDF and what only they use; shared code and every language stay', () => {
    expect(chunksOnlyForWorkday(BUILD).sort()).toEqual(['assets/WorkdayView.js', 'assets/pdf-workday.js', 'assets/workday-only.js'])
  })

  it('a chunk the app reaches another way stays, even when a workday screen imports it too', () => {
    const build = BUILD.map((c) => (c.fileName === 'assets/pdf.js' ? { ...c, imports: [...c.imports, 'assets/workday-only.js'] } : c))
    expect(chunksOnlyForWorkday(build).sort()).toEqual(['assets/WorkdayView.js', 'assets/pdf-workday.js'])
  })

  it('reads a Windows path as well', () => {
    const build = BUILD.map((c) =>
      c.facadeModuleId?.endsWith('WorkdayView.tsx') ? { ...c, facadeModuleId: 'C:\\repo\\src\\components\\WorkdayView.tsx' } : c,
    )
    expect(chunksOnlyForWorkday(build)).toContain('assets/WorkdayView.js')
  })

  it('a workday module the app imports statically is no entry of its own, so it stays', () => {
    expect(WORKDAY_ENTRY.test('/repo/src/components/WorkdayCard.tsx')).toBe(true)
    const build = [chunk('assets/index.js', { isEntry: true, imports: ['assets/card.js'] }), chunk('assets/card.js', { facadeModuleId: '/repo/src/components/WorkdayCard.tsx' })]
    expect(chunksOnlyForWorkday(build)).toEqual([])
  })

  it('names only the workday screens and the workday PDF', () => {
    for (const id of ['/r/src/components/WorkdayStart.tsx', '/r/src/components/WorkdayView.tsx', '/r/src/lib/pdf-workday.ts']) {
      expect(WORKDAY_ENTRY.test(id), id).toBe(true)
    }
    for (const id of ['/r/src/lib/workday.ts', '/r/src/lib/workday-flag.ts', '/r/src/components/SessionDetail.tsx', '/r/src/lib/pdf.ts']) {
      expect(WORKDAY_ENTRY.test(id), id).toBe(false)
    }
  })
})

describe("jsPDF's html2canvas, canvg and DOMPurify are left out", () => {
  it('the app never calls doc.html() or doc.addSvgAsImage(), nor imports the three', () => {
    const offenders: string[] = []
    for (const [file, src] of Object.entries(SOURCES)) {
      const code = codeOnly(src)
      if (/\.html\s*\(/.test(code)) offenders.push(`${file}: .html(`)
      if (/addSvgAsImage/.test(code)) offenders.push(`${file}: addSvgAsImage`)
      if (/['"](?:html2canvas|canvg|dompurify)['"]/.test(code)) offenders.push(`${file}: imports one`)
    }
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100)
    expect(offenders).toEqual([])
  })

  it('jsPDF loads them only for html() and addSvgAsImage(): a jsPDF upgrade that uses them elsewhere fails here', () => {
    const jspdf = fs.readFileSync(new URL('node_modules/jspdf/dist/jspdf.es.js', ROOT), 'utf8')
    // One import site each, inside its loader.
    for (const lib of ['html2canvas', 'dompurify', 'canvg']) {
      expect(jspdf.split(`import('${lib}')`).length - 1, lib).toBe(1)
    }
    // Each loader: its definition, then calls from html()'s worker (toCanvas, toContext2d, from) or addSvgAsImage alone.
    const count = (s: string) => jspdf.split(s).length - 1
    expect(count('loadHtml2Canvas')).toBe(3)
    expect(count('loadDomPurify')).toBe(2)
    expect(count('loadCanvg')).toBe(2)
    expect(jspdf.indexOf('return loadCanvg().then')).toBeGreaterThan(jspdf.indexOf('jsPDFAPI.addSvgAsImage = function'))
  })

  it('vite.config.ts points exactly those three at the stub', () => {
    const code = codeOnly(text('vite.config.ts'))
    expect(code).toMatch(/find: \/\^\(\?:html2canvas\|canvg\|dompurify\)\$\/,/)
    expect(code).toMatch(/replacement: fileURLToPath\(new URL\('\.\/src\/lib\/jspdf-optional-stub\.ts', import\.meta\.url\)\),/)
  })

  it('the stub says why, should anything ever call it', () => {
    expect(() => leftOut()).toThrow(/leaves out what jsPDF needs/)
    expect(() => leftOut.fromString()).toThrow(/leaves out what jsPDF needs/)
    expect(() => leftOut.sanitize()).toThrow(/leaves out what jsPDF needs/)
  })
})
