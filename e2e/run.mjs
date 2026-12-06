#!/usr/bin/env node
// Runs the e2e suite with E2E_MODE set, the same way on Windows (where npm
// scripts run in cmd.exe and can't say E2E_MODE=record) and elsewhere.
// Every npm run e2e command comes through here, so the mode is always the
// command's own: an E2E_MODE left in the shell can't turn the free
// npm run e2e into a paid run. Everything after the mode goes to Playwright.
//
//   node e2e/run.mjs <replay|record|live> [playwright test arguments...]
//   npm run e2e -- specs/smoke.android.spec.ts
//   npm run e2e:record -- specs/smoke.android.spec.ts
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [mode, ...args] = process.argv.slice(2)
if (!['replay', 'record', 'live'].includes(mode ?? '')) {
  console.error('Usage: node e2e/run.mjs <replay|record|live> [playwright test arguments]')
  process.exit(2)
}
if (mode !== 'replay') {
  console.log(
    mode === 'record'
      ? '[e2e] record mode: an AI call with no recording yet goes to the live AI once (costs money) and is saved.'
      : '[e2e] live mode: every sign, notice and appeal read goes to the live AI (costs money) and nothing is saved.',
  )
}

const require = createRequire(import.meta.url)
const cli = require.resolve('@playwright/test/cli')
const configDir = path.dirname(fileURLToPath(import.meta.url))
const child = spawn(process.execPath, [cli, 'test', '-c', configDir, ...args], {
  stdio: 'inherit',
  env: { ...process.env, E2E_MODE: mode },
})
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
