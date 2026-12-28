#!/usr/bin/env node
/**
 * ParkProof — end-to-end smoke test for the auth + cloud-sync routes.
 *
 * Drives a fresh user through the whole loop, against the LIVE deployed API:
 *   1. Sign up with a throwaway email                       (Cognito)
 *   2. Auto-confirm the user via AdminConfirmSignUp         (Cognito admin)
 *   3. Sign in to obtain an idToken                         (Cognito SRP)
 *   4. POST /sessions/upload — write one fake session       (DynamoDB)
 *  4b. POST /sessions/upload again, changed: rev 2           (DynamoDB, conditional write)
 *   5. GET  /sessions/list  — verify the session is there   (DynamoDB)
 *   6. POST /photos/presign — request a presigned upload    (S3)
 *   7. POST /sessions/delete — remove the session           (DynamoDB + S3)
 *  7b. POST /sessions/upload after the delete: 409           (DynamoDB, the tombstone)
 *  7c. GET  /sessions/list: the id in deleted only           (DynamoDB)
 *  7d. POST /photos/presign after the delete: 409            (DynamoDB + S3)
 *  7e. POST /photos/materialize after the delete: null       (DynamoDB)
 *   8. POST /me/delete — nuke the test account              (Cognito + DDB + S3)
 *
 * Steps 4 to 8 are in scripts/smoke-test-auth-steps.mjs, which
 * lambda/smoke-test-steps.test.js runs against the Lambda's own handler, so
 * what they expect is what the server code answers. Run this script itself
 * only by hand, after a deploy, with the owner's go-ahead: it signs up a
 * user on production.
 *
 * Pass = every step returns the expected shape and the final delete cleans
 * everything up. Failures throw with a step number for quick diagnosis.
 *
 * Reads resource IDs from scripts/.aws-resources (written by setup-auth.sh)
 * and the deployed API URL from $VITE_API_URL or the discovered Gateway.
 *
 * Run with:   npm run smoke-test:auth
 */

import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import cognito from 'amazon-cognito-identity-js'
import { deleteTestAccount, makeCallApi, runRecordSteps } from './smoke-test-auth-steps.mjs'

const { AuthenticationDetails, CognitoUser, CognitoUserPool } = cognito

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

// ─── Config discovery ────────────────────────────────────────────────────
const resourcesPath = join(ROOT, 'scripts', '.aws-resources')
if (!existsSync(resourcesPath)) {
  console.error('✗ scripts/.aws-resources not found. Run scripts/setup-auth.sh first.')
  process.exit(1)
}
const resources = Object.fromEntries(
  readFileSync(resourcesPath, 'utf8')
    .split('\n')
    .filter((l) => l && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i), l.slice(i + 1)]
    }),
)
const USER_POOL_ID = resources.COGNITO_USER_POOL_ID
const APP_CLIENT_ID = resources.COGNITO_APP_CLIENT_ID
const REGION = resources.COGNITO_REGION || 'ap-southeast-2'

// Resolve the API URL — derive from the API Gateway if VITE_API_URL is unset.
let apiUrl = process.env.VITE_API_URL
if (!apiUrl) {
  const awsRes = spawnSync('aws', [
    'apigatewayv2', 'get-apis', '--region', REGION,
    '--query', "Items[?Name=='parkproof-api'].ApiId | [0]",
    '--output', 'text',
  ])
  const apiId = awsRes.stdout.toString().trim()
  if (!apiId || apiId === 'None') {
    console.error('✗ Could not discover the API Gateway. Set VITE_API_URL or re-run deploy.sh.')
    process.exit(1)
  }
  apiUrl = `https://${apiId}.execute-api.${REGION}.amazonaws.com`
} else {
  // Strip trailing route path — we only want the base.
  apiUrl = apiUrl.replace(/\/[^/]*$/, '')
}

const testEmail = `parkproof-smoketest-${Date.now()}@example.com`
const testPassword = `SmokeTest!${Date.now()}`

console.log('▶ Smoke-testing auth + cloud sync against the live deployment')
console.log(`  API base:    ${apiUrl}`)
console.log(`  User Pool:   ${USER_POOL_ID}`)
console.log(`  App Client:  ${APP_CLIENT_ID}`)
console.log(`  Test user:   ${testEmail}`)
console.log('')

