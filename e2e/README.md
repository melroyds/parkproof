# ParkProof end-to-end tests

Playwright tests that drive the **live site**, <https://www.parkproof.com.au/app/>, in emulated phones and a desktop browser, the way the manual test plan (the "test week" page) does by hand. Each test's title starts with the plan step ids it covers, in square brackets: `[L1][L2] the welcome screen opens...`. The JSON report keeps the titles, so results map back to the plan. Two title ids aren't from the plan. `[back]` is on the phone's back button tests (`back-nav.android.spec.ts`). Most of them also carry the plan's BK ids; the one that checks back on Home still leaves ParkProof covers no plan step on its own. `[offline]` is on the reminders tapped with no connection (`offline.android.spec.ts`). `[a11y]` is on the design audit's checks that need a real browser's layout (`a11y.android.spec.ts`). `[check]` is on the evidence file check that /verify's first section opens (`check.desktop.spec.ts`, design audit F31): it passes on a dev server too, where the file's own key alias says to expect a development-key result, and its /verify test is skipped where no /verify page is served. The smoke test's sign read has no id: it covers no plan step on its own.

It runs against production on purpose: that's where the deploy, CloudFront, the signing key and the service worker are real. The price of that is a set of safety rules (below) that every spec follows and the harness enforces.

## Running it

From the repo root, in a clone or worktree outside Dropbox (Dropbox locks files Playwright writes, see the main CLAUDE.md):

```bash
npm run e2e                                   # everything, AI answers replayed from e2e/recordings
npm run e2e -- specs/smoke.android.spec.ts    # one file (any part of the path works as a filter)
npm run e2e -- -g "\[F7\]"                    # tests whose title has [F7]
npm run e2e -- --project=iphone               # one device
npm run e2e:record -- specs/new.spec.ts       # make the recordings a new spec needs (costs money, see below)
npm run e2e:live                              # every AI call goes to the live AI (costs money every run)
npm run e2e:fixtures                          # re-make the synthetic photos in e2e/fixtures
npx playwright show-report e2e/results/html   # the last run's report
```

Results: `e2e/results/results.json` (machine-readable), `e2e/results/html` (the report), and `e2e/results/artifacts` (a trace, video and screenshot for each failed test, and every file a test downloaded). All of `e2e/results/` is git-ignored.

