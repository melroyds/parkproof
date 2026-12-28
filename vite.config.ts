import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import crypto from 'node:crypto'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { PRECACHE_GLOB_PATTERNS, PRECACHE_IGNORES, chunksOnlyForWorkday } from './src/lib/precache-rules'
import { workdayFlagFrom } from './src/lib/workday-flag'

function applyParsed(parsed: Record<string, string> | undefined): string[] {
  if (!parsed) return []
  // Some local dev tools (e.g. vestauth) wrap dotenv and stop it from
  // populating process.env, so assign parsed values explicitly to be safe.
  // VITE_* keys already in the environment are kept: they are baked into the
  // client bundle, and Vite's own rule is that the environment beats the env
  // files for them. Overwriting them here would let a .env line beat what a
  // build script sets, for example VITE_FEATURE_WORKDAY=false in deploy.sh
  // (scripts/vite-env-precedence.test.mjs).
  for (const [k, v] of Object.entries(parsed)) {
    if (k.startsWith('VITE_') && process.env[k] !== undefined) continue
    process.env[k] = v
  }
  return Object.keys(parsed)
}

function loadDotenv(): { source: string; keys: string[] } | null {
  // 1) Default cwd-based lookup
  const cwdResult = dotenv.config()
  const cwdKeys = applyParsed(cwdResult.parsed)
  if (cwdKeys.length) return { source: 'cwd', keys: cwdKeys }

  // 2) Walk upwards from this file (Vite compiles to node_modules/.vite-temp/,
  //    so the project root is a few levels up).
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 10; i++) {
    const candidate = join(dir, '.env')
    if (existsSync(candidate)) {
      const r = dotenv.config({ path: candidate })
      const keys = applyParsed(r.parsed)
      if (keys.length) return { source: candidate, keys }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

const loaded = loadDotenv()
if (loaded) {
  console.log(`[ParkProof] .env loaded from ${loaded.source}: ${loaded.keys.join(', ')}`)
} else {
  console.warn('[ParkProof] .env not found — ANTHROPIC_API_KEY will be missing')
}
console.log(
  `[ParkProof] ANTHROPIC_API_KEY present: ${!!process.env.ANTHROPIC_API_KEY}` +
    (process.env.ANTHROPIC_API_KEY ? ` (len=${process.env.ANTHROPIC_API_KEY.length})` : ''),
)

type DevSigningKeys = { privateKey: crypto.KeyObject; publicKeyPem: string }

/**
 * The dev server's signing key: generated once per dev-server process, never
 * written to disk. Kept on globalThis so a config reload in the same process
 * keeps the key, and chains signed earlier in the session stay extendable.
 * After a restart, links signed by the previous key can't be extended (the
 * server answers ERR_PARENT_SIGNATURE), so test with fresh records.
 */
function devSigningKeys(): DevSigningKeys {
  const holder = globalThis as { __parkproofDevSigningKeys?: DevSigningKeys }
  if (!holder.__parkproofDevSigningKeys) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    holder.__parkproofDevSigningKeys = {
      privateKey,
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }
    console.log("[ParkProof] dev signer: ephemeral P-256 key, key_alias 'dev-ephemeral'")
  }
  return holder.__parkproofDevSigningKeys
}

function signTranslateApi(): Plugin {
  return {
    name: 'parkproof-sign-translate',
    configureServer(server) {
      server.middlewares.use('/api/sign-translate', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Method not allowed' }))
          return
        }

        try {
          const { translateSign } = await import('./lambda/index.js')

          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(chunk as Buffer)
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))

          const result = await translateSign(body)
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(result))
        } catch (err) {
          const e = err as Error & { status?: number }
          console.error('[/api/sign-translate]', e)
          res.statusCode = e.status || 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: e.message || String(err) }))
        }
      })

      // Dev signer (build spec N2). In `npm run dev`, /api/sign-session signs
      // with an ephemeral P-256 key and key_alias 'dev-ephemeral', so whole
      // evidence chains can be exercised locally without KMS (and without
      // ever setting KMS_KEY_ID). Parents may be signed by this dev key or
      // by the published production key. The verifier reports dev-key links
      // as "Signed with a development key", never as valid. Production is
      // untouched: the Lambda dispatcher never passes these options, and the
      // rate limiter (a DynamoDB call) is skipped here.
      const devKeys = devSigningKeys()
      server.middlewares.use('/api/sign-session', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const lambda = await import('./lambda/index.js')
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(chunk as Buffer)
          }
          // Pass the raw text through, so the Lambda's own size check and
          // JSON parsing (400 ERR_TOO_LARGE / ERR_BAD_REQUEST) apply as-is.
          const result = await lambda.handleSignSessionRequest(
            {
              requestContext: { http: { method: 'POST', path: '/sign-session' } },
              body: Buffer.concat(chunks).toString('utf8'),
            },
            {
              signer: ({ message }) => crypto.sign('sha256', message, devKeys.privateKey),
              keyAlias: 'dev-ephemeral',
              parentPublicKeys: [devKeys.publicKeyPem, lambda.PARKPROOF_PUBLIC_KEY_PEM],
            },
          )
          res.statusCode = result.statusCode
          if (result.headers) {
            for (const [k, v] of Object.entries(result.headers)) {
              res.setHeader(k, v as string)
            }
          }
          res.end(result.body)
        } catch (err) {
          const e = err as Error & { status?: number }
          console.error('[/api/sign-session]', e)
          res.statusCode = e.status || 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: e.message || String(err) }))
        }
      })

      // The slow job routes (build spec T8). Deployed, /draft-appeal and
      // /read-notice write a DynamoDB job row, self-invoke the Lambda and
      // answer 202 + job_id for the client to poll. None of that exists
      // locally (going through lambda.handler here failed on the DynamoDB
      // write, so the appeal flow never worked in dev), so these run the same
      // work synchronously and answer with the result itself, which
      // postJsonAndPoll accepts. ERR codes come back as 400 so the client
      // shows their own copy. No rate limiter here (it is a DynamoDB call).
      for (const kind of ['draft-appeal', 'read-notice'] as const) {
        server.middlewares.use(`/api/${kind}`, async (req, res) => {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204
            res.end()
            return
          }
          // Prefix match: /api/<kind>/status/... lands here too. Nothing
          // polls in dev (there is never a job id), so it is a 405.
          if (req.method !== 'POST' || (req.url && req.url !== '/' && !req.url.startsWith('/?'))) {
            res.statusCode = 405
            res.end()
            return
          }
          try {
            const lambda = await import('./lambda/index.js')
            const chunks: Buffer[] = []
            for await (const chunk of req) {
              chunks.push(chunk as Buffer)
            }
            const result = await lambda.runJobNow(kind, Buffer.concat(chunks).toString('utf8'))
            res.statusCode = result.statusCode
            for (const [k, v] of Object.entries(result.headers)) {
              res.setHeader(k, v)
            }
            res.end(result.body)
          } catch (err) {
            console.error(`[/api/${kind}]`, err)
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'ERR_INTERNAL' }))
          }
        })
      }

      // ── Auth-required routes (cloud sync) ──
      // In production, API Gateway's JWT authorizer validates the JWT and
      // injects claims at event.requestContext.authorizer.jwt.claims. In dev,
      // we decode the JWT WITHOUT verifying its signature — the user is hitting
      // their own localhost with their own token; trusting the bearer locally
      // is reasonable for development speed. Production code path is unchanged.
      const decodeDevJwt = (req: import('node:http').IncomingMessage) => {
        const auth = req.headers['authorization']
        if (!auth || Array.isArray(auth)) return null
        const m = /^Bearer\s+(.+)$/i.exec(auth)
        if (!m) return null
        try {
          const parts = m[1].split('.')
          if (parts.length !== 3) return null
          const payload = Buffer.from(parts[1], 'base64url').toString('utf8')
          return JSON.parse(payload)
        } catch {
          return null
        }
      }

      const authRoutes: Array<{ path: string; methods: readonly string[] }> = [
        { path: '/api/sessions/upload', methods: ['POST'] },
        { path: '/api/sessions/list',   methods: ['GET', 'POST'] },
        { path: '/api/sessions/delete', methods: ['POST'] },
        { path: '/api/photos/presign',  methods: ['POST'] },
        { path: '/api/photos/materialize', methods: ['POST'] },
        { path: '/api/me/export',       methods: ['GET', 'POST'] },
        { path: '/api/me/delete',       methods: ['POST'] },
      ]
      for (const route of authRoutes) {
        server.middlewares.use(route.path, async (req, res) => {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204
            res.end()
            return
          }
          if (!route.methods.includes(req.method ?? 'POST')) {
            res.statusCode = 405
            res.end()
            return
          }
          try {
            const claims = decodeDevJwt(req)
            if (!claims) {
              res.statusCode = 401
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Missing or unreadable Authorization header' }))
              return
            }
            const chunks: Buffer[] = []
            for await (const chunk of req) chunks.push(chunk as Buffer)
            const bodyStr = chunks.length ? Buffer.concat(chunks).toString('utf8') : ''
            const lambda = await import('./lambda/index.js')
            const result = await lambda.handler({
              requestContext: {
                http: { method: req.method, path: route.path.replace(/^\/api/, '') },
                authorizer: { jwt: { claims } },
              },
              body: bodyStr,
            })
            res.statusCode = result.statusCode
            if (result.headers) {
              for (const [k, v] of Object.entries(result.headers)) {
                res.setHeader(k, v as string)
              }
            }
            res.end(result.body)
          } catch (err) {
            console.error(`[${route.path}]`, err)
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: (err as Error)?.message || String(err) }))
          }
        })
      }

      // Dev proxy for /api/push/subscribe — just log + 204, no real DDB write.
      server.middlewares.use('/api/push/subscribe', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            device_id?: string
            subscription?: { endpoint?: string }
          }
          console.log(
            `[parkproof.push.subscribe] device=${body.device_id?.slice(0, 8)}… endpoint_host=${
              body.subscription?.endpoint ? new URL(body.subscription.endpoint).host : '?'
            }`,
          )
          res.statusCode = 204
          res.end()
        } catch (err) {
          console.error('[/api/push/subscribe]', err)
          res.statusCode = 500
          res.end()
        }
      })

      // Dev stubs for the weekly reminder push routes (T5b). No scheduler
      // in dev: the body is checked with the Lambda's own parser and the
      // cron schedules it would book are logged and returned, so the app's
      // create, edit, pause and delete paths run end to end. Cancel first:
      // middleware matches by prefix, and /api/push/recurring would
      // otherwise catch /api/push/recurring/cancel.
      const readJsonBody = async (req: import('node:http').IncomingMessage) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
      }
      const sendJson = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(body))
      }
      const DEV_DEVICE_ID_RE = /^[a-f0-9-]{1,64}$/i
      server.middlewares.use('/api/push/recurring/cancel', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const body = await readJsonBody(req)
          const { UUID_RE } = await import('./lambda/addendum-schema.js')
          if (typeof body.device_id !== 'string' || !DEV_DEVICE_ID_RE.test(body.device_id)) {
            sendJson(res, 400, { error: 'device_id is required' })
            return
          }
          if (typeof body.rule_id !== 'string' || !UUID_RE.test(body.rule_id)) {
            sendJson(res, 400, { error: 'rule_id must be a lowercase uuid' })
            return
          }
          console.log(`[parkproof.push.recurring_cancel] dev stub rule=${body.rule_id}`)
          sendJson(res, 200, { deleted: 0 })
        } catch (err) {
          console.error('[/api/push/recurring/cancel]', err)
          sendJson(res, 500, { error: String(err) })
        }
      })
      server.middlewares.use('/api/push/recurring', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const body = await readJsonBody(req)
          if (typeof body.device_id !== 'string' || !DEV_DEVICE_ID_RE.test(body.device_id)) {
            sendJson(res, 400, { error: 'device_id is required' })
            return
          }
          const { parseRecurringPushRequest, recurringCronPlans } = await import('./lambda/recurring-schedule.js')
          const parsed = parseRecurringPushRequest(body)
          if (!parsed.ok) {
            sendJson(res, 400, { error: parsed.error })
            return
          }
          const created = recurringCronPlans(parsed.rule).map((p) => ({
            name: p.name,
            reminder: p.reminder,
            expression: p.expression,
            fire_time: p.fire_time,
          }))
          console.log(
            `[parkproof.push.recurring] dev stub rule=${parsed.rule.id} tz=${parsed.rule.timezone} ${created
              .map((c) => `${c.reminder}=${c.expression}`)
              .join(' ')}`,
          )
          sendJson(res, 200, { created, skipped: [] })
        } catch (err) {
          console.error('[/api/push/recurring]', err)
          sendJson(res, 500, { error: String(err) })
        }
      })

      // Dev proxy for /api/user-feedback — must register BEFORE /api/feedback
      // so the more-specific path wins (Vite's middleware matches by prefix).
      server.middlewares.use('/api/user-feedback', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(chunk as Buffer)
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          const { message } = body as { message?: string; email?: string }
          if (typeof message !== 'string' || !message.trim()) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'message is required' }))
            return
          }
          // Dev — log it, skip S3. Production lambda mirrors to S3; dev just
          // prints so you can see the payload while developing the modal.
          console.log(
            `[parkproof.user_feedback] ${JSON.stringify({
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              message: message.slice(0, 200) + (message.length > 200 ? '…' : ''),
              email: body.email || null,
              context: body.context,
            })}`,
          )
          res.statusCode = 204
          res.end()
        } catch (err) {
          console.error('[/api/user-feedback]', err)
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      server.middlewares.use('/api/feedback', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return
        }
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(chunk as Buffer)
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          const { verdict, feedback_id } = body as {
            verdict?: string
            feedback_id?: string
          }
          if (verdict !== 'correct' && verdict !== 'retake') {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'verdict must be "correct" or "retake"' }))
            return
          }
          if (typeof feedback_id !== 'string' || !feedback_id) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'feedback_id required' }))
            return
          }
          console.log(
            `[parkproof.feedback] ${JSON.stringify({
              verdict,
              feedback_id,
              timestamp: new Date().toISOString(),
            })}`,
          )
          res.statusCode = 204
          res.end()
        } catch (err) {
          console.error('[/api/feedback]', err)
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: String(err) }))
        }
      })
    },
  }
}

