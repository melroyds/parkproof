// Runs in every test file (setupFiles in vitest.config.ts).
//
// A test isn't over until the photos it started saving are hashed. A save
// hashes the photo first and picks its store after, so one left over from a
// test that had ended could land in the next test's store. That test then
// counted a photo too many, or its planned "disk full" went to the wrong
// photo. It took a busy machine, so it came and went.
//
// Inside a test it is still up to the test: before it makes a save fail, it
// waits for the ones already on their way.
import { afterEach } from 'vitest'

const hashing = new Set<Promise<unknown>>()
const subtle = globalThis.crypto.subtle
const digest = subtle.digest.bind(subtle)
subtle.digest = (...args) => {
  const hash = digest(...args)
  const done = () => void hashing.delete(hash)
  hashing.add(hash)
  hash.then(done, done)
  return hash
}

// Kept from here, because a test can put fake timers in its place.
const { setTimeout: later } = globalThis

afterEach(async () => {
  while (hashing.size > 0) {
    await Promise.allSettled(hashing)
    // The save goes on from its hash before this comes back.
    await new Promise((resolve) => later(resolve, 0))
  }
})