// ─── Helpers ─────────────────────────────────────────────────────────────
function step(n, label) {
  console.log(`▶ [${n}] ${label}`)
}

function ok(detail) {
  console.log(`  ✓ ${detail}`)
}

async function awsCli(args) {
  const res = spawnSync('aws', args, { encoding: 'utf8' })
  if (res.status !== 0) {
    throw new Error(`aws ${args.join(' ')} failed: ${res.stderr}`)
  }
  return res.stdout
}

/** SRP sign-in with amazon-cognito-identity-js, as src/lib/auth.ts does. Resolves the ID token. */
function signInWithSrp(email, password) {
  const pool = new CognitoUserPool({ UserPoolId: USER_POOL_ID, ClientId: APP_CLIENT_ID })
  const user = new CognitoUser({ Username: email, Pool: pool })
  const details = new AuthenticationDetails({ Username: email, Password: password })
  return new Promise((resolve, reject) => {
    user.authenticateUser(details, {
      onSuccess: (session) => resolve(session.getIdToken().getJwtToken()),
      onFailure: (err) => reject(new Error(`SRP sign-in failed: ${err?.code ?? err?.name ?? 'error'}: ${err?.message ?? err}`)),
      newPasswordRequired: () => reject(new Error('SRP sign-in asked for a new password')),
      mfaRequired: () => reject(new Error('SRP sign-in asked for MFA')),
    })
  })
}

// Any 2xx, or with { expect: <status> } exactly that status (smoke-test-auth-steps.mjs).
const callApi = makeCallApi(apiUrl)

// ─── Test flow ───────────────────────────────────────────────────────────
let idToken = null
let createdUserSub = null
let createdSessionId = `smoketest-session-${Date.now()}`

async function run() {
  step(1, 'Sign up via Cognito (SignUp action)')
  const signupRes = await awsCli([
    'cognito-idp', 'sign-up',
    '--client-id', APP_CLIENT_ID,
    '--username', testEmail,
    '--password', testPassword,
    '--user-attributes', `Name=email,Value=${testEmail}`,
    '--region', REGION,
    '--output', 'json',
  ])
  const signup = JSON.parse(signupRes)
  createdUserSub = signup.UserSub
  ok(`UserSub: ${createdUserSub}`)

  step(2, 'Auto-confirm via AdminConfirmSignUp')
  await awsCli([
    'cognito-idp', 'admin-confirm-sign-up',
    '--user-pool-id', USER_POOL_ID,
    '--username', testEmail,
    '--region', REGION,
  ])
  ok('user confirmed')

  // The app client allows SRP, not USER_PASSWORD_AUTH (its ExplicitAuthFlows
  // is unset, so Cognito's defaults apply: SRP, refresh and custom). Sign in
  // the way the app does (src/lib/auth.ts): amazon-cognito-identity-js's
  // authenticateUser, then the ID token as the bearer.
  step(3, 'Sign in the way the app does (SRP)')
  idToken = await signInWithSrp(testEmail, testPassword)
  ok(`got idToken (${idToken.length} chars)`)

  await runRecordSteps({ callApi, token: idToken, sessionId: createdSessionId, step, ok })
  await deleteTestAccount({ callApi, token: idToken, step, ok })
}

run()
  .then(() => {
    console.log('')
    console.log('✓ All 13 steps passed: auth + cloud sync end-to-end is healthy.')
  })
  .catch(async (err) => {
    console.error('')
    console.error('✗ Smoke test failed:', err.message)
    // Best-effort cleanup so a failed run doesn't leave debris in Cognito.
    if (createdUserSub) {
      try {
        await awsCli([
          'cognito-idp', 'admin-delete-user',
          '--user-pool-id', USER_POOL_ID,
          '--username', testEmail,
          '--region', REGION,
        ])
        console.error(`  (cleanup) deleted Cognito user ${testEmail}`)
      } catch (cleanupErr) {
        console.error(
          `  (cleanup) could NOT delete Cognito user ${testEmail} — clean up manually:\n    ` +
            cleanupErr.message,
        )
      }
    }
    process.exit(1)
  })
