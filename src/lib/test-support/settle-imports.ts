// Runs in every test file (setupFiles in vitest.config.ts).
//
// A test isn't over until the modules it started loading have loaded. The
// record screen loads the PDF code in the background when it opens, and the
// tests that open it don't wait for that. If a file's last test ended in the
// middle, Vitest dropped the load and failed the whole run although every
// test had passed ("EnvironmentTeardownError: Cannot load ... after the
// environment was torn down"). It took a busy PC, so it came and went.
//
// Mocking lib/pdf doesn't rule it out (Vitest 4.1). When two import()s of one
// mocked module overlap, as when a test opens the record screen twice in a
// row, the second one gets the real file. A test that does that should wait
// in between, so that its mock holds: await vi.dynamicImportSettled().
//
// After each test rather than once per file: Vitest lists what is loading by
// path, so a later mocked import of the same path takes the real file off
// the list while it is still loading.
import { afterEach, vi } from 'vitest'

// Longer than a hook's usual 10 seconds, because a slow load is the point.
afterEach(() => vi.dynamicImportSettled(), 60_000)
