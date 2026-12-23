// ParkProof opened on a weak signal, on the emulated Pixel 7: every request is
// sent and nobody answers. The app saved on the phone has to open anyway. Until
// 23 Dec 2026 it stayed blank, because the page waited for Google's font
// stylesheet (index.html). With no signal at all it did open: that request then
// fails at once.
//
// On the live site this test fails until that fix is deployed. To run it on a
// build of your own, make a production one, because the dev server has no
// service worker: npx vite build --outDir ../pp-build, npx vite preview
// --outDir ../pp-build, then E2E_BASE_URL=http://localhost:4173.
//
// Left for a person: a real phone where the signal is poor.
import { test, expect } from '../support/test'
import { waitForServiceWorker } from '../support/area-fixes'

// No plan id: no step of the plan opens ParkProof on a weak signal.
test('ParkProof opens on a weak signal, when every request is sent and nobody answers', async ({ app, page, context }) => {
  await app.open()
  await waitForServiceWorker(page)

  // Nothing is answered from here on. A route also switches off the browser's
  // own cache, so the fonts are asked for again, as they are a day later.
  await context.route('**/*', () => {})
  const answered = await page.evaluate(() =>
    Promise.race([
      fetch(`/app/not-saved-${Date.now()}`).then(() => true, () => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 1_000)),
    ]),
  )
  expect(answered, 'something the phone has not saved got an answer').toBe(false)

  await page.goto('about:blank')
  // Not 'load', the usual wait: that event still waits for the fonts.
  await page.goto('/app/', { waitUntil: 'commit' })
  await expect(app.welcome).toBeVisible({ timeout: 10_000 })
})
