// Downloads: the evidence PDF, the evidence file, calendar (.ics) files and
// the account export. Each is saved under the test's own output folder
// (e2e/results/artifacts/...), never in the user's Downloads.
import { readFileSync } from 'node:fs'
import { test, type Page } from '@playwright/test'

export interface SavedDownload {
  /** Where the file was saved. */
  path: string
  /** The name the app gave it (parkproof-evidence-1a2b3c4d.json). */
  name: string
  bytes(): Buffer
  text(): string
  json<T = unknown>(): T
}

/**
 * Run `trigger` (the tap that starts the download) and save what it
 * downloads. The download must start within `timeout` ms of the tap.
 *
 *   const file = await download(page, () => app.button('record.exportPdf').click())
 *   expect(file.name).toMatch(/\.pdf$/)
 */
export async function download(
  page: Page,
  trigger: () => Promise<unknown>,
  options: { timeout?: number } = {},
): Promise<SavedDownload> {
  const [started] = await Promise.all([
    page.waitForEvent('download', { timeout: options.timeout ?? 30_000 }),
    trigger(),
  ])
  const name = started.suggestedFilename()
  const failure = await started.failure()
  if (failure) throw new Error(`Download of ${name} failed: ${failure}`)
  const file = test.info().outputPath('downloads', name)
  await started.saveAs(file)
  return {
    path: file,
    name,
    bytes: () => readFileSync(file),
    text: () => readFileSync(file, 'utf8'),
    json: <T>() => JSON.parse(readFileSync(file, 'utf8')) as T,
  }
}