/**
 * The chunks only workday mode loads, found in the finished build by
 * workdayChunks() below, for the precache to leave out while the flag is
 * off (design audit PERF-04). Empty with the flag on.
 */
const workdayOnlyFiles = new Set<string>()

function workdayChunks(): Plugin {
  let workdayOn = false
  return {
    name: 'parkproof-workday-chunks',
    apply: 'build',
    configResolved(config) {
      // The app's own flag rule (src/lib/workday-flag.ts), on the env Vite
      // hands the app: it reads the flag, never sets it.
      workdayOn = workdayFlagFrom(config.env)
    },
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).flatMap((file) => (file.type === 'chunk' ? [file] : []))
      // The app's own build, not another (the service worker's has its own plugins anyway).
      if (!chunks.some((chunk) => chunk.isEntry && chunk.facadeModuleId?.replace(/\\/g, '/').endsWith('/index.html'))) return
      workdayOnlyFiles.clear()
      if (workdayOn) return
      for (const file of chunksOnlyForWorkday(chunks)) workdayOnlyFiles.add(file)
    },
  }
}

/**
 * The language files go out minified (src/lib/i18n.ts fetches them): the
 * sources are indented, and CRLF on a Windows checkout, about a tenth more
 * to download and precache. The only JSON the build emits is theirs.
 */