Two runs at once need a results folder each: Playwright empties the artifacts folder when a run starts (deleting the other run's downloads and traces mid-test), and each run rewrites the reports. Give the second run its own with `E2E_RESULTS_DIR` (it holds the same `results.json`, `html/` and `artifacts/`):

```bash
E2E_RESULTS_DIR=../e2e-run-2 npm run e2e -- specs/field-k.android.spec.ts
```

In Windows cmd, `set E2E_RESULTS_DIR=..\e2e-run-2` first. The two runs still share the server's signing limit (below), so they take longer.

Other settings: `E2E_BASE_URL` points the suite at another copy of the site (`E2E_BASE_URL=http://localhost:5173` for `npm run dev`; dev mode signs with a throwaway key, so the evidence checks fail there by design). The dev server has no service worker, so `offline.android.spec.ts` needs a production build: `npx vite build --outDir ../pp-build`, then `npx vite preview --outDir ../pp-build`, then `E2E_BASE_URL=http://localhost:4173` for the suite. `E2E_RECORDINGS_DIR` reads and writes recordings somewhere else (for a dry run with hand-made answers).

Browsers: Playwright's own Chromium only (build 1223, already in the ms-playwright cache). Never an installed Chrome, and no WebKit. `@playwright/test` and `playwright` are both pinned to 1.60.0 in `package.json`: bump them together, or Playwright wants another browser build.

On Node 25 and later every run prints `DeprecationWarning: module.register()`. That's Playwright's loader, and harmless.

## Devices

The spec's file name picks the device (`e2e/playwright.config.ts`):

| File name | Project | Emulates |
|---|---|---|
| `*.android.spec.ts` | android | Pixel 7 in Chrome |
| `*.iphone.spec.ts` | iphone | iPhone 15 Pro screen, user agent and touch, in Chromium |
| `*.desktop.spec.ts` | desktop | Desktop Chrome, 1280 x 720 |
| `*.all.spec.ts` | all three | |
| `*.spec.ts` | android | |

Inside a file, `test.use(DEVICES.desktop)` (from `support/test.ts`) switches one `describe` block to another device. Every device stands at Flinders Street Station (`LANDMARK`), with location allowed, in `Australia/Melbourne`, `en-AU`. A test can decline location with `test.use({ permissions: [] })`.

The iphone project runs ParkProof's iPhone code paths (they key off the user agent: the Home Screen hint, the push wording), but it is still Chromium. Safari itself, a Home Screen install and real notifications need the real iPhone.

## Modes, and what a run costs

Reading a sign, reading a notice and drafting an appeal call Claude (Sonnet 4.6) through ParkProof's own API, and every call costs money. The router in `support/ai-router.ts` sits between the app and those routes:

| `E2E_MODE` | Command | AI routes | Cost |
|---|---|---|---|
| `replay` (default) | `npm run e2e` | Answered from `e2e/recordings/<kind>/<name>.json`. A missing recording fails the test and the call is stopped, never sent. | Nothing |
| `record` | `npm run e2e:record` | A recording that exists is replayed. A missing one goes to the live AI once and its answer is saved. | One call per new recording |
| `live` | `npm run e2e:live` | Every call goes to the live AI. Nothing is saved. | Every call, every run |

All three commands go through `e2e/run.mjs`, which sets `E2E_MODE` itself, so an `E2E_MODE` left over in the shell can't turn `npm run e2e` into a paid run. Anything after `--` goes on to Playwright. A failed test gets one retry in replay and none in record or live mode, where a retry would pay for its AI calls again.

Rough cost per call at Sonnet 4.6 prices ($3 per million input tokens, $15 per million output, cached system prompt at a tenth of input):

| Call | Estimate |
|---|---|
| A fresh sign read (vision, adaptive thinking) | about 4 to 7 US cents |
| A re-check (text only) | about 1 to 3 cents |
| A notice read (no thinking, short output) | about 1 to 2 cents |
| An appeal draft (no thinking, up to 4,096 output tokens) | about 3 to 7 cents |

So a live run costs roughly the number of AI calls in it times those figures: the smoke spec makes one sign read (about 5 cents), and the whole suite makes 30 (see A live run, below). AWS's share (Lambda, DynamoDB, API Gateway, KMS signing) is a small fraction of a cent per test. These are estimates: the Anthropic console has the real figures, and the `parkproof-anthropic-usage` alarm and the $25 `parkproof-monthly` budget are the backstops. A replay run costs nothing beyond page loads and signing.

Signing (`/sign-session`) is never replayed: it's cheap, and real KMS signatures are what the evidence checks are about.

### Signing and the server's limit

ParkProof's server signs at most 30 parts a minute from one IP address (`checkRateLimit(event, 'sign', 30)` in `lambda/index.js`, counted per clock minute), and every test on this machine shares the address. A full run signs well over 30 parts in some minutes, so some calls get a 429. That's not a failure: ParkProof keeps the part as "Not signed yet" and signs it on its next sweep, which runs when the phone comes back online or the app comes back on screen, at most once a minute per record. A phone gets those triggers all the time; a test page doesn't. So:

- `app.waitForSignedParts(count)` waits 15 s, then gives the app the "back online" trigger every 15 s (`app.nudgeSigning()`, an `online` event: the app signs on its own), for up to 3 minutes, and extends the test's timeout to match. `app.waitForSignedParts(count, 15_000)` holds the plan's "signed within seconds" to 15 s unless the server refused a signing call meanwhile, which the report then says. `within` counts from when the wait begins, or from a third argument, `since` (`Date.now()` at the tap that added the part).
- Every spec waits for signed parts through it. The I and J specs' `waitUntilSigned(app, count, { within, since })` (`support/area-ij.ts`) is the same wait, with the plan's "signed within 15 s" counted from `since`, the tap that added the part.
- `app.nudgingSigning(promise)` does the same around any other wait that needs a part signed (a `waitForResponse` on `/sign-session`, for example).
- The `signing` fixture watches every browser's signing answers (`support/signing.ts`), and the report gets a `signing` note on any test where the limit held a part back.
- The K and D specs also pace their own signing to 12 a minute per worker (`paceSigning` in `support/area-kd.ts`).

A run that meets the limit takes a minute or two longer; it doesn't fail.

### A live run

`npm run e2e:live` reads every sign, notice and appeal with the live AI, so its words differ from the recordings', and a sign's answer depends on the hour. Check the screen against what the app actually got, `await ai.lastResult('sign-translate')` (or `'read-notice'`, `'draft-appeal'`, `'sign-refresh'`), never against a recording file: it works in every mode (in replay it's the recording, with its times moved as the app saw them). The stacked sign (`parking-sign`) is a permit zone on Saturdays and Sundays, 8 am to 11 pm, only: the recording was made on a Sunday evening, so its replay always has a permit zone gate, and a live read at any other time has none. The G tests tick the gate when the side has one (`passRecordAGates` in `support/area-gh.ts`), the I and J tests do the same in `parkAndSign` (`support/area-ij.ts`), and the one G5 test that needs it is skipped, with the reason, when it isn't there (F10 checks the same thing on a permit zone at all times).

A live run of the whole suite makes 30 AI calls (25 sign reads, 1 re-check, 3 notice reads, 1 appeal draft): about US$1.40 at the rates above. Live and record runs never retry a failed test, so a failing test isn't read twice.

### Recordings

- A recording's key is the **request kind** plus a **name the test gives**: `e2e/recordings/sign-translate/parking-sign.json`. The kinds: `sign-translate` (a fresh read), `sign-refresh` (a re-check, the same route with `prior_rules`), `read-notice`, `draft-appeal`.
- Name it before the call: `ai.use('permit-area-25')` (every kind) or `ai.use('cup', 'read-notice')` (one kind). `app.scanSign(photo, { recording })` names the fresh read for you, and only that: a re-check later in the test needs `ai.use('<name>', 'sign-refresh')`, a notice read `ai.use('<name>', 'read-notice')`. The name stays until it's changed. A call with no name is stopped and fails the test.
- One name per question. Anything that changes the answer needs its own name: another photo, other saved permits, a re-check after a different clarify choice, an appeal with or without a record. The recording keeps a summary of the request (`request`), and a replay whose saved permits, clarify choice or "drafted with a record" differ is stopped with a message saying so.
- Record each name once. To re-record one, delete its file and run `npm run e2e:record` on the spec. Workers never record the same name twice: the second waits for the first's file (a `.lock` beside it, git-ignored).
- Some recordings are shared, so re-recording one changes other specs' answers too: `sign-translate/parking-sign` (the smoke test, the G tests and every I and J test: they expect its side question, its permit zone gate and "can park now"), and `sign-translate/ef-permit-area-25-resident` (F7 to F11, and the second D10 test, which saves the same resident Area 25 permit).
- Replayed sign answers are moved in time. A recording's `until`, `next_transition.when` and every other date-time with an offset move forward by the time since it was recorded (in whole minutes), so "Until 3:15 pm, 2 hours left" stays two hours ahead whenever it is replayed. The answer itself doesn't change: a clearway read on a Sunday still says what it said on Sunday. Notice and appeal answers are printed facts and never move. `ai.shiftTimes = false` turns it off for one test.
- A recorded answer replays the way production gives it: the POST gets 202 and a job id, and the app's first poll of `<route>/status/<job id>` gets the result, so every replayed read goes through the app's polling (`postJsonAndPoll` in `src/lib/api.ts`). A re-check answers its POST at once, as in production. `ai.holdJobs(ms, kind?)` keeps replayed jobs pending for `ms`, as a real read takes seconds (K2 does it to see the reading screen's steps).
- A recorded job error (ERR_NOT_A_NOTICE, ERR_SIGN_UNREADABLE...) replays as a job that fails the same way, so the app shows the same error screen. A 429, a 5xx or a job that ran out of time is never saved.
- Recordings are committed. They hold what the AI said about synthetic photos and one public sign photo, nothing personal. The AI's own text is kept exactly as it came back (it uses em-dashes, which the app's copy rules don't allow in ParkProof's own text: worth knowing for K12).
- Re-making a photo with `npm run e2e:fixtures` changes its bytes. The recordings made from it still replay, but they answered the old photo: delete them and record again if the picture changed in a way that matters.

Nominatim (OpenStreetMap's address lookup) is answered from `e2e/recordings/nominatim/` in every mode, so the suite never leans on a free public service. A lookup with no saved answer goes the way an AI call does: in replay it fails the test and is stopped, never sent; in record mode it goes to OpenStreetMap once and is saved; in live mode it goes to OpenStreetMap and nothing is saved. With the fixed location that's two files: the reverse lookup of the landmark (every GPS fix), and the K tests' search for the Testville notice's place (which finds nothing).

## Safety on production

These are not negotiable. The harness enforces what it can, and fails the test that breaks one.

- **Never sign in or create an account.** Requests to Cognito, its hosted sign-in pages, Google's and Apple's sign-in are blocked and fail the test.
- **Never tap "Did we read this right?" (Yes, looks right / Retake photo) or Send feedback.** `/feedback` and `/user-feedback` are blocked and fail the test. Use the answer screen's own "Scan another sign" instead.
- **Never tap Delete forever.** `/me/delete` is blocked and fails the test.
- **Never enable push, and never book or cancel a push reminder.** Every push route is blocked and fails the test: `/push/subscribe`, `/push/schedule`, `/push/cancel`, `/push/recurring`, `/push/recurring/cancel`, and any other path with `/push/` in it. No test sends one today (a replay run that logged every `/push/` request on 7 Dec 2026 found none): without a push registration ParkProof books nothing. Never run the suite in an installed Chrome.
- **Never grant the browser's notifications permission.** A test whose `permissions` include `notifications`, or a `newDevice` given them, fails before it starts. The "granted" some specs show is only what the page sees (`emulateNotifications` in `support/area-gh.ts`): the browser itself stays denied, so it can never make a push subscription.
- **Two workers at most** (`workers: 2` in the config). Don't raise it: `--workers=N` (or `-j N`) on the command line overrides the config without a word, so the global setup (`support/global-setup.ts`) stops a run that asks for more before any test starts.
- **Nothing real in fixtures**: no real address beyond the Flinders Street landmark, no real plate, person or infringement notice, no secrets. The notice photo is fictional (Testville City Council, TEST ONLY, made-up numbers).
- **Never call the Anthropic API directly.** The site calls the AI; the suite only replays or records what the site got back.

The blocked list is `FORBIDDEN` in `support/safety.ts`. A blocked request never leaves the browser, and the test fails at the end with the reason, the same as a stopped AI call or Nominatim lookup. That holds in a test marked `test.fail()` too: such a problem is never counted as the failure the test expects, so the run goes red.

## Writing a spec

```ts
import { test, expect, photos } from '../support/test'

test('[F12][F13] a clearway sign saves a record', async ({ app, ai }) => {
  await app.open()
  expect(await app.scanSign(photos.clearway, { recording: 'clearway' })).toBe('result')
  await app.saveRecord({ carPhoto: photos.car })
  await app.doneWithReminders()
  await expect(app.activeCard()).toBeVisible()
  expect(ai.calls.map((c) => c.kind)).toEqual(['sign-translate'])
})
```

- Import `test` and `expect` from `support/test.ts`, never from `@playwright/test`: the safety guard, the AI router and the Nominatim mock come with it, installed before the first page opens.
- Start the title with the plan step ids, in square brackets.
- Find things by the words on screen, through their keys in `src/locales/en.json` (`app.button('scanner.fromLibrary')`), never by CSS classes. A renamed key fails at once with its name.
- Every test starts on a fresh device: nothing saved, the welcome screen, no service worker yet. Build what a step needs (a record, a weekly reminder) inside the test.
- Steps that need a real phone, a real sign or a person's eyes stay manual: say which in the spec's comments.

### Fixtures a test can ask for

| Fixture | What it is |
|---|---|
| `app` | The screen helpers below, on the test's page |
| `ai` | The AI router: `ai.use(name, kind?)`, `ai.calls`, `ai.nextCall(kind?)`, `ai.shiftTimes`, `ai.holdJobs(ms, kind?)`, `ai.hasRecording(kind, name)`, and what the app got back in any mode: `await ai.lastResult(kind)` (the latest finished answer), `ai.lastAnswer(kind)` (with `error` for a job that failed), `ai.answers` |
| `guard` | What the safety guard blocked (`guard.blocked`), normally empty |
| `nominatim` | The address lookups this test made (`nominatim.calls`) |
| `problems` | Problems found outside the test's own steps; the test fails with them at the end |
| `signing` | Every `/sign-session` answer the test's browser had (`{ status, at }`); the report notes 429s (see Signing and the server's limit) |
| `newDevice(overrides?)` | Another phone or browser for the plan's "second browser" and "device B" steps: `const b = await newDevice(DEVICES.desktop)` gives `{ context, page, app, ai }`, empty and signed out, with its own guard, router and Nominatim mock, closed at the end. Never use `browser.newContext()` directly: it would have no guard |
| `page`, `context`... | Playwright's own |

### The `app` helpers (`support/app.ts`)

| Helper | Example |
|---|---|
| `open(path?)` returns `'welcome'` or `'home'` | `expect(await app.open()).toBe('welcome')` |
| `button(key, vars?)`, `link`, `heading`, `text` | `await app.button('prefs.addPermit').click()` |
| `tap(key, vars?)` | `await app.tap('common.done')` |
| `t(key, vars?)` | `app.t('result.until', { when: '3:15 pm' })` |
| `back()`, `backButton()` | the screen's own "← Back", "← Home"... |
| `goHome()`, `waitForHome()`, `isHome()` | `await app.goHome()` |
| `openSettings()`, `openPrivacyPolicy()`, `openHistory()`, `openWeeklyReminders()`, `openNoticeLookup()`, `openScanner()` | `await app.openPrivacyPolicy()` (History and Weekly reminders show once there's a record) |
| `choosePhoto(buttonKey, files)`, `choosePhotoWith(locator, files)` return what the input asked for (`{ capture, accept, multiple }`). A camera button (its input has `capture`) gets the photo as one taken now; a library button as an old file from the library. ParkProof records a file more than 2 minutes old as a library photo, even from a camera button | `await app.choosePhoto('scanner.fromLibrary', photos.noSign)` |
| `takePhotoNow(locator, file)` (also exported on its own) | a photo taken now through any button: `await app.takePhotoNow(tile, photos.conditionFront)` |
| `scanSign(photo, { recording, via?, pick?, timeout? })` returns `'result'`, `'clarify'`, `'noReadableSign'` or `'error'` | `await app.scanSign(photos.sign2pThumb, { recording: 'sign-2p-thumb' })` |
| `waitForScanOutcome(timeout?)`, `pickClarifyOption(indexOrLabel)` | `await app.scanSign(photos.parkingSign, { recording: 'parking-sign', pick: 'Right side' })` |
| `verdict()` (the answer card's headline, any of them: `VERDICT`), `answerCard()` (the card, a region named by its headline), `answer()` returns `{ canPark, verdict, state }`: `state` is `go`, `stop`, `unsure` or `condition` (`answerKindOf`), and `canPark` means not "Don't park here", so it is true for a permit zone, an accessible bay or paying too | `expect((await app.answer()).state).toBe('condition')` |
| `saveRecord({ carPhoto? })` (ends on the reminder screen), `doneWithReminders()` | `await app.saveRecord({ carPhoto: photos.car })` |
| `activeCard()`, `openActiveRecord()` | `await app.openActiveRecord()` |
| `waitForSignedParts(count, within?, since?)`, `nudgeSigning()`, `nudgingSigning(promise)`, `checkSignatures()` | `await app.waitForSignedParts(2)` waits up to 3 minutes, nudging ParkProof's signing sweep when the server's limit held a part back |
| `backupPrompt()`, `autoDismissBackupPrompt(on?)` | the one-time "Back up your photos" box is closed with Not now whenever it's in the way; G22a turns that off with `await app.autoDismissBackupPrompt(false)` |
| `guarded(promise)` | `await app.guarded(page.waitForURL(/#share=/))` stops early if the guard or the router reports a problem |

Labels without a helper: `t`, `exactly`, `startsWith` and `containing` from `support/test.ts` turn a key into text or a pattern (`page.getByText(exactly('chain.summary', { count: 2 }))`). A `{{var}}` left out matches any text.

### Downloads and the evidence file

```ts
import { test, expect, download, verifyEvidence, tamperEvidence, verifyEvidenceFile, fetchPublicKey } from '../support/test'

const file = await download(page, () => app.button('evidenceFile.download').click())
expect(file.name).toMatch(/^parkproof-evidence-[0-9a-f]{8}\.json$/)
const report = await verifyEvidence(file.path)            // fetches /parkproof-public-key.pem live
expect(report.problems).toEqual([])
expect(report.links.map((l) => l.signature)).toEqual(['valid', 'valid'])
expect(report.photosChecked).toBe(2)

const pem = await fetchPublicKey()
const broken = verifyEvidenceFile(tamperEvidence(file.path, { payloadOf: '0' }), pem)   // D9
expect(broken.links[0].signature).toBe('invalid')
```

`download(page, trigger)` saves into the test's own folder and returns `{ path, name, bytes(), text(), json() }`. `verifyEvidence` checks, with `node:crypto` and nothing from the app: every link's ECDSA P-256 / SHA-256 DER signature over its exact payload bytes; each addendum's `parent_payload_sha256` against a link one step before it, and its `chain_key_sha256` against the one carried from link 0; every included photo's bytes against its fingerprint, and that fingerprint against the payload that signs it. `tamperEvidence` makes a broken copy: `{ payloadOf: '0' }` changes one character of a link's signed text, `{ signatureOf: '1' }` flips a bit of a signature, `{ photo: 'car' }` changes a photo byte, `{ dropLink: '0' }` leaves a link out. `REPO_PUBLIC_KEY_PEM` is the key in the repo, to compare with the live one.

## The photos (`e2e/fixtures`, from `npm run e2e:fixtures`)

| `photos.` | File | Plan photo |
|---|---|---|
| `parkingSign` | `scripts/screenshots-fixtures/parking-sign.jpg` (a real stacked sign: permit zone weekends, 1/4P left and 2P right weekdays) | |
| `sign2p` | `sign-2p.jpg`: 2P at all times | 1 |
| `sign2pThumb` | `sign-2p-thumb.jpg`: the same, a thumb over the lower third | 2 |
| `noSign` | `no-sign-fence.jpg`: a paling fence and footpath | 3 |
| `permitArea25` | `sign-permit-area-25.jpg`: Permit Zone Area 25 at all times | 4 |
| `clearway` | `sign-clearway.jpg`: Clearway 7-9 AM Mon-Fri | 5 |
| `notice` | `notice-test-only.jpg`: a fictional notice, Testville City Council, TEST ONLY | 6 |
| `notANotice` | `not-a-notice-cup.jpg`: a coffee cup (K1) | |
| `car`, `conditionFront`, `conditionRear`, `conditionLeft`, `conditionRight`, `conditionDetail` | plain car pictures, one per condition angle | |
| (none) | `accessible-bay-sign.jpg`: an accessible bay (P, the access symbol, ONLY, AT ALL TIMES), drawn at run time into the test's own folder by `drawAccessibleBaySign` (`support/area-ef.ts`). Not committed: F16 is the only test that needs it | |

They're rendered from HTML by Playwright's Chromium in `make-fixtures.mjs` (the accessible bay sign the same way, during F16), 900 x 1200 like a phone photo, and pass the app's photo quality check.

## What the suite can't check

Real phones and people still own these, and the plan keeps them manual:

- Installing the app (Chrome's install box, the Home Screen app on iPhone), and anything in Safari itself.
- Notifications arriving, from push or in the tab, with the phone locked or the app closed. Push can't be subscribed in headless Chromium, and the suite must not subscribe anyway.
- Signing in, sync between devices, account export and Delete forever (L7, L10 to L17, J2 to J5, J10 to J12): they need an account, which the suite never makes. (J7 to J9, I've left on the record, are automated.)
- The camera itself, real GPS while walking, a real sign at the kerb, and a person reading a PDF or a calendar import.
- Whether the AI reads a new sign well. Replays only prove the app handles the answer it got; reading quality is the accuracy harness's job (`eval/`).

## Files

```
e2e/
  playwright.config.ts   projects, timeouts, retries, reporters, location, time zone
  run.mjs                sets E2E_MODE for npm run e2e, e2e:record and e2e:live (works in Windows cmd too)
  make-fixtures.mjs      renders the synthetic photos
  specs/                 the tests (the plan session or tab each one covers)
    smoke.android.spec.ts       the live app opens, the privacy sentence, one sign read
    fixes.android.spec.ts       L1 to L6a, BK9, BK10, BK14: the update card, the install card, the app icons, and the Android menu hint (Chrome, Firefox, Edge, Samsung Internet)
    back-nav.android.spec.ts    BK1, BK3 to BK6: the phone's back goes up one screen at a time, a record goes back where it was opened from, screens open at their top and back restores the scroll, back closes the Share and I've left sheets first, and Confirm I've left at the bottom of a record takes it to its top, where its status says it ended, or on a short screen (320 x 460) just far enough down to show that status (and back on Home still leaves ParkProof)
    offline.android.spec.ts     a parking reminder and a weekly one tapped with no connection, with ParkProof closed and open: each opens its screen from the app saved on the phone, and back goes Home
    a11y.android.spec.ts        the storage notice never hides the control keyboard focus is on, on Home and a record, and Escape closes it (design audit, Dec 2026). On the live site it fails until the audit fixes are deployed
    layout.android.spec.ts      [layout]: the design audit's checks that need a real browser's layout (the live dot, no pull to refresh, 16 px fields on a touch screen, Korean and Chinese line breaks, 200% text, Home's rows and History's dates and addresses whole at 195 px and at 200% text in English, Greek and Italian (the review's R3-01 and V-M1), labels in Hindi, Punjabi, Korean and Chinese, display line heights, the print style). On the live site they fail until the audit fixes are deployed
    sheet-scroll.android.spec.ts an open sheet holds the page still under a finger's drag or a mouse wheel, and the page is where it was when the sheet closes (design audit RESP-12). On the live site it fails until the audit fixes are deployed
    check.desktop.spec.ts       [check]: a record's evidence file checked on the screen /verify's first section opens, then a copy with a photo changed, its PDF and a file that isn't one; /verify's button opens it in the page's language (skipped where no /verify page is served)
    iphone.iphone.spec.ts       IP1 to IP12: the Home Screen app and Safari
    field-ef.android.spec.ts    E1 to E10 and F1 to F18: Settings, permits, reading signs
    field-gh.android.spec.ts    G1 to G22a and H1 to H9: saving with photos, re-check, Remind me, weekly reminders
    field-ij.android.spec.ts    I1 to I13, J7 to J9, J13: share links, handover, I've left
    field-k.android.spec.ts     K1 to K13: Got a fine?, the appeal, the language check
    weak-signal.android.spec.ts ParkProof opens on a weak signal, when every request is sent and nobody answers
    desk.desktop.spec.ts        D3 to D12: the evidence file, the Windows commands, the website
  support/
    test.ts              the `test` to import: fixtures, and re-exports of everything below
    app.ts               screen helpers, photos taken now, the patient wait for signed parts
    ai-router.ts         record and replay for the AI routes, and the answers the app got
    signing.ts           the watch on /sign-session answers (the server's 30-a-minute limit)
    safety.ts            the forbidden-request guard and the problems list
    global-setup.ts      refuses a run with more than two workers
    nominatim.ts         the address lookup mock
    evidence.ts          the Node evidence file checker and tamper helpers
    download.ts          saving downloads
    labels.ts            en.json keys to visible text
    photos.ts            fixture paths
    devices.ts           the three emulated devices
    env.ts               mode, site, folders (E2E_RESULTS_DIR), the landmark
    area-*.ts            each spec's own helpers (area-fixes: fixes, iphone and back-nav; area-ef, area-gh, area-ij; area-kd: field-k and desk)
  fixtures/              synthetic photos (committed)
  recordings/            AI and Nominatim answers (committed)
  results/               reports and artifacts (git-ignored)
```

`npx tsc -p e2e/tsconfig.json` type-checks the suite, and `npx eslint e2e` lints it. Neither is part of the app's own gate, and Vitest doesn't pick up anything here.
