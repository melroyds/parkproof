// The smoke test: the live app opens on a phone, the new privacy wording is
// live, and a sign photo goes all the way to an answer. If this fails,
// nothing else in the suite will mean much.
import { test, expect, photos, VERDICT } from '../support/test'

test('[L1][L2] the welcome screen opens, and the privacy policy has the account deletion sentence', async ({ app, page }) => {
  // L1: a first visit lands on the welcome screen.
  expect(await app.open()).toBe('welcome')
  await expect(app.welcome).toBeVisible()

  // L2: Settings, Open privacy policy, the sentence under Your rights that only the new version has.
  await app.openPrivacyPolicy()
  await expect(app.heading('privacy.rightsHeader')).toBeVisible()
  await expect(page.getByText(/^When you delete your account, we keep its random ID/)).toBeVisible()
})

// No plan id: L4 itself is checked in fixes.android.spec.ts, with Chrome's install offer made.
test('Check a parking sign opens the scanner with no install card, and a library photo reaches the answer', async ({ app, ai }) => {
  await app.open()

  // The scanner from the welcome screen's "Check a parking sign", with nothing floating over it.
  await app.openScanner()
  await expect(app.text('installPrompt.available')).toHaveCount(0)

  // The real stacked sign from the repo, read once by the live AI and replayed after that.
  const outcome = await app.scanSign(photos.parkingSign, { recording: 'parking-sign' })
  expect(outcome).toBe('result')
  // Any of the answer card's headlines: the recorded read's first side is a weekend permit zone, so its
  // replay names that condition ("Permit holders only"); a live read at another time may say something else.
  const answer = await app.answer()
  expect(answer.verdict).toMatch(VERDICT)
  expect(ai.calls.map((call) => call.kind)).toEqual(['sign-translate'])
})
