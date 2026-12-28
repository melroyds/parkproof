// @vitest-environment node
//
// The app icons ship from public/, and they have to be in git: they were
// once gitignored and made on one machine only, so deploys from a fresh
// clone (10 Nov 2026 on) shipped none. Every icon URL then fell through to
// index.html (HTML with a 200), Chrome found no usable icon and made no
// install offer, reminders lost their icon, and the iPhone Home Screen got
// a screenshot. CI runs on a fresh checkout, so this fails there when a
// file is missing. pwa-assets.config.ts says how to remake them.
import { describe, expect, it } from 'vitest'

interface Fs {
  readFileSync: { (p: URL, enc: 'utf8'): string; (p: URL): Uint8Array }
  existsSync: (p: URL) => boolean
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const ROOT = new URL('../../', import.meta.url)
const PUBLIC = new URL('public/', ROOT)

const text = (path: string): string => fs.readFileSync(new URL(path, ROOT), 'utf8')
const bytes = (name: string): Uint8Array => fs.readFileSync(new URL(name, PUBLIC))

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Width and height from a PNG's IHDR, or null when it isn't a PNG. */
function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || PNG_SIGNATURE.some((v, i) => b[i] !== v)) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** The PNG icons, with the size their name and the manifest promise. */
const PNG_ICONS: [string, number][] = [
  ['pwa-64x64.png', 64],
  ['pwa-192x192.png', 192],
  ['pwa-512x512.png', 512],
  ['maskable-icon-512x512.png', 512],
  ['apple-touch-icon-180x180.png', 180],
]

describe('app icons', () => {
  it.each(PNG_ICONS)('public/%s is a %i px square PNG', (name, size) => {
    expect(fs.existsSync(new URL(name, PUBLIC)), `public/${name} is missing: run npx pwa-assets-generator and commit it`).toBe(true)
    expect(pngSize(bytes(name))).toEqual({ width: size, height: size })
  })

  it('public/favicon.ico is an icon file', () => {
    expect(fs.existsSync(new URL('favicon.ico', PUBLIC)), 'public/favicon.ico is missing').toBe(true)
    const b = bytes('favicon.ico')
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
    // ICONDIR: reserved 0, type 1 (icon), at least one image.
    expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0, 1])
    expect(view.getUint16(4, true)).toBeGreaterThan(0)
  })

  it('the manifest names only icons that are in public/, one of them at least 192 px', () => {
    const config = text('vite.config.ts')
    const manifest = config.slice(config.indexOf('manifest: {'))
    const icons = [...manifest.matchAll(/src:\s*'\/app\/([\w.-]+)'/g)].map((m) => m[1])
    expect(icons.length).toBeGreaterThan(0)
    for (const name of icons) expect(fs.existsSync(new URL(name, PUBLIC)), `manifest icon ${name}`).toBe(true)
    // Chrome's install check needs a usable icon of at least 144 px.
    expect(icons.some((name) => (pngSize(bytes(name))?.width ?? 0) >= 192)).toBe(true)
  })

  // The precache names no file any more: it takes these by its glob, less
  // what the app never shows (design audit PERF-04; src/lib/precache-rules.test.ts
  // checks every icon here is precached, and the favicon and touch icon are
  // no longer listed twice in includeAssets).
  it('the files index.html and the reminders name are in public/', () => {
    const html = [...text('index.html').matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="\/([\w.-]+)"/g)].map((m) => m[1])
    const reminders = [...text('src/service-worker.ts').matchAll(/(?:icon|badge):\s*'([\w.-]+\.png)'/g)].map((m) => m[1])
    expect(html).toEqual(expect.arrayContaining(['favicon.ico', 'apple-touch-icon-180x180.png']))
    expect(reminders.length).toBeGreaterThan(0)
    for (const name of [...html, ...reminders]) {
      expect(fs.existsSync(new URL(name, PUBLIC)), `${name} is named but not in public/`).toBe(true)
    }
  })
})
