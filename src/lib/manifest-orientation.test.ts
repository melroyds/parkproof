// @vitest-environment node
//
// The web app manifest's orientation (VitePWA's manifest in vite.config.ts).
// Chrome on Android applies it to the installed app, and 'portrait' kept a
// phone in a landscape cradle or a fixed landscape mount out of ParkProof
// (audit RESP-03, WCAG 1.3.4 Orientation). Nothing needs portrait: the
// audit checked every screen in landscape in all 9 languages. 'any' lets
// the app turn with the phone. iPhone home-screen apps ignore the field,
// and the iPhone splash images in index.html are portrait images, so their
// media queries stay as they are.
import { describe, expect, it } from 'vitest'

interface Fs {
  readFileSync: (p: URL, enc: 'utf8') => string
}
// node:fs through a dynamic import, so the browser tsconfig needs no Node types.
const fs = (await import('node:fs' as string)) as Fs

const ROOT = new URL('../../', import.meta.url)
const text = (path: string): string => fs.readFileSync(new URL(path, ROOT), 'utf8')

/** The manifest block of vite.config.ts, up to its icons. */
function manifestBlock(): string {
  const config = text('vite.config.ts')
  const start = config.indexOf('manifest: {')
  expect(start, 'vite.config.ts has a manifest block').toBeGreaterThan(-1)
  return config.slice(start, config.indexOf('icons:', start))
}

describe('the installed app turns with the phone', () => {
  it("the manifest's orientation is 'any'", () => {
    const orientations = [...manifestBlock().matchAll(/^\s*orientation:\s*'([\w-]+)'/gm)].map((m) => m[1])
    expect(orientations).toEqual(['any'])
  })

  it('no lock to portrait or landscape anywhere in the manifest', () => {
    expect(manifestBlock()).not.toMatch(/orientation:\s*'(?:portrait|landscape)[\w-]*'/)
  })

  it("the iPhone splash images keep their portrait media queries (they are portrait images; iPhone ignores the manifest's orientation)", () => {
    const splashes = [...text('index.html').matchAll(/<link rel="apple-touch-startup-image" media="([^"]+)"/g)].map((m) => m[1])
    expect(splashes.length).toBeGreaterThan(0)
    for (const media of splashes) expect(media).toContain('(orientation: portrait)')
  })
})
