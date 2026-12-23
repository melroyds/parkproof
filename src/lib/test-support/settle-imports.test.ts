// settle-imports.ts is on: a test that starts loading a module and doesn't
// wait for it is over only once the module has loaded.
import { expect, it } from 'vitest'

let loaded = false

it('a test starts loading the PDF code and ends without waiting', () => {
  void import('../pdf').then(() => {
    loaded = true
  })
  expect(loaded).toBe(false)
})

it('it had loaded by the time the next test started', () => {
  expect(loaded).toBe(true)
})
