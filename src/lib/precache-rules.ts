/**
 * What the service worker precaches (vite.config.ts, VitePWA's
 * injectManifest): the files a phone downloads once, so ParkProof opens and
 * works with no connection. Pure, for the build config and its tests.
 *
 * The design audit (PERF-04) found 565 KiB of it the app never shows or
 * runs, competing with the first sign photo's upload on a weak connection
 * and costing metered data.
 */

/**
 * The built files the precache takes: the app's code, styles, page, images
 * and icons, and the eight language files (src/lib/i18n.ts), so switching
 * language works with no connection once the app is saved on the phone.
 */
export const PRECACHE_GLOB_PATTERNS = ['**/*.{js,css,html,svg,png,ico,woff2,json}']

/**
 * Files from public/ the app never shows, left out of the precache. They
 * still ship, for whatever links to them.
 * - og-image.png: the picture a shared link's preview shows (index.html's
 *   og:image and twitter:image). Social sites fetch it; the app never does.
 * - splash/: the iPhone startup images (index.html's
 *   apple-touch-startup-image links). iOS fetches the one for its screen
 *   from the network when the app is added to the Home Screen, and keeps its
 *   own copy. Nothing else uses them.
 * - The SVGs no screen uses: left from earlier designs.
 * Paths are from the built app's folder, where public/ is copied.
 */
export const PRECACHE_IGNORES = [
  'og-image.png',
  'splash/**',
  'cavalcade-pattern.svg',
  'parkproof-icon.svg',
  'parkproof-icon-mono.svg',
  'parkproof-splash.svg',
  'parkproof-wordmark.svg',
  'sage-aurora.svg',
  'sage-rings.svg',
  'icons/**',
]

/** A chunk of the build, as Rolldown describes it in generateBundle, reduced to what the walk reads. */
export interface ChunkInfo {
  fileName: string
  isEntry: boolean
  isDynamicEntry: boolean
  facadeModuleId: string | null
  imports: readonly string[]
  dynamicImports: readonly string[]
}

/** A workday screen or the workday PDF: modules only workday mode loads. */
export const WORKDAY_ENTRY = /\/src\/(?:components\/Workday[A-Za-z]*\.tsx|lib\/pdf-workday\.ts)$/

function isWorkdayEntry(chunk: ChunkInfo): boolean {
  return chunk.isDynamicEntry && chunk.facadeModuleId !== null && WORKDAY_ENTRY.test(chunk.facadeModuleId.replace(/\\/g, '/'))
}

/**
 * The chunks only workday mode can load: what the app can't reach from its
 * entry without loading a workday screen or the workday PDF. Shared code a
 * workday screen also uses stays: the app reaches it some other way. With
 * the flag off (every build but DEPLOY_ALLOW_WORKDAY=1's) nothing asks for
 * these, so the precache leaves them out (design audit PERF-04).
 */
export function chunksOnlyForWorkday(chunks: readonly ChunkInfo[]): string[] {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]))
  const reached = new Set<string>()
  const queue = chunks.filter((c) => c.isEntry).map((c) => c.fileName)
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (reached.has(file)) continue
    reached.add(file)
    const chunk = byFile.get(file)
    if (!chunk) continue
    queue.push(...chunk.imports)
    for (const lazy of chunk.dynamicImports) {
      const target = byFile.get(lazy)
      if (target && !isWorkdayEntry(target)) queue.push(lazy)
    }
  }
  return chunks.filter((c) => !reached.has(c.fileName)).map((c) => c.fileName)
}