function minifyJsonAssets(): Plugin {
  return {
    name: 'parkproof-minify-json-assets',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.json')) continue
        const text = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source)
        file.source = JSON.stringify(JSON.parse(text))
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Two-app cutover (2026-05-26): the React PWA now ships under /app/
  // while the marketing landing lives at /. Every built URL (asset
  // imports, manifest, SW registration) is rewritten to start with
  // /app/ at build time via the base config below.
  base: '/app/',
  build: {
    // Park the Vite output in dist/app/ so the marketing landing can
    // sit at dist/ root without colliding. scripts/deploy.sh syncs
    // dist/ -> S3, so this naturally puts the React app under
    // s3://bucket/app/.
    outDir: 'dist/app',
    emptyOutDir: true,
  },
  // amazon-cognito-identity-js was written before browser ESM was a thing —
  // it expects `global` to exist as an alias for the window object. Vite
  // doesn't polyfill that. Map it to `globalThis` (the spec-compliant
  // universal global) and the library boots cleanly in the browser.
  // Same trick for `process.env`, which the lib touches during init.
  define: {
    global: 'globalThis',
    'process.env': '{}',
  },
  resolve: {
    // jsPDF loads html2canvas, canvg and DOMPurify only for doc.html() and
    // doc.addSvgAsImage(), which ParkProof never calls. Left to themselves
    // they are three chunks, about 370 kB, that the service worker
    // downloads to every phone (design audit PERF-04). The stub says why if
    // one is ever called, and src/lib/precache-rules.test.ts fails if the
    // app starts calling either.
    alias: [
      {
        find: /^(?:html2canvas|canvg|dompurify)$/,
        replacement: fileURLToPath(new URL('./src/lib/jspdf-optional-stub.ts', import.meta.url)),
      },
    ],
  },
  plugins: [
    react(),
    tailwindcss(),
    signTranslateApi(),
    workdayChunks(),
    minifyJsonAssets(),
    VitePWA({
      registerType: 'autoUpdate',
      // No includeAssets: VitePWA adds what it names on top of the glob
      // below, which already has the favicon and the touch icon, so each was
      // precached twice (design audit PERF-04).
      // injectManifest mode — we provide a custom service-worker.ts that
      // handles push + notificationclick events (in addition to precaching).
      // Workbox's auto-generated SW in generateSW mode doesn't expose those
      // hooks. Required for Web Push to actually render a notification.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'service-worker.ts',
      injectManifest: {
        // What a phone downloads to open with no connection, less what the
        // app never shows (src/lib/precache-rules.ts). Every language file
        // is in it, so switching language works offline once the app is saved.
        globPatterns: PRECACHE_GLOB_PATTERNS,
        globIgnores: PRECACHE_IGNORES,
        // Workday mode's chunks, while the flag is off: nothing asks for them.
        manifestTransforms: [(entries) => ({ manifest: entries.filter((entry) => !workdayOnlyFiles.has(entry.url)) })],
      },
      manifest: {
        name: 'ParkProof',
        short_name: 'ParkProof',
        description:
          'Aussie parking, decoded. Photograph a sign, get a plain-English answer, save evidence in case of a wrongful ticket.',
        theme_color: '#073B25',
        background_color: '#073B25',
        display: 'standalone',
        // Chrome on Android applies this to the installed app: 'portrait'
        // locked out a phone in a landscape cradle (audit RESP-03, WCAG
        // 1.3.4). Every screen works both ways. iPhone home-screen apps
        // ignore it, and index.html's splash images stay portrait.
        orientation: 'any',
        // Two-app cutover: the PWA's installable surface lives under /app/.
        // Installed users always land on the scan flow, never on the
        // marketing landing. Visiting `/` (the landing) doesn't show the
        // install prompt because the manifest's scope excludes it.
        start_url: '/app/',
        scope: '/app/',
        icons: [
          // Absolute paths from the origin root — the manifest is served
          // at /app/manifest.webmanifest but the browser resolves icon
          // refs from a context where Vite's base rewriting doesn't apply.
          { src: '/app/pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: '/app/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/app/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/app/maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
})
