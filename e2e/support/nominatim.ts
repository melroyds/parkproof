// OpenStreetMap's Nominatim, answered from e2e/recordings/nominatim. The app
// looks up the address of every GPS fix (src/lib/geocode.ts) and of every
// typed address. A lookup with a saved answer is answered from its file in
// every mode, so the suite never leans on a free public service. One with
// none goes the way an AI call does (support/ai-router.ts): in replay it is
// a problem and is stopped, never sent; in record mode it goes to Nominatim
// once and is saved; in live mode it goes to Nominatim and nothing is saved.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Route } from '@playwright/test'
import type { E2EMode } from './env'
import type { Problems } from './safety'

const HOST = 'nominatim.openstreetmap.org'

interface SavedLookup {
  url: string
  recorded_at: string
  status: number
  body: string
}

export interface NominatimCall {
  url: string
  /** recording: from its file. recorded: asked and saved (record). live: asked, not saved (live). blocked: no file in replay, stopped. */
  source: 'recording' | 'recorded' | 'live' | 'blocked'
}

/** A lookup's file: the path and its query, sorted, hashed. */
export function lookupKey(url: URL): string {
  const params = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
  const canonical = `${url.pathname}?${new URLSearchParams(params).toString()}`
  const kind = url.pathname.replace(/^\/+/, '').replace(/[^a-z0-9]+/gi, '-') || 'root'
  return `${kind}-${createHash('sha256').update(canonical).digest('hex').slice(0, 16)}`
}

export class NominatimMock {
  readonly calls: NominatimCall[] = []
  private readonly mode: E2EMode
  private readonly dir: string
  private readonly problems: Problems

  constructor(mode: E2EMode, recordingsDir: string, problems: Problems) {
    this.mode = mode
    this.dir = recordingsDir
    this.problems = problems
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route(
      (url) => url.hostname === HOST,
      (route) => this.handle(route),
    )
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors() })
    }
    const url = new URL(request.url())
    const file = path.join(this.dir, 'nominatim', `${lookupKey(url)}.json`)
    try {
      if (existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as SavedLookup
        this.calls.push({ url: url.href, source: 'recording' })
        return await route.fulfill({
          status: saved.status,
          contentType: 'application/json; charset=utf-8',
          headers: cors(),
          body: saved.body,
        })
      }
      if (this.mode === 'replay') {
        this.calls.push({ url: url.href, source: 'blocked' })
        this.problems.add(
          `No saved Nominatim lookup for ${url.href} (${relative(file)}). Make it once with ` +
            `"npm run e2e:record -- <this spec>", which asks OpenStreetMap once and saves the answer. The lookup was stopped.`,
        )
        return await route.abort('blockedbyclient')
      }
      // Record mode asks Nominatim once and keeps the answer; live mode only passes it on.
      const response = await route.fetch({ timeout: 20_000 })
      const body = await response.text()
      if (this.mode === 'record' && response.ok()) {
        const saved: SavedLookup = { url: url.href, recorded_at: new Date().toISOString(), status: response.status(), body }
        mkdirSync(path.dirname(file), { recursive: true })
        const temp = `${file}.${process.pid}.tmp`
        writeFileSync(temp, JSON.stringify(saved, null, 2) + '\n')
        renameSync(temp, file)
      }
      this.calls.push({ url: url.href, source: this.mode === 'record' ? 'recorded' : 'live' })
      return await route.fulfill({ response, body })
    } catch (err) {
      this.problems.add(`The Nominatim mock failed on ${url.href}: ${(err as Error).message}`)
      return route.abort('failed').catch(() => {})
    }
  }
}

function relative(file: string): string {
  return path.relative(process.cwd(), file).split(path.sep).join('/')
}

function cors(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,OPTIONS',
    'access-control-allow-headers': 'accept,content-type',
  }
}
