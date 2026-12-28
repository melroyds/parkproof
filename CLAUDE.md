# CLAUDE.md: ParkProof engineering notes

Quick context for AI assistance on this codebase. Read this before touching things. Checked against the code on `integration/roadmap-2` at `09d5c24` (9 Nov 2026).

## What this is

Mobile-first installable PWA for Australian drivers. Photograph a parking sign → Claude vision answers "can I park now?" as schema-enforced JSON → optionally log a **parking record** (GPS, address, car photo, optional condition photos and proof of payment) → ParkProof's server signs it with a KMS key, and every later part (departure, handover, photos) is signed as a link in a chain → reminders by push, in the open tab and by `.ics` → later, an evidence PDF or evidence file, a notice lookup ("Got a fine? Start here") and an AI-drafted appeal letter. Weekly reminders for street sweeping, saved permits, share links and handovers sit around that. Workday mode (moving the car between time-limited spots all day) is built but switched off in production (see Status).

The user-facing noun is "parking record" or "record". Code still says `session` everywhere (`ParkingSession`, `parkproof.sessions.v1`); never put "session" in copy.

Live: <https://www.parkproof.com.au> (custom domain on Cloudflare DNS, CloudFront-fronted). Apex `parkproof.com.au` and both forms of `parkproof.au` 301-redirect to the canonical via Cloudflare Page Rules. Hosted on AWS in `ap-southeast-2`. Production runs `main` (the evidence chain, T0a to T1b, field-tested on real AWS on 8 Nov 2026). `integration/roadmap-2` is not deployed yet: [`docs/build/deploy-checklist-roadmap-2.md`](docs/build/deploy-checklist-roadmap-2.md) is the runbook.

See [`parkproof-spec.md`](parkproof-spec.md) for the original product brief, [`docs/build/roadmap-build-spec.md`](docs/build/roadmap-build-spec.md) for the roadmap tasks (T0a to T10) and their copy, i18n and design rules, [`README.md`](README.md) for the user-facing version, and [`docs/lessons-for-next-project.md`](docs/lessons-for-next-project.md) for the portable takeaways.

## Run it

```bash
npm install
(cd lambda && npm ci)                          # the dev proxy and the Lambda tests import the AWS SDK from lambda/
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env     # required for real scans
npm run dev                                    # → http://localhost:5173/app/
```

- `npm run dev` turns workday mode on (`VITE_FEATURE_WORKDAY` unset means on in dev, off in any build).
- `/api/sign-session` in dev signs with an ephemeral P-256 key (`key_alias: 'dev-ephemeral'`), never KMS. Never set `KMS_KEY_ID` locally.
- Gate before you finish any change: `npx tsc -b`, `npx vitest run`, `npx eslint src vite.config.ts vitest.config.ts lambda` (no new problems), and `npx vite build --outDir <scratch folder>` (never into `dist/`).

## How the backend works

There is **one** Lambda function (`parkproof-sign-translator`) with path dispatch in [`lambda/index.js`](lambda/index.js) `handler()`. The order matters: `event.warmer` → `event._async_kind` (worker, push dispatch) → `OPTIONS` → any path with `/status/` → the push routes (`/push/recurring/cancel` before `/push/recurring`) → `/user-feedback` before `/feedback` → `/draft-appeal` → `/read-notice` → `/sign-session` → the JWT routes → anything else falls through to `handleSignTranslate`.

**Anonymous routes** (no auth; per-IP limits are counted in the jobs table and fail open):

| Route | Handler | Purpose |
|---|---|---|
| `POST /sign-translate` | `handleSignTranslate` → `translateSign` | Two modes, inferred from the body (below). Fresh mode is **async**: 202 + `job_id`, 20 a minute per IP. Refresh mode answers inline. A bad `user_permits` or `parking_state` is a 400 with an ERR code |
| `GET /sign-translate/status/{job_id}` | `handleJobStatus` | Poll target for sign and appeal jobs: `{ status, result, error }`. Refuses notice jobs. `JOB_TIMED_OUT` once a pending job passes its 70 s deadline |
| `POST /draft-appeal` | enqueue, then `handleDraftAppeal` in the worker | Reads the notice photo and drafts an appeal letter from the chosen record. The notice's date and time come from the photo too, unless the request carries the driver's own (`notice_date`, `notice_time`, from the notice screen, where they can correct a misread). **Async**, 10 a minute |
| `GET /draft-appeal/status/{job_id}` | `handleJobStatus` | Same route family as above |
| `POST /read-notice` | `handleReadNotice`, then `readNotice` in the worker | Reads an infringement notice photo into `NOTICE_SCHEMA` fields (T8). **Async**, 10 a minute. Bad image: 400 with an ERR code |
| `GET /read-notice/status/{job_id}` | `handleJobStatus` with kind `read-notice` | Serves notice jobs only. Deletes the row once it hands back a finished result, and never serves a row past its `ttl` |
| `POST /sign-session` | `handleSignSessionRequest` | Signs link 0 (`parkproof-evidence-v1` or `-v2`) or an addendum (`parkproof-addendum-v1`) with KMS ECDSA P-256, after the server checks below. 30 a minute. Validation failures are 400 + ERR code |
| `POST /feedback` | `handleFeedback` | "Did we read this right?" telemetry. Logs `[parkproof.feedback]` with whitelisted fields only (the privacy policy lists them) |
| `POST /user-feedback` | `handleUserFeedback` | Free-text feedback, 10 a minute. Logs `[parkproof.user_feedback]` and mirrors to the feedback bucket at `YYYY-MM-DD/{uuid}.json` |
| `POST /push/subscribe` | `handlePushSubscribe` | Stores the device's push subscription (conditional Put). 409 `ERR_ENDPOINT_GONE` for an endpoint already tombstoned |
| `POST /push/schedule` | `handlePushSchedule` | One-shot EventBridge schedules for a record, at most 6. Needs `device_id` and only replaces schedules that device owns (403 `ERR_NOT_OWNER`). 409 `ERR_NOT_SUBSCRIBED` when the device has no live row |
| `POST /push/cancel` | `handlePushCancel` | Deletes a record's one-shot schedules, owner only |
| `POST /push/recurring` | `handlePushRecurring` | Weekly reminders (T5b): replace-all for one rule's cron schedules, owner only, 30 a minute |
| `POST /push/recurring/cancel` | `handlePushRecurringCancel` | Deletes one rule's cron schedules, owner only, 30 a minute |

