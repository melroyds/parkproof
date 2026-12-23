// settle-photo-saves.ts is on: a test that starts hashing and doesn't wait
// for it is over only once the hashing is done.
import { expect, it } from 'vitest'
import { sha256HexBytes } from '../hash'

let hashed = false

it('a test starts hashing photos and ends without waiting', () => {
  // One after the other, so there is still a lot to do when the test ends.
  void (async () => {
    for (let i = 0; i < 100; i++) await sha256HexBytes(new Uint8Array(1_000_000))
    hashed = true
  })()
  expect(hashed).toBe(false)
})

it('they had all been hashed by the time the next test started', () => {
  expect(hashed).toBe(true)
})