**JWT-authenticated routes** (Cognito access token, checked by the API Gateway authorizer before the Lambda runs; handlers in [`lambda/cloud-sync.js`](lambda/cloud-sync.js) scope everything to the token's `sub`):

| Route | Handler | Purpose |
|---|---|---|
| `POST /sessions/upload` | `handleSessionsUpload` | Writes a record with a conditional `rev` check (up to 3 tries) and the server merge: addenda unioned by id (signed copy wins, a stored signed addendum is never dropped, at most 20), `signature`, `ended_at` and `departure` kept when the incoming row lacks them, last write wins for the rest. Only `ALLOWED_SESSION_FIELDS` are stored |
| `GET\|POST /sessions/list` | `handleSessionsList` | The caller's records (consistent read), with legacy photos re-minted |
| `POST /sessions/delete` | `handleSessionsDelete` | One record, and its S3 photos |
| `POST /photos/presign` | `handlePhotosPresign` | Short-lived presigned `PUT` for one photo: `{ session_id, sha256 }` for photo refs, the legacy role form for old records |
| `POST /photos/materialize` | `handlePhotosMaterialize` | Returns a photo's bytes as base64 through the API (the browser never fetches private S3 directly) |
| `GET\|POST /me/export` | `handleMeExport` | Every record of the caller as JSON |
| `POST /me/delete` | `handleMeDelete` | First writes a deletion marker (`DEL#<sub>` in the jobs table, two days, `state: 'deleting'`; nothing is deleted when it can't), then deletes the caller's rows, marks them gone (`rows_deleted`: only from then on does a refused upload or presign sweep the photos again), then the S3 photos (every version) and the Cognito user, the user last. While the marker lives, the other JWT routes but `/sessions/delete` answer 410 `ERR_ACCOUNT_DELETED`, and the app signs that device out (only while it is still signed in to that account, or to none), keeps its records and says so on Home and in Account with a neutral notice, `settings.accountDeletedNotice` ("Your account was deleted, so you're signed out on this device. Your records on this device are still here."), which never says which device deleted it. The one exception is the tab running Delete forever, for its own refusals: a call sent before its delete ended and answered after it started (kept in that tab's memory only, `deleteAccount` in `src/lib/sync.ts`). When the answer is lost (the connection drops, or API Gateway gives up after 30 s), that device shows the delete error and stays signed in; if the delete went through, its next refused call signs it out like any other device, with the same notice, and its records stay, those saved since included. The app never sends the delete again or clears a device on its own: only a Delete forever that answered clears one (`AuthSettings`). When a step after the marker fails, it deletes the marker again (up to 3 tries, 100 ms then 200 ms apart, with `dynamodb:DeleteItem` from `parkproof-jobs-delete`; when every try fails it logs `[parkproof.me.delete] ... marker removal failed after 3 tries`) and answers that step's error, so the account works from every device and the retry starts clean. Safe to retry: a user already gone counts as deleted. Finds the user by the id token's `cognito:username` (an Apple or Google user's `sub` finds no one), after `AdminGetUser` checks it still has the token's `sub`, so the role needs `cognito-idp:AdminGetUser` and `AdminDeleteUser`. The app then clears the device (`clearLocalRecords`, `src/lib/local-wipe.ts`) |

**Not HTTP:** `{"warmer": true}` returns at once (a hand-made `parkproof-warmer` schedule, if it exists; no script makes it). `_async_kind: 'sign-translate' | 'draft-appeal' | 'read-notice'` is the self-invoked worker (`handleAsyncWork`). `_async_kind: 'push-dispatch'` is a one-shot reminder firing (`handlePushDispatch`), `'push-recurring'` a weekly cron firing (`handleRecurringPushDispatch`, which decides fortnightly and nth-weekday rules from the occurrence date in the rule's zone).

`translateSign` has **two modes**:

1. **Fresh read**: body has `image_base64`. Vision call with the current time in the spot's time zone (from the coordinates via `tz-lookup`), the saved permits and the parking state. Async only (202 + job).
2. **Refresh** (re-check): body has `prior_rules` + `prior_observations` (and echoes `prior_sign_status`, `prior_sign_issues`, `prior_is_area_sign`). No image; text-only reasoning about whether the recorded rules allow parking now. Synchronous, about 3× faster and 4× cheaper. Workday stops are never re-checked (it would give a car that hasn't moved a new arrival).

**Async polling** (`/sign-translate`, `/draft-appeal`, `/read-notice`): stacked signs can take 30 to 50 s, past API Gateway's hard 30 s limit. The route writes a `pending` row to `parkproof-jobs` (TTL attribute `ttl`, 10 minutes), self-invokes with `InvocationType: 'Event'` and returns `202 { job_id }` in under a second. The worker writes `done` or `error`. The client polls `<route>/status/{job_id}` every 1.5 s (`postJsonAndPoll` in `src/lib/api.ts`, which also accepts a plain synchronous result). `job_id` is the bearer credential. DynamoDB's TTL sweep is lazy, so the notice route checks `ttl` itself; the shared status route doesn't.

**Server checks before signing an addendum** (build spec N2): the parent's signature verifies against the public key embedded in the Lambda (`ERR_PARENT_SIGNATURE`); same `session_id`, and `seq` follows the parent (`ERR_PARENT_MISMATCH`); `sha256(chain_key)` equals the chain's `chain_key_sha256` (`ERR_CHAIN_KEY`); no client time more than 5 minutes after server time (`ERR_FUTURE_TIME`); parent payload at most 16 KB, body at most 32 KB. Validation (`lambda/addendum-schema.js`) rejects, never repairs: every key required, unknown keys and control characters refused. It runs before the `KMS_KEY_ID` check.

The Lambda is **reused as the local dev proxy**: a Vite plugin in [`vite.config.ts`](vite.config.ts) mounts `/api/*` middlewares that import `lambda/index.js` in-process. In dev, `/api/draft-appeal` and `/api/read-notice` run the job synchronously (`runJobNow`), `/api/sign-session` uses the dev signer, the JWT routes decode the bearer token without verifying it, and `/api/push/subscribe` and the two weekly push routes are stubs that log (`/api/push/schedule` and `/api/push/cancel` have no dev middleware, so one-shot push isn't testable locally). Never call the Anthropic API from the browser; the key stays server-side.

## Claude API choices

- **Model: `claude-sonnet-4-6`** for all three calls (sign reading, notice reading, appeal draft). Don't downgrade the sign reader to Haiku 4.5: it supports no thinking of any kind, and without thinking it got multi-rule time maths wrong on stacked signs.
- **Sign reading:** `thinking: { type: 'adaptive' }`, `output_config: { format: { type: 'json_schema', schema: RESPONSE_SCHEMA }, effort: 'low' }`, `max_tokens: 16384`. Adaptive thinking shares the `max_tokens` budget, and T3 made every answer longer, so never lower it. `stop_reason` of `max_tokens` or `refusal`, or unparseable JSON, becomes `ERR_SIGN_UNREADABLE`. Don't use `budget_tokens` (deprecated on Sonnet 4.6).
- **Notice reading:** no thinking, `max_tokens: 1024` (`NOTICE_MAX_TOKENS`), `NOTICE_SCHEMA`. Transcription, not reasoning. The raw model text is never logged.
- **Appeal draft:** no thinking (it pushed calls past 50 s), `max_tokens: 4096`, `APPEAL_RESPONSE_SCHEMA`. The schema keeps `evidence_strength`, but it only calibrates the letter and is never shown to the driver (no verdict labels, build spec T8). The prompt forbids saying a signature proves when the car arrived or left, or where it was. It also leaves the comparison with the sign's limit to the council (T8: factual comparison only). Every letter, with a record or without one, neither denies the offence nor admits it, and says nothing about what the driver knew or meant. The record's times are given once, as the driver's own record, and the limit in the sign's words, then the council is asked to review the notice and to withdraw it if that review supports it, with no "well within", "complied" or worked-out end time. The letter and the note to the driver may say a tap was before or after the notice's time, never what that means, and never call the tap a departure time. Real drafts are why each part is there: "had departed well within the permitted period" (live, 7 Dec 2026), and on 23 Dec 2026 "I do not accept that my vehicle was parked in excess of the 2P limit" with no record at all, "the server-signed departure time", and a note saying "the council may find that this record does not contradict the notice". The driver's date and time go last in the user message (`buildAppealNoticeWhenText`), written out by the server from checked numbers, never as the text the client sent, and introduced as the driver's reading of the same printed notice, so that a photo the model reads differently is never argued as an error on the notice. That text also bars any other date for the notice: a real draft kept the photo's date as "dated 14 November 2026". Wording alone didn't hold on the line the app shows above the letter (`ticket_summary`): a later draft put the photo's date and time back there. So the server checks that line (`appealSummary`), and when it has any date or time but the driver's, swaps it for a short one with theirs. Unit tests can't judge the prompt's wording: after changing it, read a few real drafts (about 2 US cents each).
- **The system prompt** (`SYSTEM_PROMPT`, about 25,000 characters) is sent as a block with `cache_control: { type: 'ephemeral' }`, so it must stay byte-identical across requests: time, state and permits go in the user message, never the system prompt. Keep the "HOW TO COMPUTE `until`" worked examples (the model once picked the farthest leave-by instead of the earliest) and the T3 sections (SIGN STATUS, PERMIT EXCEPTIONS, AREA SIGNS, RECURRING RESTRICTIONS).
- **The reader's own words** (design audit, December 2026). `SYSTEM_PROMPT`'s LANGUAGE section has the side question, its option labels, `sign_issues` and `next_transition.change` written in the language the user message names (F4), with the app's registers, and every field that describes the sign in English (rules, observation scopes and items, `permit_area`, `permit_exception_text`, the weekly restrictions' labels and exceptions), because records, re-checks and the "Whole sign" rule read them. The result screen translates the scopes itself (`scopeLabel`, `src/lib/model-text.ts`). WRITING STYLE bans the em-dash and the spaced en-dash as punctuation and asks for sentence case (F24), and the prompt uses no em-dash itself (a test fails on one); `plainDashes` cleans what Clarify, the result screen and the no-readable-sign screen show before a record is saved, never what a record keeps, and leaves en-dashes alone (in Greek and Italian a spaced one writes a range). Items and `permit_exception_text` write the accessible parking symbol as exactly `[accessible parking symbol]` (F23), which `SignWords` (`src/components/SignWords.tsx`) draws as the `accessible` icon with its name in the app's language for screen readers, marking the sign's words `lang="en"`. HOW TO COMPUTE 'until' says the end of a permit zone or accessible-only window is never a leave-by time (F1: a real reading gave a permit zone's 11 pm end as `until`). A new record keeps and signs the side and the notes in the language they came in, and the PDFs print them through `pdf-text.ts` (`src/lib/pdf-localised-reading.test.ts`). The appeal prompt writes the letter in English when the notes or the side are in another language. None of this touches `RESPONSE_SCHEMA`, which a test pins byte for byte. Unit tests can't judge wording: after changing these prompts the owner runs `node scripts/check-schema-compiles.mjs` and reads a few real scans in two or three languages, and a real appeal draft from a record with notes in another language.
- **The sign schema has a grammar budget.** On 9 Nov 2026 a real call showed the API refusing T3's first sign schema with 400 `invalid_request_error` "The compiled grammar is too large, which would cause performance issues". Every scan would have failed after a deploy, and unit tests couldn't see it because they mock the client. Compile probes showed the limit is **tighter with the route's adaptive thinking and `effort: 'low'`** than for a bare request (a shape that compiled bare was refused with the real settings), that it tracks the number of properties more than name length, and that a sub-schema in `$defs` counts once however often it is referenced. So the raw model shape is flat (`permit_exception_type` and `permit_exception_text` per level; `days` and `week_of_month` as one string each; the observation group and next transition in `$defs`), and `normalizeModelOutput` (`lambda/sign-reading.js`) maps it back to the kept shape. Two guards:
  - the schema budget test in `lambda/sign-reading.test.js` fails if `RESPONSE_SCHEMA` grows past 3,396 characters of JSON, 46 properties, or 9 `anyOf`, 5 `enum` or 7 array nodes (today: 3,356, 45, 9, 5, 7; it compiled with one more plain string field and nothing more was tried);
  - `node scripts/check-schema-compiles.mjs` sends one tiny real request per schema (sign reading, notice, appeal), each with its route's own thinking and effort, and prints COMPILES or FAILS. Run it after any schema change and before every deploy. It needs `lambda/node_modules` and an `ANTHROPIC_API_KEY`.
- **Refresh mode** uses the same model and settings. The frontend keeps `rules`, `observations`, `chosen_label` and `confidence` from the record and trusts only `can_park_now`, `until` and `duration_minutes` from the model.

## Schema shape

What `translateSign` returns (normalised; `ModelParkingRules` in `lambda/sign-reading.d.ts`, `ParkingRules` in `src/types.ts`):

```ts
type ParkingRules = {
  sign_status: 'readable' | 'partially_obscured' | 'missing' | 'contradictory' | 'not_a_parking_sign'
  sign_issues: string[]                                  // why it isn't clear, in the app's language; never in `rules` (rules are signed)
  rules: string                                          // factual sign description in English, no time conclusions
  observations: { scope: string; items: string[] }[]     // grouped by sign element; scopes from a fixed English list, items the sign's English
  can_park_now: boolean                                  // the STANDARD answer; permits never change it
  until: string | null                                   // ISO 8601 with the spot's offset
  duration_minutes: number | null
  confidence: 'low' | 'medium' | 'high'
  requires_ticket: boolean
  payment_methods: string[] | null
  requires_disabled_permit: boolean
  is_permit_zone: boolean
  permit_area: string | null
  is_area_sign: boolean                                  // the sign governs an area, not a length of road
  permit_exception: { applies: boolean; permit_type: 'accessible' | 'resident' | 'business' | null; text: string }[]
  recurring_restrictions: { kind: 'street_cleaning' | 'clearway' | 'no_stopping' | 'other'; days: ('MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU')[];
                            start: string; end: string; week_of_month: number[]; exceptions_text: string; label: string }[]
  next_transition: { when: string; change: string } | null                 // change in the app's language
  clarification: null | { question: string; options: RuleVariant[] }   // per-position answers with their own flags; question and labels in the app's language
  chosen_label?: string; alternate_variants?: RuleVariant[]; is_refresh?: boolean   // frontend only
}
```

`missing` and `not_a_parking_sign` carry no answer (empty rules, `can_park_now: false`); the app shows its own "no readable sign" screen. `partially_obscured` and `contradictory` carry the most restrictive reading plus a banner. When the card already gives the reason (an unsure answer, or a condition read from such a sign), the banner drops its title, which said the same sentence again, and its notes keep a heading a screen reader reaches them by, "What the AI noticed" (`unclearSign.notesLabel`), hidden on screen; over "Don't park here" the banner keeps its title (PR #18's leftovers). `permit_exception` has one entry per listed permit type; since the flat schema, at most one applies per level. The result screen's answer card takes its headline from `src/lib/answer-state.ts` (design audit F1, F2, F6): stop, go, unsure (partly obscured, contradictory or low confidence, never medium alone), or go with a condition it names (an accessible bay, a permit zone, paying), with that gate's question in the card. In a permit condition, "With your permit: You can park here" and the leave-by time go only to a holder: at an accessible bay, the saved accessible permit the gate asks about; at a permit zone, the saved zone permit the gate asks about when the code matched its area to the sign's, or the driver's own word. The zone's tick box ("Yes, I hold a valid permit for Permit Area 25") is the driver's statement that they hold a valid permit for the zone, and where the app can't check the area itself (the saved permit names none, the sign's area wasn't read, or no zone permit is saved) the tick makes them a holder, exactly as a matched area does (the owner's rule after the fourth review's R4-UI-2). Where every saved zone permit is for another area, it doesn't. No to the permit's question takes its permit away; the tick shown under that No, for another valid permit, makes a holder whose line names no permit (`holderPermit` null). `answerStateFor` takes the tick (`zoneTicked`) from ParkingResult. The holder keeps that time even when it is the same moment as the reading's own heads-up (`next_transition.when`): the moment can be the window's end or a later restriction's start, such as a clearway, and nothing in the answer tells which (the delta review dropped a rule that left it off). Anyone else gets "Don't park here without a permit." and no time, and under that line neither "Your permit may allow more time" nor a "With your permit" card quoting the sign's exception shows, unless that card holds the permit's own question (`permitConditionWithoutHolder`). At a permit zone whose sign excepts accessible permit holders, Yes to the saved accessible permit's question (in its "With your permit" card, no gate asking) meets the zone's condition: Save needs no zone tick, the tick box goes while it is unticked (one the driver ticked first stays, with its tick), and `gate_acks.permit_zone` is true only for a tick the driver gave, so the accessible answer signs no zone claim (`permit_context` and its commitment record it, as before). It makes no holder on the card, whose time is the zone permit holders': what the exception allows is the sign's own words in the card below. An accessible bay inside a permit zone keeps both gates (T4: one permit per park). The accessible permit's question is `result.permit.accessibleHolderQuestion` (audit F28), asked from the holder's side for a holder who drives and a driver carrying the holder alike, with the old carer's question's conditions: the holder travels in the car, gets out here, and the permit is displayed. The accessible bay's warning names Victoria's fine (`result.permitRequired.copy`, "$400 or more") only when `parkingState` is `VIC`, and says a fine can follow, with no amount, anywhere else or where the state isn't known (`result.permitRequired.copyNoAmount`). "May allow more time" also stays away from a sign with a restriction no permit lets a car stay into, read from the weekly kinds and from the words in the rules and the weekly labels: a clearway, a no stopping, no standing or no parking time, a loading, bus, taxi, truck, mail or works zone, a bus or transit lane, street sweeping or a tow-away area (`showsMayAllowMore`). The headline takes taller lines in Hindi (1.4), Punjabi (1.3) and Vietnamese (1.2), whose marks met the next line at 1.05, keeps Korean words whole and wraps with `text-wrap: pretty`. A fresh reading whose clarification has one position is merged with it first (`withSingleOptionMerged` in `src/lib/sign-result.ts`).

## API request shapes

**Translate (fresh):** `{ image_base64, media_type, lat, lng, user_permits?, parking_state?, app_language }`. `app_language` (design audit F4) is the language the app shows, one of its 9 codes (`zh-CN` as `zh-CN`), read in `src/lib/claude.ts` from i18n and sent with every reading. The Lambda keeps a code on its list (`APP_LANGUAGES`, `readAppLanguage` in `lambda/sign-reading.js`; `src/lib/app-languages.test.ts` keeps it equal to `SUPPORTED_LANGUAGES`) and reads anything else, or nothing, as English, never a 400. Only for the 8 codes that aren't English does the user message get a line naming the language from that list (never the text the phone sent) and the fields to write in it, so an English request is word for word what it was. The line names the fields itself: in real reads on 27 Dec 2026, a line that only pointed at the LANGUAGE section left the notes in English for Hindi, Korean and Greek. A re-check's line names only `next_transition.change`, the one text it writes afresh, because it echoes the notes as recorded. `user_permits` is at most 3 of `{ type: 'accessible' | 'resident' | 'business', area? }` (area at most 60 characters, never sent for an accessible permit, nothing else from Settings); `parking_state` is `'VIC' | 'NSW' | …`. `current_datetime` is honoured only outside Lambda (local dev and the accuracy harness) or with `ALLOW_TIME_OVERRIDE=1`, which must never be set in production. The app's `?dev_time=` URL parameter feeds it.

**Translate (refresh):** `{ prior_rules, prior_observations, prior_chosen_label, prior_sign_status, prior_sign_issues, prior_is_area_sign, lat, lng, app_language, user_permits?, parking_state? }`.

**Sign session:** link 0 sends the canonical record fields (v2 adds `chain_key_sha256`); an addendum sends exactly `{ schema: 'parkproof-addendum-v1', addendum_id, kind, session_id, seq, captured_at, chain_key, parent: { canonical_payload, signature_base64 }, data }` (`ADDENDUM_BODY_KEYS` in `lambda/addendum-schema.js`; `chain_key` is null for a chain whose link 0 is v1).

**Draft appeal:** `{ ticket_image_base64, ticket_media_type, session, notice_date?, notice_time? }`. `session` is the record's evidence (`appealSessionBody` in `src/lib/claude.ts`), or null without a record. `notice_date` (`YYYY-MM-DD`) and `notice_time` (`HH:MM`, 24-hour) are the notice's date and time as the driver left them on the notice screen, corrected or not. The app sends each only when it is filled in, and never for an appeal started from a record or from Home. The Lambda drops one that isn't a real date (1970 to 2100) or time in exactly that form, with no error, and a request with neither reaches the model word for word as it did before the two existed (`lambda/appeal-evidence.test.js`).

**Feedback:** `{ verdict: 'correct' | 'retake', feedback_id, context? }`. The context fields the Lambda keeps are listed in `handleFeedback` and, word for word, in `privacy.anonymousCloudwatch`; `src/lib/privacy-feedback-log.test.tsx` fails if they drift.

## App.tsx state machine

```
home → scan → loading → (clarify →) result → logging → remind → home
                             └→ noReadableSign → scan (retake) | logNoSign
scan → logNoSign ("No sign here") → remind → home
home → history → session ⇄ appeal          home → actives → session
home → notice → appeal → notice            home → recurring | settings → account | privacy | about | signin
home → workdayStart → home (workday card) → workday → session      [VITE_FEATURE_WORKDAY only]
#share=… at startup → shared                ?session=<id> (push tap) → session
any → error
```

The re-check branch: `scan` → a proximity-matched record (`ReuseCard`, within 40 m and 7 days) or the recent-scans picker → `loading` (refresh) → `result`. The state is a discriminated union (`View` in [`src/App.tsx`](src/App.tsx)). The scan-to-save views carry a `LogDraft` (`gate_acks`, `permit_context`, `workday`, `driver_name`): later tasks add data to a new record only through it. When adding a view, add the variant and handle each branch.

**System back** (`src/lib/back-nav.ts`, `src/lib/use-back-nav.ts`). The Android back key and gesture, the browser's back button and the iPhone swipe do what the on-screen Back does. Back closes an open sheet first, and leaves ParkProof only from Home with nothing open. Two exceptions, both below: a deep-linked screen before its first tap, where a press goes to the page before ParkProof, and a busy screen, where presses that stand use up the entries below it until one leaves.
- **How:** history holds one empty entry per back step, stamped `{ parkproofBack: n }`, where n is the presses left to Home (`backDepthFor(view, workdayOn)`, plus one per open layer). No view data goes into history.
- **One table:** `backViewFor(view)` in App feeds the on-screen Backs (App passes `goBack`), their labels where a screen can be reached from more than one place (`backLabelFor`), and the depth, so they can't disagree. A record goes back where it was opened from: the Home card and a reminder tap (`?session=`) to Home, the active records list to the list, History to History, a workday view to that view; its appeal letter goes back to it with its own Back. Delete still goes to History. A new View can't compile without a case there.
- **What a press runs:** the top layer's close, else the newest mounted `BackButton`'s `onClick` (nothing while `disabled`), else `goBack`. Screens with no Back of their own (the reading, a result, the reminder screen, the error screen) go Home. Back from the reading cancels it, and its late answer is dropped (`readSeq`).
- **Layers:** every `useModalFocus` dialog with `onEscape` (back runs its Escape action), `FeedbackModal`, the scanner's "No sign here" panel, the weekly reminder editor and the language list (`useBackLayer`). A sheet that opens by itself (the backup prompt) asks first (`useOpenWhenBackCanClose`, `canOpenLayerNow`): it shows only when it can have its own back step right then and the driver isn't typing in a field, else it waits until App renders it again. So it opens at the end of something the driver finished with a tap (Done, an on-screen Back, a sheet closed), never on a tap that stays on the screen. It counts as shown only once the driver closes it (a tap outside in its first second doesn't count). `?feedback=open` is the one exception: it opens at startup with no tap, and back from it goes to the page the link came from.
- **Push discipline:**
  - Every app entry is stamped, the first one included. The stamp is a `replaceState` at startup on purpose (the comment in `installBackNav` says why).
  - Only the driver's tap (a trusted primary `click`) or typing (a trusted `keydown` with no Alt, Ctrl or Meta, not Escape, not a browser key) counts. Back gestures, mouse back buttons and shortcuts never do: each reaches the page before its `popstate`, and none ends in a click.
  - An entry is pushed only after such an input, at most one per input. A deep link opens its screen with no tap, so its level waits for the first tap. A press before that tap leaves ParkProof (see the reminder-tap bullet).
  - A press never leads to a push.
  - A busy screen (Save, Delete forever, a feedback send) has two refused presses walked forward again, with no press getting through and no change of screen or sheet between. From the third on, a press stands (the screen stays, the entry is used up), and no tap puts that entry back until the screen moves on (a new depth, or a new `screenKeyFor(view)` at the same depth, as when a "No sign here" Save lands on its reminder screen: `setScreen` gets both) or the busy step settles (a disabled `BackButton` enabled again, or `useBackLayer`'s `busy` turning off: `noteBackStepSettled`), so back can be slowed but never trapped.
  - The app going up by its own buttons is one `history.go(-k)`. A reload away from Home walks down to the first entry.
  - A share link opened in the running app adds an unstamped entry, which is stamped one up with nothing else done, so the hashchange handler still sees `#share=`.
  - `ErrorBoundary`'s fallback drops the app's entries (`dropLevels`), so one press leaves.
  - A reminder tap is a new document (the service worker navigates the window, or opens one), from the app saved on the phone (see "Page loads" below). Before any tap there, back goes to whatever the tab showed before. In a window that already showed ParkProof, the old document's entries stay below: once back reaches Home, the next press goes back into the old document (its Home, or the screen it was on if the browser kept it) instead of leaving.
- **Scroll** (`src/lib/screen-scroll.ts`, `src/lib/use-screen-scroll.ts`): a new screen starts at the top; back to a screen still in the chain puts it where it was (`screenKeyFor(view)` and the depth); sheets and changes inside a screen never move the page, but for the one exception below. `history.scrollRestoration` is `manual`, so nothing else does. A `focus()` a screen runs when it mounts passes `preventScroll`, and so does the one that gives focus back as a sheet closes (`useModalFocus`, `FeedbackModal`, `src/lib/use-modal-focus-scroll.test.tsx`), because a plain `focus()` scrolls its target into view. The `focus()` into a sheet as it opens stays plain: the sheet is fixed over the page, so it can't scroll the page.
  - **The exception:** Confirm I've left on a record's screen takes the record to its top (`confirmDeparture` in App), where its status says it ended ("Ended 7:24 pm") and its Back is. At the bottom of a long record, I've left and the evidence buttons just went, and nothing on screen said why. On a short screen, or in a language whose signed panel runs long, the status still isn't fully on screen at the top (Greek on an iPhone SE in Safari, 375 x 553, or any language at 320 x 460), so a layout effect in App then scrolls just far enough to show it (`scrollIntoView` with `block: 'nearest'`, after the commit that shows the record ended, with `safe-scroll-mb-4` leaving 16 px under it, so a line that only just fits moves a few px too). There the status wins over the Back, which can end up partly or wholly off the top, because the driver needs to see the record ended and focus goes to that line. The departure row, under the status, can still be below the fold on the smallest screens or in a longer language: showing it there too would take a layout change. Cancel and back move nothing, and Confirm on Home's card or the workday card makes no scroll call (`src/app-scroll.test.tsx`, and BK6 in `e2e/specs/back-nav.android.spec.ts`, on a Pixel 7 and at 320 x 460), though the browser can still move Home as the card changes: a few px as the page gets shorter, and Chromium's scroll anchoring took it to its top after the workday card's move. The workday view's End workday doesn't scroll either, though its "Ended" line is at the top: decide that before workday mode ships.
- **Focus** (`src/lib/use-focus-after-change.ts`): when the tapped control leaves, the browser drops focus to the page, where a screen reader has nothing to say. So a new screen's title takes it (`useScreenTitleFocus`, in App and in the screens with stages of their own), unless the screen focuses something itself as it opens. Inside a screen, a control that leaves hands focus to what takes its place (`useFocusAfterChange`). One that only goes off, while it works or once it has, takes `aria-disabled` and ignores taps, because Chrome takes focus off a `disabled` button.
- **Rules** (`src/lib/back-nav-static.test.ts` enforces the first four):
  - Only `back-nav.ts` calls `pushState`, `go`, `back` or `forward`, or knows the stamp key.
  - Every other `replaceState` passes `window.history.state`.
  - Every `role="dialog"` uses `useModalFocus` or `useBackLayer`.
  - Nothing calls `stopPropagation`: the catch-up after a tap listens on `window`.
  - Render `BackButton` only as a screen's own Back: the newest mounted one is what a press runs.
- **Tests:** a press is `act(() => window.history.back())` (happy-dom runs popstate synchronously); a swipe is that press after `pointerdown` and `pointercancel` on `window`, and the busy-screen tests use swipes. A push needs a tap (`fireEvent.click`, whose `isTrusted` happy-dom leaves undefined) and lands in a microtask: `await act(async () => {})`. A scroll is `window.scrollTo` plus a `scroll` event (happy-dom sends none). A `focus()` that must not scroll is checked on the call, by spying on `HTMLElement.prototype.focus` for `{ preventScroll: true }` (happy-dom's `focus()` never scrolls). Each test starts on its own first entry and never presses below it.
- **Device check still owed:** Chrome's back button skips entries a page adds without a gesture, and Android's back swipe reaches the page as a cancelled touch. Neither Playwright nor the desktop app's browser pane shows either for real, so only a phone does.

**Page loads, with or without a connection** (`src/service-worker.ts`). The service worker opens ParkProof from the copy saved on the phone for `/app/` and for every link into it: the params in `DEEP_LINK_PARAMS` (`src/lib/deep-link.ts`: `session`, `privacy`, `feedback`, `recurring`). So a reminder tapped in a basement car park opens its record, in a new window or over an open one. Workbox compares the whole address, so the worker names the params to ignore (`ignoreURLParametersMatching`): these, each matched exactly, and Workbox's own two (`utm_...` and `fbclid`), which that option replaces. The page still gets its param, because the address doesn't change. A share link needs nothing: Workbox drops the fragment.
- **A new link into the app** goes in `DEEP_LINK_PARAMS`. `appUrl` and `parseDeepLink` don't compile without it, because off the list it opens the browser's error page when there's no connection. Every reminder did that until 23 Dec 2026.
- **Every other page load goes to the network**, and fails without one: a sign-in coming back (`/auth/callback`, outside the worker's scope, or `/app/` with `?code=` and `?state=`) and any param not on the list, the website's `?lng=` among them. Don't swap the list for a catch-all route, which would answer a sign-in too.
- **The saved version opens first, even with a connection.** A new version installs behind it and Home offers "New version available". A change to the worker works like any other: a phone has it a few seconds after ParkProof next opens there with a connection, not from the deploy.
- **A tapped reminder** opens in the last ParkProof window used, if this worker runs it, else in a new one. `matchAll({ type: 'window' })` lists just those, and the browser refuses `navigate()` on any other: the website's front page, or ParkProof since a Google or Apple sign-in (it loaded at `/auth/callback`, until it's reloaded). Until 23 Dec 2026 the worker took the first window on the site whatever it was, so with one of those in front a tap did nothing.
- **Tests:** `src/service-worker.test.ts` (the real worker and Workbox, with stand-ins for the browser) and `e2e/specs/offline.android.spec.ts` (Chromium with the connection off). A push reminder tapped on a real phone in airplane mode is a person's check.

## Data model

Every field added by the roadmap is optional on `ParkingSession` (`src/types.ts`), so old records keep loading. A new persisted field goes in `src/types.ts`, in `ALLOWED_SESSION_FIELDS` (`lambda/cloud-sync.js`; a test fails when one is missing), and, if two copies can disagree, in the client merge (`src/lib/evidence-merge.ts`) and the server merge (`mergeSessionRows`).

**The evidence chain** (build spec N2; `src/lib/evidence-chain.ts`, `src/lib/signing.ts`, `src/lib/verify.ts`):
- **Link 0** is the arrival bundle in `signature`. Old records: `parkproof-evidence-v1`. New records: `parkproof-evidence-v2` (every v1 field plus `chain_key_sha256`). `chain_key` is 32 random bytes (hex), secret, kept on the device and in the owner's own cloud row. `v1_hashes` keeps the link-0 photo hashes so link 0 can always be signed.
- **Links 1, 2, 3…** are `addenda: SignedAddendum[]` (`{ id, seq, kind, captured_at, data, bundle?, rejected? }`). Payload `parkproof-addendum-v1`: `{ schema, addendum_id, kind, session_id, seq, parent_payload_sha256, chain_key_sha256, captured_at, signed_at, data }`.
- **Kinds** (`lambda/addendum-schema.js`, every key required, null when empty): `arrival_context` (always link 1 on a new record, queued at save: driver name, sign status and issues, rule flags, gate answers, `permit_commitment`, photo refs, condition note, proof type, jurisdiction, the workday link and boundary statement), `condition` (`when: 'parking' | 'return'`, 1 to 5 photos, note), `compliance` (a proof of payment or permit photo and its type), `departure` (`ended_at` from the phone, GPS fix or null, distance from arrival, return photos), `handover` (`from_driver`, `to_driver`, `handed_over_at`, location always null). `arrival_context` and `departure` are singletons; at most 20 addenda.
- **Ordering:** `appendAddendum` assigns `seq` from a fresh read; a link is sent only when its parent has a bundle; `setAddendumBundle` is first-write-wins. All signing for a record runs through one promise chain inside `navigator.locks` where available. 400 marks a link `rejected` for good; 429, 5xx and offline are transient and never count against anything. The sweep runs on mount, `online` and `visibilitychange` (at most once a minute per record, records up to 30 days old) and catches up a missing departure. Addendum signing is held (at most 60 s) until the first cloud sync settles, so two devices don't fork a chain.
- **Signed values are read from the signed payload.** Screens and PDFs show what `canonical_payload` says; anything unsigned is labelled "Not signed yet". Phone times (`arrived_at`, `ended_at`, `captured_at`) are labelled as phone times; only `signed_at` is ParkProof's.
- The browser verifier checks each signature with WebCrypto against the published key, the chain hashes, forks ("Added from two devices") and every photo it has bytes for. Dev-key links are never called valid.

**Photos** (N4; `src/lib/photo-store.ts`, `src/lib/session-photos.ts`): new records keep every photo in IndexedDB (`parkproof-photos`), content-addressed by `${sessionId}/${sha256}`, written once, and list them in `photos: PhotoRef[]` (`{ role, sha256, captured_at, source: 'camera_input' | 'library' }`). Roles: `sign`, `car`, `ambient`, `condition-*`, `return-*` (front, rear, left, right, detail) and `compliance`. The legacy `sign_photo`, `car_photo` and `ambient_photo` data URLs stay for old records only; every reader goes through `getSessionPhoto(session, role)`. S3 keys: `{sub}/{sessionId}/p/{sha256}.jpg` for refs, `{sub}/{sessionId}/{role}.jpg` for legacy photos. A photo not on the device shows "Photo not on this device. Signed fingerprint …" and the verifier reports it as not checkable.

**Permits** (N3): accessible permit status is health information. `permit_context` (`{ type, area, holder_present, sign_exception_applies, standard_until, permit_until, note }`) and `permit_salt` stay on the device and in the owner's cloud row; only `permit_commitment = sha256(permit_salt + canonicalize(permit_context))` is signed, in `arrival_context`. The PDF and the evidence file reveal the details only when the driver ticks "Include permit details". Never log permit types server-side.

**Other record fields:** `driver_name`, `gate_acks`, `rule_flags`, `sign_status`, `sign_issues`, `recurring_restrictions`, `condition_note`, `compliance_type`, `place` (raw reverse-geocode parts; `place.state_code` is Nominatim's `ISO3166-2-lvl4`, the only source of `jurisdiction`), `departure`, `push_reminders` (a display cache of booked fire times), `photo_sync_failed`, and the workday fields `workday_id`, `leg_index`, `boundary`, `stretch_deadline`.

**Shared copies** (T7): opening a `/app/#share=1.<base64url JSON>` link stores a read-only copy with `shared_from` (`original_session_id`, `received_at`, `shared_at`, the sender's `arrival_bundle` and an unsigned `snapshot`) under a new local id, deduplicated on `original_session_id`. Copies never queue addenda and are left out of active records, the signing sweep and cloud sync. A link carries the arrival bundle and unsigned extras only: no photos, no chain key, no permit details.

**Stores in `localStorage`** (helpers in `src/lib/storage.ts` unless named):
| Key | What |
|---|---|
| `parkproof.sessions.v1` | Every record. Not bumped by the roadmap (all fields additive). Writes fire `parkproof:records-changed`; `useRecordsVersion()` re-renders on it |
| `parkproof.profile.v1` | Settings (`src/lib/profile.ts`): `driver_name` (at most 60 characters) and up to 3 `permits` (`{ id, type, state, area, expires_on }`). This browser only, never synced |
| `parkproof.recurring.v1` | Weekly reminders (`RecurringRule[]`: label, kind, days, start, end, frequency `weekly`, `fortnightly` or `monthly_nth`, nth, anchor date, IANA zone, address, reminder offsets, push, paused, calendar sequence). Never signed. `parkproof.recurring.push.v1` holds a fingerprint of what was last booked by push (`src/lib/recurring-push.ts`) |
| `parkproof.workday.v1` | Workday state (T6a): `{ id, started_at, jurisdiction, status: 'parked' \| 'between_moves' \| 'ended', current_session_id, previous_session_id, ended_at }`, at most one active. The stops are ordinary records with `workday_id` and `leg_index` |
| Device-local | `parkproof.device_id.v1` (push ownership), `parkproof.push.registration_sent.v1`, `parkproof.push.turned_off.v1`, `parkproof.signing.state.v2` (sweep timestamps, link-0 rejections, pulled marks), `parkproof.sync.uploaded.v1` (photo upload markers), `parkproof.sync.wiped_at.v1` (when Delete forever last cleared this device; a sync listing or cloud photo fetch that started earlier, in any tab, writes nothing, and another tab's account-deleted notice closes, since the records it says are still here are gone), `parkproof.backupPrompt.v1`, `parkproof.install-dismissed.v1` (the browser's install offer closed, accepted or installed), `parkproof.android-install-hint-dismissed.v1` (Got it on the Android install hint, `src/lib/install-offer.ts`), `parkproof.iosInstallHint.dismissed` (Got it on the iPhone hint), `parkproof.language`, `parkproof.storageNotice.v1` (`src/lib/storage-notice.ts`: `{ at, evicted, trimmedPhotosFrom }`, what quota recovery deleted to make space, shown at the top of History until its Close clears it; the counts add up every loss since then and `at` is the latest, audit A11Y-09). Of these, Delete forever removes only the signing state and the upload markers (`src/lib/local-wipe.ts`) |

## Conventions

- TypeScript strict. Discriminated unions over boolean flags.
- Tailwind v4 with `@theme` tokens in [`src/index.css`](src/index.css). No CSS modules, no styled-components.
- **Brand: the Greenfield vault identity** (since `44ee7a3`, 30 Jun 2026; build spec "Design rules"). The app sits on the vault, `brand-800` `#073B25`, with a faint guilloché stripe; content goes in white `.gf-card` cards (a chamfered top-right corner) or glass rows (`rgba(255,255,255,0.055)`). `brand-*` is pine (`brand-500` `#0E5C3A`), `ink-*` near-black green (`ink-900` `#0B1A14`), `paper-*` green-tinted off-white (`paper-100` `#F3F6F4`), `accent-*` a quiet slate green. Mint `#7BE3A4` only for the verified seal glow and active states; sage `#A9CFBE` (inline, not a token) for muted text on the vault; `danger-300` `#FFB4AB` only for destructive actions on the vault (Button's `danger` variant). The answer card keeps Tailwind's `emerald-*` and `red-*` for go and stop. Fonts: Space Grotesk (display, Latin only) and Inter, with the Noto Sans chain for other scripts. The mark is the Datum P (`BrandMark.tsx`); `theme_color` is `#073B25`.
- Reuse `src/components/ui/*` (`Alert`, `BackButton`, `Button`, `Card`, `Input`, `Textarea`). Screen wrapper `min-h-screen flex flex-col p-6 max-w-md mx-auto w-full`; title `font-display text-3xl font-extrabold text-paper-50 mb-1`. Touch targets at least 44 px, without moving anything or changing how it looks. A text-only control gets `min-h-[44px] inline-flex items-center`, with padding and negative margins where its text has to stay where it was, sideways too when its word is narrower than 44 px (`px-3 -mx-3`, or what its box has room for). Keep that box 4 px inside anything that clips it (a photo tile's `overflow-hidden`, a `gf-card`'s cut corner): the focus ring is drawn 2 to 4 px outside the box, so the width goes to the side with room (`pl-1 -ml-1` and `min-w-[44px]` on a photo tile's Retake). A control with a fill or a border keeps its look and gets `HIT_AREA_44` (`src/components/ui/hit-area.ts`): an invisible ::after centred on it, at least 44 by 44 px. Never on a control that clips it (a `gf-btn`, so not Button's primary variant, a `gf-card`, any overflow but visible, `truncate`), and its overhang must not reach another control. Box-based checks (a getBoundingClientRect sweep, the emulator harness) still read its painted size: check the hit area with elementFromPoint or the ::after's box. Button's `sm` size is 40 px, 42 px in the outline variant: a new one takes `min-h-[44px]`, which makes it look 44 px tall, or `HIT_AREA_44` if it isn't primary. A text field can take neither: a taller field is a design change, left to the redesign (`docs/design/redesign-2026-11/`), as is the TextButton component its brief asks for. `src/lib/touch-targets-static.test.ts` reads the source. An underlined `<button>`, or an underlined, self-centred class list such as HomeMenu's `LINK`, without a 44 px min height fails it (`HIT_AREA_44` doesn't count: underlined means text only). It lists every `HIT_AREA_44` site, so a site that drops it fails, as does a use off the list (a replaced element such as an input, a select or an image among them, or a class constant in a `.ts` module). On each site it fails a class, under a variant too, or a `style` key that clips the control, styles its ::after or gives it a position other than `relative`, a Button in the primary variant, and any part of `className` or `style` it can't read (a constant, a prop, a call, a spread): build a hit-area control's classes from string literals. It checks Button's own classes the same way, and its comments list the forms it reads. Modals follow `FeedbackModal.tsx` (`role="dialog"`, `aria-modal`, focus trap, Escape). One that closes on a tap outside does it through `useBackdropClose` (`src/lib/backdrop-press.ts`, whose test fails on one that doesn't), spread on the dialog's own element: only on a completed click that is pressed and released on the backdrop, never on the press alone or one that slides on or off the card (audit A11Y-08, WCAG 2.5.2), and not at all while `blocked()` says so: busy, or holding photos or typed text that closing would throw away (the add-photo, departure, handover, feedback and weekly reminder sheets; the weekly rule editor says when through `onDirtyChange`). Cancel, Escape and back still close it. Its press handler (`takeBackdropPress`) stops the browser moving focus, which would otherwise take it from the button the sheet gives it back to and drop it to the page. Fixed layers use the `safe-*` utilities so they clear the iPhone notch (`src/lib/app-shell.test.ts`). New icons go in `Icon.tsx` (15 today; `accessible`, the International Symbol of Access with its wheel, keeps its own stroke whatever a caller passes). Icon adds `shrink-0` to whatever classes a caller passes, so an icon beside wrapping text in a flex row keeps its size (`src/components/icon-keeps-its-size.test.tsx`): a caller needn't add its own. Every photo goes through `resizeImageFile`.
- **Focus ring** (`src/index.css`, audit A11Y-01 and A11Y-02): unlayered rules, so they beat Tailwind's utilities, and no `border-radius`, so a ring follows its control. Mint, 2 px at 2 px, on the vault (8.05:1; 7.21:1 on the stripe, 6.85:1 on glass, 3.20:1 and 4.09:1 on the live card's amber-700 and red-700). Brand-800 inside a light surface: a `.bg-white`, `.bg-paper-50` to `-200`, `.bg-brand-50`, `.bg-accent-50`, `.bg-amber-50` or `.bg-red-50` ancestor (10.58:1 or more). A chamfered box (`.gf-card`, `.gf-card-lg`) draws its own ring inside, 2 to 4 px in (`outline-offset: -4px`), because its clip removes anything outside it: brand-800 when the box itself is light. So do a summary in a details that clips (`overflow-hidden`) and a button in a list that clips (the language list). `.gf-btn` keeps its inset double ring. A new light container colour goes in both light lists, or the mint ring vanishes on it (`src/lib/focus-ring-contrast.test.ts` fails on a light fill missing from them), and a new clip-path class needs its ring drawn inside. The rules share one specificity, so the later wins: the overrides set only `outline-color` or `outline-offset`, never the `outline` shorthand, and the `[tabindex='-1']` rule stays last (`src/lib/focus-ring-static.test.ts`). Never set an outline inline or with `!` on a control. A visually hidden input can't show a ring of its own (its clip hides the outline), so the label around it draws one: the answer card's permit question puts a brand-800 Tailwind ring with a white gap on its Yes and No labels (`has-[:focus-visible]:ring-2`), which this CSS leaves alone.
- **Text fields** (audit A11Y-10 and A11Y-11): they rest on `border-ink-400` (4.42:1 on white) with `placeholder:text-ink-500` (6.42:1). `ui/Input` and `ui/Textarea` carry both, and a raw text input or select carries the same classes. Every textarea is `ui/Textarea`: it passes `ref` through, and size, padding, radius, fill, focus ring and resize come from `className` (`src/lib/field-contrast.test.ts`).
- **Messages that come while a screen is open** (audit A11Y-04): a failure goes in a `role="alert"` region, and a warning or what a check in the background found (the scanner's photo quality warning, Home's "couldn't load your records" banner, a record's photo that didn't back up) in a `role="status"` one. The region is on the page before its message and stays there, empty until it has something to say, because a region that arrives with its text already in it isn't read out. Empty, it takes no room; in a column that spaces its items, `empty:-mt-2` gives the gap back. A region for a check that runs only while signed in is there only then. `src/components/live-messages.test.tsx` and `src/App.test.tsx` check that each message lands in a region that was there before it.
- **Orientation:** the manifest's `orientation` is `any` (VitePWA in `vite.config.ts`, audit RESP-03, WCAG 1.3.4), so a phone in a landscape cradle turns the installed app too. Never lock it: `src/lib/manifest-orientation.test.ts` fails on a lock either way. iPhone home-screen apps ignore the field, and the iPhone splash images stay portrait.
- **Copy rules** (build spec): no em-dashes, Australian spelling, sentence case, second person. Never "reset", "compliant", "admissible", "authentic", "verified location"; never promise an outcome. A signature shows the signed details existed, unchanged, by the signed time, and nothing more. Phone times are labelled as phone times. Every reminder feature carries `reminders.reliability`. `src/lib/copy-lint.test.ts` enforces what a machine can.
- **i18n**: every user-facing string goes through `t()`, in all 9 locales (`en`, `zh-CN`, `vi`, `id`, `ko`, `it`, `el`, `hi`, `pa`), added only by an idempotent `scripts/_i18n_inject_<task>.mjs` (see Gotchas for the order). Terminology from `docs/legal-pdf-review-worksheet.md`; register el εσύ, id kamu, zh 你; gender-neutral hi and pa. `src/lib/locales.test.ts` enforces key, variable, tag and plural parity. PDF strings use plain text and WinAnsi punctuation only. Text that stays English in every app language is marked `lang="en"`, so a screen reader voices it in English (audit A11Y-06): the sign's rules and items, a scope the app doesn't know, the notice fields, and the appeal letter with its summary, notes and subject (`src/components/english-parts-lang.test.tsx`, `src/components/text-fields.test.tsx`). A side, a note or a heads-up the reader wrote in the app's language carries none. The language button on Home (`LanguageSelector`, A11Y-07) is a disclosure: its name is the native name it shows, then a visually hidden "Language", so speech control finds it by what is on screen; it has `aria-expanded` and `aria-controls`, never `aria-haspopup`; its list is a plain list of buttons with the language in use `aria-current`, each native name in its own `lang` (`src/components/language-selector.test.tsx`). On the welcome screen the button sits at the right of the header and its list hangs from the button's right edge (`align="end"`), so it stays on screen; Home's list centres under Home's centred button. Home's header is held to the content's `max-w-md` column, as the section under it, so on a tablet or desktop the welcome screen's button ends at the column's edge, not the screen's (audit RESP-05), and the list is never wider than the screen less 24 px each side. Top to bottom, the list opens where all nine rows fit, under the button or over it; where they can't, on the side with more room, no taller than that room, and it scrolls inside itself (`overflow-y-auto overscroll-contain`), clear of the notice's room (`--toast-space`), the screen's edges and the safe areas, so every row can be reached without scrolling the page (the fourth review: at 320 px its last rows sat under the storage notice, and on Home under the hero image they ran off the screen). `src/lib/language-list-placement.ts` decides; LanguageSelector measures as the list opens, before it paints, on resize, and when `<html>`'s style changes (a notice coming or going). The open list is marked `data-closes-on-escape`, so the storage notice leaves that Escape to it. The e2e language switch (`e2e/support/area-kd.ts`) finds it by that name, and `e2e/specs/a11y.android.spec.ts` checks the list's place and every row's reach.
- **Feature flags:** `src/lib/features.ts` (`isWorkdayEnabled()`). Every workday entry point checks it.
- Async errors: `throw new Error('ERR_…')` codes; the client maps them to copy (an Error's message can reach the screen, so the copy lint checks error strings too).
- **Anonymous by default, opt-in cloud.** Records live on the device first and every feature works without an account. Signed in (Cognito email and password, or Apple or Google), records mirror to DynamoDB and photos to S3. The local copy stays the source of truth. Never gate a feature behind sign-in.
- Active records: `loadActiveSessions(now)` keeps a record with `ended_at` out; keeps one with `expires_at` for 12 h after it passes (shown as "Expired at …" with I've left first); keeps a no-sign record until I've left. Shared copies are never active. One end path: `App.handleEndSession` owns `endSession`, the departure addendum, the cloud mirror and the push and in-tab cancels; the departure sheet (`DepartureSheet.tsx`) replaces `window.confirm`.

## AWS resources

| Resource | Name / ID |
|---|---|
| Lambda function | `parkproof-sign-translator` (`deploy.sh` moves it to `nodejs22.x` on the next deploy; main created it on `nodejs20.x`) |
| IAM execution role | `parkproof-lambda-role`. Inline policies from the setup scripts: `parkproof-kms-sign`, `parkproof-data-access` (sessions table, evidence bucket, Cognito admin), `parkproof-user-feedback-write`, `parkproof-push-subscriptions-rw`, `parkproof-lambda-schedule-rw` (Scheduler on `parkproof-push-*` plus `iam:PassRole`), `parkproof-jobs-delete` (`setup-jobs-table.sh`, run: checked live on 15 Nov 2026), and `parkproof-evidence-versions` once `setup-evidence-versions.sh` has run. The jobs table's `GetItem`, `PutItem` and `UpdateItem` grants were made by hand and no script has them. Self-invoke `lambda:InvokeFunction` is hand-made too |
| API Gateway HTTP API | `parkproof-api` (id `tlsmpbft4f`). After the roadmap-2 deploy: 23 routes, 14 anonymous (11 POST plus the 3 status GETs) and 9 JWT-gated (7 POST plus GET on `/sessions/list` and `/me/export`). The deploy adds `push/recurring`, `push/recurring/cancel`, `read-notice` and `GET /read-notice/status/{job_id}`. Hard 30 s timeout; the slow routes poll |
| API Gateway JWT authorizer | id `t1utm6`, issuer = Cognito User Pool |
| DynamoDB: async jobs | `parkproof-jobs` (PK `job_id`). **TTL attribute `ttl`** (confirmed on the live table 9 Nov 2026): 10 minutes for job rows, 2 minutes for the per-IP limiter rows (`RL#<route>#<ip>#<minute>`), 2 days for the deletion markers (`DEL#<sub>`: `kind: 'account-deleted'`, `deleted_at` and `state`, `deleting` until every record row is gone, then `rows_deleted`; written by `/me/delete` before it deletes anything and removed again when a later step fails; the server treats one past its `ttl` as gone, and the status routes serve UUIDs only, so a marker can't be read through them). Made by hand; no script creates it. `JOBS_TABLE` overrides the name |
| DynamoDB: records | `parkproof-sessions` (PK `userId`, SK `sessionId`, a `rev` attribute for the conditional merge) |
| DynamoDB: push | `parkproof-push-subscriptions` (PK `device_id`, TTL on `expires_at`, 90 days after the last renewal; tombstone rows keep only a hash of a dead endpoint). `setup-push.sh` |
| EventBridge Scheduler | One-shot `parkproof-push-<session uuid>-<n>` (`at()` in UTC, at most 6 per record) and weekly `parkproof-push-r-<rule uuid>-<0\|1>` (`cron()` in the rule's IANA zone, `EndDate` 90 days out, `ActionAfterCompletion: DELETE`), both in the `default` group, targeting this Lambda through `parkproof-push-scheduler-role` (`parkproof-push-scheduler-invoke`, invoke only). `setup-push-scheduler.sh` |
| Cognito User Pool | `ap-southeast-2_fBbsYa7VM`; App Client `5ldgcdf1qol1qje9h55inl9pq9`; Hosted UI `parkproof-<ACCOUNT_ID>.auth.ap-southeast-2.amazoncognito.com` (Apple and Google federation) |
| Apple Sign-in identifiers | App ID `au.com.parkproof.app`, Services ID `au.com.parkproof.signin`, Key ID `43627FRVZ2` (Team `L89J489GL4`). Rotated 2026-05-22 from `tech.dsouza.parkproof`; the old key `5N98KL6J88`, Services ID and App ID can be revoked |
| S3: static hosting | `parkproof-app-<ACCOUNT_ID>` (private; CloudFront OAC only). Landing at `/`, the PWA at `/app/`, `/verify/` (9 locales), `/accuracy/` |
| S3: evidence photos | `parkproof-evidence-<ACCOUNT_ID>` (private; per-user `{sub}/` prefixes; presigned `PUT` only; reads go through `/photos/materialize`). Versioned, so every photo sweep deletes by version id (`deleteObjectsUnder` in `lambda/cloud-sync.js`), and the lifecycle rule from `setup-evidence-versions.sh` deletes old versions a day after they stop being current |
| S3: user feedback | `parkproof-user-feedback-<ACCOUNT_ID>` (private; `YYYY-MM-DD/{uuid}.json`; 730-day lifecycle; AES256; the Lambda may only `PutObject`). `setup-feedback-bucket.sh` |
| KMS asymmetric key | `alias/parkproof-evidence-signing` (ECDSA P-256, `Sign` only, digest mode). Public key at `/parkproof-public-key.pem` and embedded in `lambda/index.js` (a test keeps them equal) |
| CloudFront | Distribution `E33V8DMM3LQACG` (comment `parkproof-cdn`) for `www.parkproof.com.au` and the legacy `parkproof.dsouza.tech`; OAC `parkproof-oac` (`E3JE1OX4WHEIWK`); viewer-request function `parkproof-uri-rewrite` (`scripts/_cloudfront-uri-rewrite.js`) |
| ACM certificate (us-east-1) | `www.parkproof.com.au` + `parkproof.com.au` (`8257fd02-fcc0-4958-a092-7e5a3d07fa57`), DNS-validated on Cloudflare. A legacy cert for `parkproof.dsouza.tech` (`3442f3b7-aa80-40ec-b580-331487b7b0cd`) was kept for the cutover |
| DNS | Cloudflare (`jake` + `nova` for `parkproof.com.au`; `kenia` + `woz` for `parkproof.au`). Page Rules redirect to the canonical. Crazy Domains is registrar only |
| Email | Titan, `hello@parkproof.com.au` (MX, SPF and DKIM in Cloudflare). The free trial was due to end 20 Jun 2026; this file doesn't record the plan since |
| CloudWatch logs | `/aws/lambda/parkproof-sign-translator`. Kept 90 days, which the privacy policy promises (`setup-log-retention.sh`; checked live on 15 Nov 2026) |
| Alarms | AWS Budgets `parkproof-monthly` (\$25 a month). CloudWatch `parkproof-anthropic-usage` on the `parkproof-anthropic-calls` metric filter (`anthropic-usage-alarm.sh`; it counts `anthropic_call=`, `appeal_call=` and `notice_call=`. The live filter predates `notice_call=` until the script is re-run, a go-ahead deploy step) |

Region: `ap-southeast-2` (Sydney). Account: `<ACCOUNT_ID>` (`aws sts get-caller-identity`).

## Deploy scripts

All in `scripts/`. Never run any of them, or call AWS, without the owner's go-ahead.

| Script | What it does |
|---|---|
| `deploy.sh` | Stages and zips the Lambda in a temp folder outside the repo (`npm ci --omit=dev` there; `lambda/node_modules` in the tree is never touched), checks the package, moves the runtime to Node 22, updates the code and merges env vars (never deletes one), ensures every route and permission, re-cuts the PDF fonts when fontTools is installed, builds the frontend with `VITE_FEATURE_WORKDAY=false` (or `true` only with `DEPLOY_ALLOW_WORKDAY=1`), layers the landing and the SW shim into `dist/`, strips CR from every PEM, syncs to S3 with `--delete` and invalidates CloudFront |
| `deploy.sh --package-only` | Builds and lists the Lambda package only. No `.env`, no AWS call. The rehearsal for the real thing |
| `_deploy-staging.sh` | Temporary Greenfield preview: builds under an obscure base path and syncs only that prefix (noindexed). Same workday rule as `deploy.sh`. A full `deploy.sh` sync deletes the prefix |
| `setup-auth.sh` | One-time: Cognito pool, app client, Hosted UI domain, sessions table, evidence bucket, JWT authorizer; writes `scripts/.aws-resources`. **Never re-run it for an IAM fix:** it rewrites `.aws-resources` from scratch (dropping the VAPID, push and feedback lines) and resets the app client's identity providers to COGNITO only, which cuts Apple and Google sign-in |
| `setup-signing.sh` | One-time: the KMS key, `kms:Sign` on the role, exports `public/parkproof-public-key.pem` |
| `setup-feedback-bucket.sh` | One-time: the feedback bucket and its write policy |
| `setup-push.sh` | One-time: VAPID keys (never regenerated: that would orphan every subscription) and the push table |
| `setup-push-scheduler.sh` | One-time: the scheduler role and the Lambda's Scheduler and PassRole policy. Also edits `.aws-resources`; for an IAM-only fix, `put-role-policy` the document instead |
| `setup-jobs-table.sh` | Adds `dynamodb:DeleteItem` on `parkproof-jobs` (`parkproof-jobs-delete`), which `/read-notice/status` and `/me/delete`'s marker removal need. Run (deploy checklist 6.1): checked live on 15 Nov 2026, the role has `dynamodb:DeleteItem` on `parkproof-jobs` |
| `setup-log-retention.sh` | Sets 90-day retention on the Lambda's log group and reads it back. Deletes older logs, launch day included; export first. Run (deploy checklist 6.2): checked live on 15 Nov 2026, the log group keeps 90 days |
| `setup-evidence-versions.sh` | Lets the Lambda role delete old photo versions (`parkproof-evidence-versions`: `s3:ListBucketVersions`, `s3:DeleteObjectVersion` on the evidence bucket) and sets the bucket's lifecycle rule `delete-old-photo-versions` (old versions deleted a day after they stop being current). Stops, changing nothing, if the bucket has another lifecycle rule. Run it before deploying `fix/before-test-week`: without it every photo sweep logs `[parkproof.s3] AccessDenied` and deletes only the current photos. Not yet run |
| `harden.sh` | One-time: CORS lockdown, OAC, private bucket origin. Security-critical; inspect before re-running |
| `set-throttle.sh [burst] [rate]` | API Gateway limits (default 100 burst, 25 a second). The account's Lambda concurrency cap of 10 is the real cost ceiling |
| `billing-alarm.sh`, `anthropic-usage-alarm.sh` | The two alarms above |
| `check-schema-compiles.mjs` | One tiny real Anthropic call per structured-output schema (see Claude API choices). Before every deploy |
| `eval-accuracy.mjs` | The accuracy benchmark harness (T9; `eval/README.md`). `eval/corpus/` is still empty |
| `smoke-test-auth.mjs`, `send-test-push.mjs` | Live checks of the auth routes and of one push |
| `screenshots.mjs` | Playwright harness that regenerates `docs/screenshots/*.png` (last run 25 May 2026, before the green identity) |
| `teardown.sh [--confirm]` | Dry run by default (it reads only the account id). `--confirm` removes everything the setup and deploy scripts create: every `parkproof-push-*` schedule (and a hand-made `parkproof-warmer`), CloudFront and its function, the OAC, the API, the Lambda, its log groups, the usage alarm, its topic and the dashboard, the Cognito pool and domain, the three tables, the app, evidence and feedback buckets (emptied first, old versions included), the KMS key (scheduled for deletion after 7 days, the minimum) and both roles (inline policies deleted first). Keeps the budget alarm and `.aws-resources`. A lookup that fails with anything but AWS's not-found error (a missing permission, throttling, an expired sign-in) stops the run and never reads as "nothing to delete", and the app bucket goes only when no distribution still uses it as an origin (a freed bucket name could be claimed and served on the site's domain). `scripts/teardown.test.mjs` runs it against a fake AWS |

The deploy itself: follow [`docs/build/deploy-checklist-roadmap-2.md`](docs/build/deploy-checklist-roadmap-2.md), from a clone outside Dropbox.

## CloudWatch logs

Structured prefixes worth knowing:

- `[parkproof]`: per-request timing. Sign reads: `preflight=Nms model=X mode=translate|refresh tz=Y image_b64_len=Z`, then `anthropic_call=Nms stop=… usage={…}`. Notices: `notice_call=…`. Appeals: `appeal_preflight=…`, `appeal_call=…`.
- `[parkproof.feedback]`: "Did we read this right?" events: `{verdict, feedback_id, timestamp}` plus the whitelisted context (confidence, had_clarification, chosen_label, duration_minutes, observations_count, rules_excerpt, scanned_hour_local, is_refresh, requires_ticket, ticket_acknowledged, payment_methods, requires_disabled_permit, disabled_permit_acknowledged, is_permit_zone, permit_area, permit_zone_acknowledged, sign_status, sign_issues_count, is_area_sign, recurring_restrictions_count).
- `[parkproof.user_feedback]`: free-text feedback `{id, timestamp, message, email, page, user_agent, app_version, locale, sessions_count, is_signed_in}`, mirrored to S3. `[parkproof.user_feedback.s3_error]` means the mirror failed.
- `[parkproof.signing]`: `sign=Nms key=… session_id=… schema=…`, and `rejected code=… field=…` for a 400.
- `[parkproof.job]`: job done or error, and `delete after read failed` / `expired-row delete failed` on the notice route.
- `[parkproof.push.*]`: `subscribe`, `schedule`, `cancel`, `recurring`, `recurring_cancel`, `dispatch.ok`, `dispatch.failed`, `dispatch.stale`, `recurring.skip` and their `not_owner`, `not_subscribed` and `error` variants.
- `[parkproof.ratelimit] check failed, allowing`: the limiter failed open (usually IAM).
- `[parkproof.me.delete]`: Delete forever (`/me/delete`), each line with `user=<sub>`. `marker=written deleted_rows=N deleted_objects=N cognito=deleted|already_deleted|skipped` when it worked (the marker stays two days). Errors: `marker write failed, nothing deleted: …` (the first step: nothing was touched, and the phone is asked to try again) and `marker update failed: …` (it couldn't mark every row gone, so it stops there, and the marker goes as for any later step). After a later step fails: `delete failed (<error name>), marker removed` (a warning: the account works again everywhere), or the error `delete failed (<error name>), marker removal failed after 3 tries: …`, which leaves every device of an account that isn't deleted refused and signed out until the marker lapses after two days (deleting the `DEL#<sub>` row from `parkproof-jobs` ends that sooner).
- `[parkproof.account]`: deleted accounts on the other routes. `refused route=… user=<sub>` at each 410 `ERR_ACCOUNT_DELETED` (an expected answer, never logged as a handler error), with ` resweep_objects=N` (or `failed`) when a refused upload or presign swept the account's photos again. Errors: `resweep failed route=… user=…: <name>` and `row delete after refusal failed user=… record=<id>: <name>` (a row an upload wrote under the deleted account is still there). The warning `marker check failed, allowing: …` means the marker read failed and the request was served anyway (usually IAM on `parkproof-jobs`).
- `[parkproof.s3]`: photo sweeps on the versioned evidence bucket. `AccessDenied deleting old photo versions: deleted the current photos only. Run scripts/setup-evidence-versions.sh.` (the role lacks `s3:ListBucketVersions` or `s3:DeleteObjectVersion`: old versions stay until the lifecycle rule removes them), and `N of M versions not deleted: <codes>` before the sweep stops with an error.

**Useful Logs Insights queries** (log group `/aws/lambda/parkproof-sign-translator`):

```
# Free-text user feedback, newest first
fields @timestamp, @message
| filter @message like "[parkproof.user_feedback]"
| parse @message /"message":"(?<msg>[^"]+)"/
| parse @message /"email":"(?<email>[^"]+)"/
| parse @message /"page":"(?<page>[^"]+)"/
| sort @timestamp desc
| display @timestamp, page, email, msg
| limit 50
```

```
# Verdict counts (overall accept rate)
fields @timestamp, @message
| filter @message like "[parkproof.feedback]"
| parse @message /"verdict":"(?<verdict>[a-z]+)"/
| stats count() as events by verdict
```

```
# Retake rate by model confidence: high confidence + retake = prompt regression
fields @timestamp, @message
| filter @message like "[parkproof.feedback]"
| parse @message /"verdict":"(?<verdict>[a-z]+)"/
| parse @message /"confidence":"(?<confidence>[a-z]+)"/
| stats count() as events, sum(verdict = 'retake') as retakes by confidence
| display confidence, events, retakes, retakes / events * 100 as retake_pct
```

```
# Failure rate by hour of day at the sign
fields @timestamp, @message
| filter @message like "[parkproof.feedback]"
| parse @message /"verdict":"(?<verdict>[a-z]+)"/
| parse @message /"scanned_hour_local":(?<hour>\d+)/
| stats sum(verdict = 'retake') as retakes, count() as total by hour
| sort hour
```

```
# Top failing rule patterns
fields @timestamp, @message
| filter @message like "[parkproof.feedback]"
| filter @message like "\"verdict\":\"retake\""
| parse @message /"rules_excerpt":"(?<rules>[^"]+)"/
| stats count() as retakes by rules
| sort retakes desc
| limit 20
```

```
# Does clarification (stacked or arrow signs) raise the retake rate?
fields @timestamp, @message
| filter @message like "[parkproof.feedback]"
| parse @message /"verdict":"(?<verdict>[a-z]+)"/
| parse @message /"had_clarification":(?<clarified>(?:true|false))/
| stats count() as events, sum(verdict = 'retake') as retakes by clarified
| display clarified, events, retakes, retakes / events * 100 as retake_pct
```

```
# Sign-read latency over time
fields @timestamp, @message
| filter @message like "anthropic_call="
| parse @message /anthropic_call=(?<ms>\d+)ms/
| stats avg(ms), pct(ms, 90), max(ms) by bin(1h)
```

```
# Errors and denials (the deploy checklist's watch-window query)
fields @timestamp, @message
| filter @message like /ERROR|Task timed out|ImportModuleError|AccessDenied|not authorized|delete after read failed|ratelimit\] check failed|marker check failed|marker removal failed|push\.recurring\.error/
| sort @timestamp desc | limit 100
```

## Rollback playbook

For when something breaks under live load and you need to recover without thinking it through from scratch. For the roadmap-2 deploy, the checklist's section 3 comes first: it deletes the four new routes and the weekly cron schedules before main is redeployed, because main's Lambda would answer those routes with a 202 and fail on every weekly firing.

### Triage first: match the symptom to the fix

| Symptom | First thing to check | Likely fix |
|---|---|---|
| 5xx on `/sign-translate` | `MSYS_NO_PATHCONV=1 aws logs tail /aws/lambda/parkproof-sign-translator --follow` | Lambda regression: revert, or redeploy the previous Lambda code |
| Every scan fails with a 400 from Anthropic | `[parkproof]` lines; `node scripts/check-schema-compiles.mjs` | A schema the API won't compile. Revert the schema change |
| Slow scans (over 30 s) | Anthropic status page and `anthropic_call=` in CloudWatch | Upstream issue: wait and post a status. Or async polling broke: revert |
| Broken landing page | `curl -sI https://www.parkproof.com.au/ \| head` | Bad deploy: revert and redeploy. Or an invalidation still in flight (wait 5 min) |
| PWA users on a stale shell | The service worker pins the old `index.html` | They need to close and reopen the app; new visitors are fine |
| Sign-in broken | Cognito console, pool `ap-southeast-2_fBbsYa7VM`, recent changes | Config drift: restore in the console; auth changes can't be git-reverted |
| `429 Too Many Requests` | `aws apigatewayv2 get-stage --api-id tlsmpbft4f --stage-name '$default'` | Throttle hit: `scripts/set-throttle.sh 200 50` |
| `AccessDenied` or `not authorized` in the logs | The deploy checklist's IAM simulator (4.4) | A missing grant. Add it with `put-role-policy`; never re-run `setup-auth.sh` |
| Costs spiking | Cost Explorer by service; the Anthropic console | Usually Lambda invocations or Claude calls. Disable the API stage if extreme |

### Frontend rollback (most common)

The site is static files in S3 behind CloudFront. Rollback = redeploy an earlier commit.

```bash
git log --oneline -10
git revert <bad-sha>            # a NEW commit on top; never reset --hard and force-push
./scripts/deploy.sh             # about 3 min including the invalidation
git push                        # so origin matches what's live
```

`main` is shared with `origin`; `git revert` keeps the audit trail.

### Lambda rollback (rare: most regressions are frontend)

`deploy.sh` never publishes Lambda versions, so `list-versions-by-function` probably shows only `$LATEST` (the checklist's 4.11 optionally publishes one before a deploy). The reliable rollback is to redeploy the previous commit:

```bash
git checkout <good-sha> -- lambda/
./scripts/deploy.sh
git checkout HEAD -- lambda/     # restore the working tree afterwards
```

### What can't be rolled back with git

These are stateful and need a forward fix:

- **Cognito User Pool config**: schema, federation providers, callback URLs. Use the console history.
- **DynamoDB data**: records merged by the new server code stay merged. Revert app code that needs a new shape, then redeploy code that handles the old one.
- **Weekly cron schedules** (`parkproof-push-r-*`): they outlive a code rollback and keep firing until their `EndDate`. Delete them by hand (checklist section 3).
- **The Lambda runtime**: `deploy.sh` moves it to Node 22 and main's script has no runtime step. Don't move it back.
- **KMS key and the published public key**: never roll the signing key or change `parkproof-public-key.pem` once published. If the key is ever compromised, revoke it and publish a new one (a separate incident process).
- **S3 bucket policy and CloudFront OAC**: `harden.sh` is idempotent but security-critical; inspect in the console first.
- **Signed parts**: KMS signatures are permanent. `lambda/addendum-schema.js` must stay compatible so older Lambdas accept the same kinds.

### Comms

If the bug is user-facing during a launch window:

1. **Within 5 min**: acknowledge it where you launched ("hitting a snag, investigating"). Silence is worse than honesty.
2. **Within 15 min**: edit the post to flag the issue at the top.
3. **After the fix lands**: confirm it and thank whoever flagged it.
4. **The in-app feedback form** is the best signal. Tail it with the user-feedback query above.

### Pre-launch checklist

- [ ] Last deploy on green CI: `gh run list --limit 3`
- [ ] `node scripts/check-schema-compiles.mjs` prints COMPILES three times
- [ ] Smoke test on prod: scan a real sign, log a record, I've left, Check signatures, export a PDF, read a notice, draft an appeal. Under 3 minutes
- [ ] Logs Insights queries above open in a tab, and Cost Explorer (month to date) in another
- [ ] A phone with the PWA installed nearby

## Gotchas

- **Dropbox locks (EBUSY).** The canonical folder is in Dropbox, and Dropbox holds file handles on anything it is syncing. Vite rewrites its dependency cache (`node_modules/.vite`) and compiled config (`node_modules/.vite-temp`) on start, and a build rewrites `dist/`; inside Dropbox those writes can fail with EBUSY. `deploy.sh` used to `rm -rf lambda/node_modules` and failed the same way, which is why it now packages the Lambda in a temp folder. Run the dev server, builds and every deploy from a clone or worktree outside Dropbox (this build's worktrees are under `%USERPROFILE%\Downloads\pp-wt\`; the deploy checklist's stage 2 makes a deploy clone), or pause Dropbox syncing first. OneDrive has the same locks.
- **`deploy.sh` stages the Lambda package outside the repo.** It copies `lambda/` without `node_modules` and tests to a `mktemp` folder, runs `npm ci --omit=dev` there, zips it (`zip`, else PowerShell's `Compress-Archive`, preferring PowerShell 7), and refuses a package without `index.js`, `package.json` or `node_modules` at the top, or over 50 MB. The Windows `aws.exe` gets the zip's Windows path via `cygpath -w`. `--package-only` stops there and keeps the zip for inspection.
- **`DEPLOY_ALLOW_WORKDAY`.** `deploy.sh` and `_deploy-staging.sh` read it from the invoking shell before sourcing `.env` and `scripts/.aws-resources`, make the result read-only, and pass `VITE_FEATURE_WORKDAY=true|false` explicitly on the build command. `vite.config.ts` keeps any `VITE_*` value the environment already has, so a `.env` line can't override it (`scripts/vite-env-precedence.test.mjs`, `scripts/deploy-scripts.test.mjs`, `src/lib/features-build.test.ts`). With T6b and T6c merged, `DEPLOY_ALLOW_WORKDAY=1` ships the whole workday UI. Never set it until every workday key in `docs/legal-review-queue.md` is approved; no lawyer is engaged.
- **The i18n inject order.** The committed locale files are generated by the roadmap-2 inject scripts, run on top of the evidence-chain build's output in this order: `fix_push`, `t6a`, `t8`, `t3`, `t5`, `t2`, `t4`, `t7`, `t6bc`, `fixlist_final`, `copy_pass`, `t10_review`, `last_lows`, `delete_hardening`, `android_install`, `pdf_windows`, `audit_answers`, `audit_language`, `audit_a11y`, `audit_leftovers` (`node scripts/_i18n_inject_<name>.mjs`). A script writes its own text for every key it owns, whatever is there (`setOwned`), so re-running one undoes any later edit to those keys, including in-place fixes from a language review. Run one again only to change its own keys, and diff `src/locales/` afterwards. The copy pass runs after the task scripts and wins on any key it overwrites; `t6bc` and `fixlist_final` check their keys against the copy-pass files before writing. The T10 translation review runs after the task scripts and the copy pass: its corrections are in `scripts/t10-review/<locale>.json`, and a reviewed key that the copy pass also overwrites carries the reviewed text in the copy-pass file too (the script checks), so running the copy pass again changes nothing. `last_lows`, `delete_hardening`, `android_install`, `pdf_windows`, `audit_answers`, `audit_language`, `audit_a11y` and then `audit_leftovers` run after it. `delete_hardening` owns its keys (`privacy.rightsDelete` among them, rewritten in place). `android_install` owns the Android install hint's three keys (`installPrompt.androidTitle`, `androidBody`, `androidDismiss`). `pdf_windows` owns the words around the PDF's Windows commands (`pdf.signature.verifyHeader` and `verifyWindows`; `t2` still carries the old `verifyWindows`). `audit_answers` owns the answer card's `result.answer.*` keys and the rewritten `result.permit.noStandardApplies` (`t4` still carries the old one, and the old `result.permit.standardKicker`, which nothing shows any more; nor does anything show `result.permitRequired.kicker` and `result.permitRequired.header` since the accessible bay's block moved into the answer card). `audit_language` owns the result screen's scope headings (`result.scope.*`), the accessible parking symbol's name (`result.symbol.accessible`) and `privacy.anonymousScanLanguage`. `audit_a11y` owns History's storage notice (`history.storageEvicted_one` and `_other`, `history.storagePhotos_one` and `_other`, audit A11Y-09). `audit_leftovers` runs last and owns the accessible permit's question from the holder's side (`result.permit.accessibleHolderQuestion`; `t4` and the T10 review still carry the old `result.permit.accessibleQuestion`, which nothing shows any more) and the accessible bay's warning with no amount (`result.permitRequired.copyNoAmount`, shown outside Victoria; the Victorian line stays `result.permitRequired.copy`, which no script owns), both legal (audit F28). It checks that the warning opens and ends as the Victorian line does, with no amount and no state in any language, and, unlike the scripts before it, keeps each locale file's line endings. Each refuses to run when a copy-pass or T10 review file carries one of its keys, as `last_lows` does for its own. After re-running any earlier script, run `t10_review`, `last_lows`, `delete_hardening`, `android_install`, `pdf_windows`, `audit_answers`, `audit_language`, `audit_a11y` and `audit_leftovers` again, in that order; `t7` refuses to run on keys the review changed (its own-key guard) rather than writing its old text back. **Never re-run the T0a to T1b scripts** (`_t0a`, `_t0b1`, `_t0b2`, `_t0b3`, `_t1a`, `_t1b`): their text predates the language review in `b8c88eb`, and re-running them writes the pre-review translations back. The older one-off injectors (`_i18n_inject_about*.mjs`, `_end_session*`, `_user_feedback`, the `.py` ones) aren't part of the order; don't run them either. Every script is idempotent, aborts before writing if any locale's keys, `{{vars}}` or `<tags>` differ from English, and has `--list` (prints its keys, marks `legal` ones, writes nothing). New keys need a new script for the task, appended to the order.
- **The copy lint** (`src/lib/copy-lint.test.ts`) fails the build on an em-dash in any locale string, any `.tsx` string or any `.ts` string literal; on banned wording ("session", "reset", "verified record" and the rest) in English strings, JSX text and error messages; and on an em-dash or "verified record" in the landing pages. Comments are exempt.
- **The website's colours are measured** (audit INT-03, INT-04, INT-15). `src/lib/landing-a11y.test.ts` and `src/lib/verify-pages.test.ts` read the landing's and the /verify pages' own stylesheets (`src/lib/test-support/static-page.ts`) and check each text colour at 4.5:1 or more on what it sits on, translucent layers and glows included. The /verify pages are generated: edit `scripts/_build_verify_pages.py`, run it, then run it with `--check`; never edit a page. The landing's token names run the other way from the app's (its `--ink-900` is near-white), so never copy a colour token across. The landing's header drops its wordmark under 360 px (RESP-02), and /verify's language chip sits in the page under the header, its close button 44 px and labelled in the page's language (RESP-01).
- **Tailwind reads every file git keeps**, tests and Markdown included, for class names. A word in a comment or a doc that is also a utility's name adds that utility to the app's stylesheet, and every chunk that imports it gets a new hash: a test comment naming a CSS property did it once (`76f8a87`). A test or a doc that has to name such a property can say it in other words. After editing a doc, a build whose CSS file is byte for byte the one before shows nothing leaked.
- **`.gitattributes` keeps `*.pem`, `*.mjs` and `*.sh` LF.** `core.autocrlf=true` is set system-wide on this machine. A CRLF `.sh` breaks bash, a CRLF shebang breaks Node and Vitest, and a CRLF PEM made the live key 182 bytes against 178 in the repo. Merging the rule doesn't rewrite files already checked out; `deploy.sh` strips CR from every PEM in `dist/` anyway. Clone with `-c core.autocrlf=false` for deploys. `*.png` and `*.ico` are marked binary.
- **The app icons are committed, and a deploy ships only what git has.** `public/pwa-64x64.png`, `pwa-192x192.png`, `pwa-512x512.png`, `maskable-icon-512x512.png`, `apple-touch-icon-180x180.png` and `favicon.ico` are made from `public/parkproof-app-icon.svg` by `npx pwa-assets-generator` (`pwa-assets.config.ts`); remake and commit all six after changing that SVG. They used to be gitignored and made on one machine, so every deploy from the fresh deploy clone (10 Nov 2026 on) shipped none, and `--delete` removed the old ones. Each icon URL then fell through to `index.html` (HTML with a 200), Chrome found no usable icon and made no install offer (the missing Install card of 28 Nov), reminders lost their icon and the iPhone Home Screen got a screenshot. `src/lib/app-icons.test.ts` fails on a checkout without them, and the post-deploy check is `curl -sI https://www.parkproof.com.au/app/pwa-192x192.png` answering `image/png`.
- **The dev signer is ephemeral.** `npm run dev` makes a fresh P-256 key per dev-server process (kept on `globalThis` across config reloads, never written to disk). After a restart, parts signed by the previous key can't be extended: the server answers `ERR_PARENT_SIGNATURE` and the phone marks the part "couldn't be signed". Test chains with fresh records. Dev-key parts are never shown as valid, and a share link signed with one reads as changed in production builds.
- **PDF fonts are cut to size.** `scripts/_subset_pdf_fonts.py` cuts each `public/fonts/Noto*.ttf` from the full fonts in `fonts-src/` (gitignored; `--fetch` downloads them), all at regular weight, and makes `src/lib/pdf-symbols.ttf`. Three fonts keep whole alphabets, because drivers type in them (`WHOLE_SCRIPT` in the script): `NotoSans.ttf` has every Latin, Greek and Cyrillic letter, and the Hindi and Punjabi fonts have every joined shape too. Chinese and Korean are too big for that, so `NotoSansSC.ttf` and `NotoSansKR.ttf` have only the characters the locales use. Without `fonts-src/` it re-subsets the committed files in place, which can only drop glyphs. Re-cut after any locale change, at the latest at deploy time from a clone with `fonts-src/` copied in, and run `src/lib/pdf-font-coverage.test.ts`, `src/lib/pdf-shaping.test.ts` and `src/lib/pdf-text.test.ts`.
- **The whole Chinese and Korean fonts are there in pieces.** A driver can type any of 30,000 characters, and the whole fonts are 10 and 6 MB. So `public/fonts/NotoSansSC/` and `NotoSansKR/` hold them in 778 small files, 13.5 MB in all, none of it in the service worker's precache. `pieces.txt` in each folder says what each file has (line 12 is `12.ttf`), the likely characters first and those used together side by side. A PDF downloads that list and only the files its text needs (`loadPieces` in `pdf-fonts.ts`). For a name and a note that is usually about 35 kB on top of the page's own font in Chinese, and 10 kB in Korean. In a PDF in another language the pieces draw all the Chinese and Korean: a font cut to our own strings is for its own language's pages, or a PDF would depend on which one was made before it. Locale changes don't touch the pieces. To group them another way, edit `pieces.txt` and run the script with `--pieces` (about 40 s, needs `fonts-src/`). Every font is asked for with `cache: 'no-cache'`, because it keeps its address when a deploy changes it. With no connection, any copy the browser has will do.
- **Typed text prints in whatever font has it.** jsPDF draws a string in one font. A character that font lacks vanishes without a word (one below U+0100 takes the rest of its line with it), and in Helvetica, the font of the `en`, `it` and `id` PDFs, it turns the whole string into garbage. So `registerPdfFonts` puts `src/lib/pdf-text.ts` on every document. It cuts such a line into words and draws each one in the first font that has it: the page's own, then `pdf-symbols.ttf` (arrows and other keyboard symbols, part of the PDF chunk), then the other Noto fonts and pieces loaded for this text. Widths, line breaks and autotable follow, so PDF code calls `doc.text`, `splitTextToSize` and `getTextWidth` as usual. A line the page's own font can draw goes through jsPDF untouched, byte for byte. What no font has (an emoji, Arabic, Thai) prints as one empty box per visible character, and search and copy still find the character. Two rules. A screen that exports hands `prefetchPdfFont(locale, ...)` everything the PDF prints that isn't our own words (the record, the edited letter), because that is how the right fonts get downloaded; without it, the text prints as boxes (`src/components/pdf-fonts-for-typed-text.test.tsx`). And a PDF test checks that `console.error` was never called, because jsPDF swallows an error thrown while it draws (`jsPDF PubSub Error` on the console) and draws the text its own way.
- **HarfBuzz spells Hindi and Punjabi in the PDFs.** jsPDF draws one glyph per character, in typing order. That misspells both languages (the short i lands after its letter, joined letters come apart), and no check for missing characters can see it. So `pdf-text.ts` draws, measures and wraps those two scripts with the glyphs HarfBuzz gives (`src/lib/pdf-shaping.ts`), in a PDF of any language. Each word carries its own text for search and copy (ActualText). Only a PDF with one of the two in it loads HarfBuzz. `harfbuzz.wasm` (444 kB, about 165 kB compressed) downloads with the font, as soon as a record opens, and the service worker precaches neither. When that download fails, the PDF still comes out, misspelt as before, and the next export tries again. A new script whose letters join or move (Bengali or Tamil, say) needs a font with a `script` in `FONTS` (`pdf-fonts.ts`), its letters in `JOINS` and `CHARACTER` (`pdf-text.ts`) and `JOINERS` (`pdf-shaping.ts`), and an entry in `WHOLE_SCRIPT` and `JOINED` (the font script).
- **Nothing from another site may hold up the app.** A plain stylesheet link holds up the page and its scripts until it arrives. On a weak signal the request is sent and nobody answers, so the app saved on the phone stayed blank, waiting for Google's fonts (with no signal at all the request fails at once, and it opened). So `index.html` loads them as `media="print"` with an `onload` that puts them to use, and the text starts in the fallback fonts. `src/lib/app-shell.test.ts` fails on anything outside that the page waits for. The page's `load` event still waits for the fonts: start nothing a driver needs on it.
- **Locales are not lazy-loaded.** `src/lib/i18n.ts` imports all 9 locale files statically, about 1.4 MB of JSON, which is most of the 1.96 MB main chunk. PDF fonts and the heavy libraries are lazy.
- **vestauth on Windows.** It wraps `dotenv` and stops it filling `process.env`. `vite.config.ts` assigns the parsed values itself (except `VITE_*` keys the environment already has). Don't remove that block.
- **`vite.config.ts` runs from `node_modules/.vite-temp/...`.** `__dirname` points there, so the dotenv loader walks up from `import.meta.url` to find `.env`.
- **Haiku 4.5 supports no thinking** (adaptive or extended; 400 `invalid_request_error`). **`effort: 'low'` works on Sonnet 4.6 and Opus 4.6+ only**, not Haiku 4.5 or Sonnet 4.5. If you change models, re-check both, and re-run `check-schema-compiles.mjs`: the grammar limit depends on the thinking settings.
- **AWS CLI on Windows** is at `/c/Program Files/Amazon/AWSCLIV2/aws.exe`; the scripts prepend it to `PATH`. Git Bash rewrites leading `/` in arguments: use `MSYS_NO_PATHCONV=1` for log group names. Git Bash `/tmp/...` paths mean nothing to the Windows `aws.exe`: use project-relative files for `file://`, or `cygpath -w`.
- **Image quota.** `localStorage` holds about 5 MB. New records keep photos in IndexedDB, but old records still carry data URLs, so `src/lib/image.ts` resizes every photo to at most 1200 px at JPEG 0.82. Quota recovery (`persistWithQuotaRecovery` in `storage.ts`) evicts shared copies first, then strips legacy car photos, then sign and surroundings photos, then evicts the oldest records. It never touches a record still on the home screen or one whose evidence isn't fully signed, and throws `StorageFullError` rather than break that. When it frees space, App says so in a toast that stays until the driver closes it, and keeps the loss for History (`parkproof.storageNotice.v1`) until it is closed there too (audit A11Y-09: the toast used to vanish after 7 seconds and the loss was recorded nowhere). The other toast, a photo that didn't back up, closes itself after 7 seconds, but not while the pointer or focus is on it, nor while a sheet or dialog covers it (`COVERS_TOAST`: anything `aria-modal`, the backup prompt included; it gets its full 7 seconds again when the cover goes, so it never runs out unseen under a sheet), and never replaces a storage notice (`src/components/Toast.tsx`). A `MutationObserver` watches for a cover only while a photo notice shows, and `app-shell.test.ts` fails on a full-screen layer over the toast that isn't `aria-modal`. While a toast shows, it keeps the room it covers clear, so it never hides the control keyboard focus is on (WCAG 2.4.11): it puts that room in `--toast-space` on `<html>`, and `index.css` makes it the viewport's scroll padding and room at the end of the page (`src/lib/app-shell.test.ts`, and `e2e/specs/a11y.android.spec.ts` in a real browser). A sheet is fixed too, so that room can't help it: the toast sits under every sheet and dialog (`z-40` against their `z-50` and the backup prompt's `z-[60]`), so an open sheet covers it, and `app-shell.test.ts` keeps every fixed `inset-0` layer above it. Escape closes it, unless a sheet is open or something open closes on that Escape (`CLOSES_ON_ESCAPE`: an `aria-modal` dialog, or anything marked `data-closes-on-escape`, as the language list is). Its alert region is on the page before its words, and a notice already read out isn't read out again on the next screen: App builds one `toastView` for its four screens, and each toast hands App the notice it read out (`announced`, `onAnnounced`). A new notice on that next screen moves the toast into its region, and React makes a new box: the room is measured again on that box and never cleared in between (clearing it dropped a page scrolled to its end), and focus on the old box's Close goes to the new one (the fourth review: the room stayed measured on the old box, off the page, a screen's height and more). When a photo notice goes (its timer, Close or Escape) with the page at its end, where letting the room go would pull the page down by the notice's height, the room stays until the page is scrolled up far enough that letting it go moves nothing, or the screen changes (the toast unmounts); otherwise, and for the storage notice, it goes at once (the third review, UI-N1). A notice that comes while the room is kept takes it over as it is.
- **`.ics` description newlines.** Use `'\n'`; `'\\n'` writes a literal `\n`.
- **Desktop geolocation is unreliable.** Chrome can return IP-based fixes kilometres off. `SignScanner` treats anything coarser than 100 m as no usable GPS and offers the recent-scans picker instead of the proximity card; workday mode treats it as an unreliable location, so the boundary question always asks.
- **CloudFront propagation takes 3 to 10 min**; bucket policy changes are immediate. Order migrations so the live site never breaks.
- **Social platforms cache OG images.** Force a refresh in each platform's debugger, or share with `?v=N`.
- **CI installs root deps, then `npm ci` in `lambda/`** (`.github/workflows/test.yml`). The Lambda tests import the AWS SDK from `lambda/package.json`. A new subfolder with its own `package.json` needs the same step.
- **happy-dom's `localStorage` defeats `vi.spyOn`.** Swap in a `Storage`-shaped object with `Object.defineProperty(globalThis, 'localStorage', …)` for quota tests (see `src/lib/storage.test.ts`).
- **`vi.mock` with arrow-function constructors fails** (`new Anthropic(...)` throws "is not a constructor"). Use a real class in the mock factory (see `lambda/refresh.test.js`).
- **A mocked module can still load for real.** When two `import()`s of one mocked module overlap, Vitest 4.1 gives the second the real file: a test that opened the record screen twice in a row loaded the real PDF code. Wait in between with `await vi.dynamicImportSettled()`. A load still under way when a file's last test ends fails the whole run with every test passing, so `src/lib/test-support/settle-imports.ts` (a setup file) waits after every test.
- **Cognito `update-identity-provider` rejects an inline private key.** Pass `--provider-details file://apple-idp.tmp.json` with real `\n` escapes (`docs/federation-setup.md`, "Rotating the Apple Bundle ID").
- **Cloudflare's DNS import skips underscore records**, so ACM validation CNAMEs must be added by hand before moving nameservers. Crazy Domains rejects trailing dots in CNAME values and charges for URL forwarding; Cloudflare's Page Rules do it free.
- **S3 CORS must follow domain moves.** After the move to `www.parkproof.com.au` the evidence bucket's `AllowedOrigins` missed it and every presigned photo `PUT` failed silently (2026-05-25). Audit CORS in any domain migration.
- **The OAuth callback path.** Cognito redirects to `/auth/callback`, which only exists because the CloudFront function rewrites it to `/app/index.html`; `handleCallback()` reads `?code=` whatever the path.
- **`performInitialSync` must bump `activesVersion` in `.finally()`**, or a fresh-device sign-in sits on `LandingFeatures`. An earlier `useMemo` fix crashed every view and was reverted (`2db84b8`); re-attempt only with a local repro.
- **jsPDF only embeds data URLs.** `materializeRemotePhotos` in `src/lib/pdf.ts` turns cloud photos into data URLs first, through `/photos/materialize`, at most 4 at a time, and only the photos the PDF draws.
- **`@aws-sdk/client-s3` 3.729+ adds `x-amz-checksum-mode=ENABLED` to presigned URLs**, which breaks browser CORS in a way curl doesn't show. `cloud-sync.js` creates the client with `requestChecksumCalculation` and `responseChecksumValidation` set to `'WHEN_REQUIRED'`. Re-check cross-device photos in a real browser after any SDK bump.
- **Never hand the browser a presigned GET for private storage.** Mobile networks, CORS and SDK changes broke it in three different ways. Route reads through an API endpoint like `/photos/materialize`; presigned `PUT` for uploads is fine.
- **Stale photo URLs in old local records.** Uploads null any legacy photo value that isn't a `data:` URL, and hydration always re-mints. If a device still shows CORS errors on an old URL: sign out, close every tab, reopen, sign in.
- **The notice route must be able to delete rows, and so must a failed `/me/delete`.** `setup-jobs-table.sh` grants `DeleteItem` on `parkproof-jobs` (run; checked live on 15 Nov 2026). Without it, the delete after read fails quietly (`delete after read failed` in the log), notice fields wait for the lazy TTL sweep, and a Delete forever that fails can't remove its deletion marker (`marker removal failed after 3 tries`), so the account's devices are refused for two days.

## Where things are

```
src/App.tsx                        ← the View state machine, home, end-session and departure orchestration, sweeps
src/types.ts                       ← every shared type (records, the chain, stores, notice fields)
src/index.css                      ← Tailwind @theme tokens, the vault background, .gf-card, safe-area utilities
src/components/                    ← screens and sheets. The main ones:
  SignScanner, Clarify, ParkingResult, NoReadableSign      scan → answer (permit answers, gates, unclear signs)
  SignWords                                                the sign's words before saving: lang="en", the accessible symbol as an icon
  SessionLogger, PhotoAngleGrid, BoundaryQuestion          logging a record (condition photos, proof photo, driver)
  ReminderOptions, ReminderStatus, ScheduledRemindersSection   Remind me, push status, booked reminders
  SessionDetail, ChainPanel, EvidencePhotos, DepartureRow  the record screen and its signed parts
  DepartureSheet, AddEvidenceSheet, HandoverSheet, ShareSheet  the sheets
  SessionHistory, ActiveSessionCard, ActiveSessionsList, HomeMenu
  Toast, LanguageSelector                                  App's notices (a storage notice stays until closed) and the language button
  NoticeLookup, AppealFlow                                 "Got a fine? Start here" and the appeal letter
  RecurringReminders, RecurringRuleEditor, RecurringOffer  weekly reminders
  Settings, PushManagementSection, AuthSettings, PrivacyPolicy, AboutFeatures
  SharedLinkView, SharedRecordScreen, SharedFactsPanel     share links and shared copies
  WorkdayStart, WorkdayCard, WorkdayView, WorkdayPdfExport workday mode (flag)
  ui/                                                      Alert, BackButton, Button, Card, Input, Textarea, hit-area (HIT_AREA_44)
src/lib/storage.ts                 ← records, workday and recurring stores, the chain writes, quota recovery
src/lib/storage-notice.ts          ← what quota recovery deleted, kept for History until its Close (audit A11Y-09)
src/lib/evidence-chain.ts          ← chain rules, arrival_context, departure catch-up
src/lib/signing.ts                 ← the per-record signing queue and the sweep
src/lib/verify.ts                  ← the browser verifier
src/lib/photo-store.ts, session-photos.ts   ← IndexedDB photos and getSessionPhoto
src/lib/sync.ts, evidence-merge.ts ← cloud mirror and the client merge
src/lib/claude.ts, api.ts          ← translateSign, refreshInterpretation (both send app_language), draftAppeal, postJsonAndPoll
src/lib/model-text.ts              ← the sign reader's words made ready for the screen: translated scope headings, the accessible
                                     symbol as a piece SignWords draws as an icon, em-dashes as commas (audit F4, F23, F24)
src/lib/permit-answer.ts, profile.ts        ← permits on the result screen and in Settings
src/lib/answer-state.ts                     ← the answer card's state: stop, go, unsure, or go with the condition it names (audit F1, F2, F6), and who is a holder
src/lib/language-list-placement.ts          ← where the open language list goes and how tall it may be: on the screen, above the notice
src/lib/notice-read.ts, notice-match.ts, notice-compare.ts   ← T8
src/lib/recurring.ts, recurring-push.ts, ics.ts             ← weekly reminders and calendar files
src/lib/push.ts, remind-me.ts, alert-reach.ts, notifications.ts   ← push, in-tab reminders, "can this phone alert"
src/lib/share-link.ts, share-receive.ts, shared-record.ts, handover.ts   ← T7
src/lib/workday*.ts, jurisdiction.ts, pdf-workday.ts         ← workday maths, flow, reminders, chain, PDF
src/lib/pdf.ts, pdf-fonts.ts, evidence-bundle.ts             ← PDFs and the evidence file
src/lib/pdf-text.ts, pdf-symbols.ttf                         ← draws what a driver types in whichever font has it; symbols and the empty box
src/lib/pdf-shaping.ts, harfbuzz.ts                          ← Hindi and Punjabi spelling in the PDFs
src/lib/features.ts                ← VITE_FEATURE_WORKDAY
src/lib/back-nav.ts, use-back-nav.ts   ← system back: one stamped history entry per back step (see "App.tsx state machine")
src/lib/screen-scroll.ts, use-screen-scroll.ts   ← the scroll memory: a new screen at the top, back puts a screen where it was
src/lib/use-focus-after-change.ts   ← where focus goes when the tapped control leaves the page (see "App.tsx state machine")
src/lib/backdrop-press.ts           ← useBackdropClose: a sheet closes on a whole tap outside, never while it holds photos or typed text
src/lib/install-offer.ts           ← Android's install offer (beforeinstallprompt, caught from startup by main.tsx) for InstallPromptBanner on Home, and
                                     the menu hint shown instead when none comes within INSTALL_OFFER_WAIT_MS (5 s from startup): only in Android
                                     browsers that make no offer of their own (Firefox, Edge, Opera, DuckDuckGo: isMenuInstallBrowser in platform.ts),
                                     never in Chrome (no offer there means an incognito tab, whose menu has no install item), Samsung Internet (Play
                                     Protect blocks installs from it; isSamsungInternet), the installed app or an app's own browser; a later offer
                                     replaces it. iPhone: IosInstallHint.tsx
src/lib/i18n.ts, src/locales/*.json ← i18next, 9 locales (generated by the inject scripts)
src/lib/deep-link.ts               ← links into the app: reminders, the website's, share links. DEEP_LINK_PARAMS is also what opens with no connection
src/service-worker.ts              ← precache, which page loads it answers (see "Page loads"), push receiver, notification click
lambda/index.js                    ← dispatcher, sign reader, notice reader, appeal, signing, feedback, push
lambda/sign-reading.js             ← normalizeModelOutput, request checks, APP_LANGUAGES and readAppLanguage (no SDK imports)
lambda/addendum-schema.js          ← addendum schemas, caps, canonicalize (shared with the browser)
lambda/recurring-schedule.js, push-tombstone.js   ← weekly cron plans and dispatch; push tombstones
lambda/cloud-sync.js               ← the JWT routes and the server merge
vite.config.ts                     ← dev /api middlewares, the dev signer, .env loader, PWA plugin
scripts/                           ← deploy and setup scripts, i18n injectors, schema check, eval harness
migrations/two-app-architecture/landing-from-claude-design/   ← the landing, /verify/ and /accuracy/
public/                            ← icons, splash, og-image, parkproof-public-key.pem, fonts/ (for the PDFs, Chinese and Korean in pieces), HarfBuzz's licence
eval/                              ← accuracy benchmark corpus (empty) and rubric
docs/build/                        ← roadmap spec, deploy checklist, field-test plan, fix list, translation review
docs/legal-review-queue.md         ← every string a lawyer should read (none read yet)
```

## Status

### Shipped to production (main)

- ✅ Sign translator, clarification for position-dependent signs, photo-quality pre-check, restriction-transition banner
- ✅ Record logger (GPS, reverse geocode, editable address, car photo), driver's note (280 characters, unsigned)
- ✅ Reminders: multi-offset picker, `.ics` with several alarms, in-tab notifications and Web Push through EventBridge Scheduler, booked times on the record screen, cancelled on I've left
- ✅ Evidence PDF, account export PDF, AI-drafted appeal letter
- ✅ History, record screen, delete; live home card; no-sign records; walk-back navigation
- ✅ Cloud sync (opt-in), Apple and Google federation, account export and delete
- ✅ PWA, custom domain, two-app architecture (landing at `/`, app at `/app/`), security hardening, Web Push via EventBridge Scheduler
- ✅ 9 languages including the PDFs (per-locale Noto subsets), time zones from the coordinates
- ✅ Re-check (smart re-scan) by proximity or picker; stepped loading; AI feedback telemetry
- ✅ Brand: the Greenfield vault identity (`44ee7a3`, 30 Jun 2026)
- ✅ The evidence chain, T0a to T1b (merged to main as `12d9318`, field-tested 8 Nov 2026): signed addenda, IndexedDB photos, the browser verifier, chain-aware sync, the departure sheet and signed departure, the signed parts panel, time zones in every PDF, chained signature pages, honest appeal evidence

### On `integration/roadmap-2`, not deployed yet

- ✅ Field-test fixes (`b639e76`, `7b10cc1`): self-healing push registration, one Remind me, iPhone safe area, visible back buttons, "Ended 5:23 pm", pull on return
- ✅ T2: condition photos at parking and on return, proof of payment or permit, the evidence file, verify pages with the chain and photo steps (`2a100f6`)
- ✅ T3: sign status, area signs, permit exceptions, weekly restrictions, the unclear-sign screens (`4168c72`; schema flattened in `789fdc5`)
- ✅ T4: Settings (driver name, up to 3 permits, notifications), permit answers and safeguards, `permit_commitment`, the privacy policy rewrite, the home layout (`e60391c`)
- ✅ T5a and T5b: street sweeping and weekly reminders, on the phone and by weekly push (`86041be`)
- ✅ T7: "Share where the car is" links, read-only shared copies, "Hand the car over" (`5071dba`)
- ✅ T8: "Got a fine? Start here", the notice reader, matching and the factual comparison (`598ffdf`)
- ✅ T9: the accuracy harness, rubric and method page (`d44c191`). No numbers yet: the test corpus is empty, so the in-app link stays off
- ✅ Copy pass and copy lint (`5902506`), overnight fix list (`b63e8ee`: deploy packaging, the workday build switch, the jobs-table and log-retention scripts, privacy accuracy, contrast, `<html lang>`, calendar text in every language)
- 🚩 **T6a, T6b, T6c: workday mode** (`c615e66`, `378c4c6`, merged `09d5c24`). Built, tested, and **off in production** behind `VITE_FEATURE_WORKDAY`. Why: moving a few bays along the same signed stretch doesn't restart a time limit, and under an area sign the car must leave the whole area (Road Rules r205(2), r332, r335). A careless version gets drivers fined and hands councils signed proof of the breach. Every workday string must be read by a lawyer first, and none is engaged. VIC and QLD only, when it does ship
- ✅ T10 items 1, 2 and 5: the language review of every new string in 8 locales and the /verify pages (`scripts/t10-review/`, applied by `scripts/_i18n_inject_t10_review.mjs` and `scripts/_build_verify_pages.py`), these docs, and the legal review queue
- ⏳ T10 items 3 and 4: the About page and the landing (waiting on the redesign choice)

### On `fix/audit-p0-p1`, not deployed

The design audit of 27 Dec 2026, on top of main at `192f5f3`: its P0 and all 17 P1 findings, with F6, F23 and F24. A11Y-05, the other P2 and P3 findings and redesign A (`docs/design/redesign-2026-11/`) come later.
- ✅ The answer card (F1, F2, F6): the headline names the sign's own condition (an accessible bay, a permit zone, paying) and holds its question and tick box; each answer says whom it is for ("Without a permit", "With your permit") instead of "Standard answer"; in a permit condition the leave-by time shows only on a usable saved permit's own line; an unsure reading says "probably" (`src/lib/answer-state.ts`)
- ✅ The reader's words (F4, F23, F24, A11Y-06): every reading sends `app_language`, so the side question, the notes and the heads-up come back in the app's language; the scope headings are translated, the accessible symbol is an icon, em-dashes go (the sign prompt itself has none), and English text is marked `lang="en"`. A11Y-06's dates part stays open: every date is still en-AU and unmarked in every language, for F25 and redesign A's second tier (only History's storage notice marks its date as English). The prompts changed: before deploying, `node scripts/check-schema-compiles.mjs`, a few real scans in two or three languages and at a permit zone, and a real appeal draft from a record with notes in another language
- ✅ Accessibility (A11Y-01 to -04, -07 to -11, RESP-03): a focus ring that shows on every surface, readable text fields and Delete forever, failures read out as they come, the language button named by the language it shows, sheets that close only on a whole tap outside and never throw away photos or typed text, the storage notice kept in History, and an installed app that turns with the phone
- ✅ The website (INT-03, INT-04, INT-15, RESP-01, RESP-02): the link to /verify readable and in the footer too, the captions at AA, a header that fits a 320 px phone, and /verify's language chip under the header with a close button that hands focus on to the language list
- ✅ The reviews of these fixes (27 Dec 2026): the permit lines go only to a checked holder and never after No, no "may allow more time" under the red line or at a clearway, the storage toast never hides focus on the page, headlines keep their words whole at 320 px, the accessible symbol has its wheel, the weekly reminder sheet keeps typed text, a re-check's language line asks only for the heads-up, and the language list's focus ring shows on all sides
- ✅ The delta review of the review fixes (28 Dec 2026): a holder keeps their time when it is also the heads-up (it can be a clearway's start), the storage notice sits under every sheet and is read out once, Escape closes it unless something open closes on that Escape, no "With your permit" card under the red line unless it asks the question, "may allow more time" also stays away from no parking, loading and bus zones and street sweeping in the rules, the welcome screen's language list stays on screen, and the headline gives Hindi, Punjabi and Vietnamese taller lines and no longer ends on the zone's number or one character alone (`text-wrap: pretty`; a browser without it wraps as before)
- ✅ The fourth review (28 Dec 2026): a new notice over one that followed the driver to the next screen keeps the room it covers and focus on its Close, and the field test plan, the legal queue and these notes claim only what the code does
- ✅ What the reviews left (28 Dec 2026): the zone's tick makes a holder, with the holder's answer and time, where the app can't check the area (the owner's rule after R4-UI-2); at a zone that excepts accessible permits the accessible Yes needs no zone tick and signs no zone claim; the unclear-sign banner doesn't repeat the reason the card gives; the accessible permit's question is asked from the holder's side and Victoria's fine shows only in Victoria (F28, new legal strings by `audit_leftovers`); a photo notice waits while a sheet covers it, and one that goes at the page's end keeps its room until the page is scrolled away (UI-N1); the welcome header holds to the content column, and the open language list is never wider than the screen and opens where every row can be reached above the notice without scrolling the page (RESP-05)

### Numbers (9 Nov 2026, at `09d5c24`)

- Tests: 168 files, 3,037 tests (`npx vitest run`, which includes `lambda/**` and `scripts/**/*.test.mjs`).
- Bundle (`npx vite build`, workday flag unset, so off): main chunk 1,964.55 kB minified, 516.75 kB gzipped, most of it the 9 inline locale files (about 1.4 MB of JSON). Lazy chunks include the PDF code (457 kB, 148 kB gzipped), html2canvas (200 kB), ics (72 kB) and the cloud sync code (96 kB). 52 precache entries, 4,339 KiB.

### Later

- ⏳ AI feedback Layer 3: opt-in photo capture for systematic failures
- ⏳ Citywide parking map: needs a share toggle, a viewer and the cold start solved
- 🤔 Voice confirmation: considered and deferred (the phone is already in hand at the sign; `docs/features.md`)
- ⛔ Council appeal auto-submit: blocked by council captchas and no public APIs
