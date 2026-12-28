// How a failed sign reading is worded (design audit F13). Any 500, 502,
// 503, 504 or 529 that survived its one retry used to read "This sign took
// too long to process ... Try a clearer photo", blaming the driver's photo
// for an outage. A second 504 is now a timeout (the heavy load line, as a
// job past its deadline already was), any other an outage ("ParkProof
// can't read signs right now. It isn't your photo."). And an error carries
// the server's ERR code, so the error screen can tell a photo that is the
// trouble (a new photo is needed) from everything else (the same photo
// can go again). The real poller, with fetch stood in for.
//
// And a status poll that gets no answer (R1-02): a dropped connection, or a
// captive portal's page in place of the route's JSON. The read is already
// paid for and its job keeps the result, so the poller asks again instead of
// putting the browser's own "Failed to fetch" on the error screen, whose Try
// again would pay for a second read. Only after 30 s with no answer does it
// give up, with the generic retry line.
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../locales/en.json'
import { ApiError, POLL_NO_ANSWER_LIMIT_MS, isPhotoProblem, postJsonAndPoll } from './api'
import { APPEAL_ERROR_COPY, NOTICE_ERROR_COPY, draftAppeal, readNotice } from './claude'

type I18nHolder = { __parkproof_i18n?: { t: (key: string) => string } }
type Reply = { status: number; body: unknown }

function lookup(key: string): string {
  let node: unknown = en
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part]
  return typeof node === 'string' ? node : key
}

/** What postJsonAndPoll throws for these replies, in turn. */
async function failureOf(replies: Reply[], copy?: typeof NOTICE_ERROR_COPY): Promise<ApiError> {
  const queue = [...replies]
  const fetchMock = vi.fn(async () => {
    const next = queue.shift()
    if (!next) throw new Error('no more replies')
    return new Response(JSON.stringify(next.body), { status: next.status })
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.useFakeTimers()
  try {
    const outcome = postJsonAndPoll('/sign-translate', { image_base64: 'aGVsbG8=' }, { copy }).then(
      () => {
        throw new Error('it answered')
      },
      (err: unknown) => err,
    )
    await vi.runAllTimersAsync()
    const err = await outcome
    expect(err).toBeInstanceOf(ApiError)
    return err as ApiError
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
}

const twice = (status: number, body: unknown = { message: 'Service Unavailable' }): Reply[] => [
  { status, body },
  { status, body },
]

afterEach(() => {
  delete (globalThis as I18nHolder).__parkproof_i18n
})

describe('a second server error in a row on a sign reading', () => {
  it.each([500, 502, 503, 529])('%i: an outage, and never the photo', async (status) => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    const err = await failureOf(twice(status))
    expect(err.message).toBe(en.errors.signOutage)
    expect(err.message).not.toMatch(/took too long|clearer photo/i)
    expect(err.status).toBe(status)
    expect(isPhotoProblem(err)).toBe(false)
  })

  it('504: a timeout, worded as the heavy load a job past its deadline is', async () => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    const err = await failureOf(twice(504))
    expect(err.message).toBe(en.errors.heavyLoad)
    expect(err.isTimeout).toBe(true)
    expect(isPhotoProblem(err)).toBe(false)
  })

  it('a 503 then a 504: the second decides, a timeout', async () => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    expect((await failureOf([{ status: 503, body: {} }, { status: 504, body: {} }])).message).toBe(en.errors.heavyLoad)
  })

  it('before i18n loads, the English of en.json', async () => {
    expect((await failureOf(twice(503))).message).toBe(en.errors.signOutage)
    expect((await failureOf(twice(504))).message).toBe(en.errors.heavyLoad)
  })

  it('the notice and the appeal keep their generic line for both', async () => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    for (const copy of [NOTICE_ERROR_COPY, APPEAL_ERROR_COPY]) {
      expect((await failureOf(twice(503), copy)).message).toBe(en.errors.genericRetry)
      expect((await failureOf(twice(504), copy)).message).toBe(en.errors.genericRetry)
    }
  })
})

describe('the ERR code an error carries, and whether the photo is the trouble', () => {
  it.each(['ERR_SIGN_UNREADABLE', 'ERR_IMAGE_TOO_LARGE', 'ERR_IMAGE_TYPE'])('%s from the job: the photo', async (code) => {
    const err = await failureOf([
      { status: 202, body: { job_id: 'j', status: 'pending' } },
      { status: 200, body: { status: 'error', result: null, error: code } },
    ])
    expect(err.code).toBe(code)
    expect(isPhotoProblem(err)).toBe(true)
  })

  it('a photo refused up front (400): the photo', async () => {
    const err = await failureOf([{ status: 400, body: { error: 'ERR_IMAGE_TOO_LARGE' } }])
    expect(err.code).toBe('ERR_IMAGE_TOO_LARGE')
    expect(isPhotoProblem(err)).toBe(true)
  })

  it('anything else is not the photo: a raw upstream message, a job past its deadline, a busy limiter', async () => {
    const raw = await failureOf([
      { status: 202, body: { job_id: 'j', status: 'pending' } },
      { status: 200, body: { status: 'error', result: null, error: '529 overloaded_error' } },
    ])
    expect(raw.code).toBeNull()
    expect(isPhotoProblem(raw)).toBe(false)
    const late = await failureOf([
      { status: 202, body: { job_id: 'j', status: 'pending' } },
      { status: 200, body: { status: 'error', result: null, error: 'JOB_TIMED_OUT' } },
    ])
    expect(isPhotoProblem(late)).toBe(false)
    expect(isPhotoProblem(await failureOf([{ status: 429, body: { error: 'RATE_LIMITED' } }]))).toBe(false)
    expect(isPhotoProblem(new Error('Failed to fetch'))).toBe(false)
    expect(isPhotoProblem(null)).toBe(false)
  })
})

describe('a status poll that gets no answer (R1-02)', () => {
  /** A dropped connection (Chrome's words, then Safari's), a captive portal's page, a body cut off on its way. */
  type NoAnswer = 'drop' | 'safari' | 'html' | 'portal-511' | 'cut'
  type Step = Reply | NoAnswer

  function noAnswer(step: NoAnswer): Response {
    if (step === 'drop') throw new TypeError('Failed to fetch')
    if (step === 'safari') throw new TypeError('Load failed')
    if (step === 'html') return new Response('<!doctype html><title>Sign in to the Wi-Fi</title>', { status: 200 })
    if (step === 'portal-511') return new Response('<!doctype html><title>Sign in</title>', { status: 511 })
    return new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(new TypeError('network error'))
        },
      }),
      { status: 200 },
    )
  }

  /**
   * Runs `run` with fetch answering these steps in turn, the last one again
   * and again: what it resolved or threw, the POSTs (each a paid read) and
   * the polls it made, and how long it took.
   */
  async function pollRun<T>(steps: Step[], run: () => Promise<T>) {
    const queue = [...steps]
    let posts = 0
    let polls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') posts++
        else polls++
        const step = queue.length > 1 ? queue.shift()! : queue[0]
        if (typeof step === 'string') return noAnswer(step)
        return new Response(JSON.stringify(step.body), { status: step.status })
      }),
    )
    vi.useFakeTimers()
    const startedAt = Date.now()
    try {
      const outcome = run().then(
        (value) => ({ value, error: undefined as unknown }),
        (error: unknown) => ({ value: undefined, error }),
      )
      await vi.runAllTimersAsync()
      return { ...(await outcome), posts, polls, ms: Date.now() - startedAt }
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  }

  const enqueued: Reply = { status: 202, body: { job_id: 'j', status: 'pending' } }
  const pending: Reply = { status: 200, body: { status: 'pending', result: null, error: null } }
  const done: Reply = { status: 200, body: { status: 'done', result: { rules: '2P' }, error: null } }
  const read = () => postJsonAndPoll<{ rules: string }>('/sign-translate', { image_base64: 'aGVsbG8=' })
  const steps = (step: Step, times: number): Step[] => Array.from({ length: times }, () => step)

  /** The generic retry line, at status 0: not a timeout, not the photo, not the browser's words. */
  function expectGenericRetry(error: unknown) {
    expect(error).toBeInstanceOf(ApiError)
    const err = error as ApiError
    expect(err.message).toBe(en.errors.genericRetry)
    expect(err.message).not.toMatch(/fetch|load failed|network|doctype|JSON/i)
    expect(err.status).toBe(0)
    expect(err.isTimeout).toBe(false)
    expect(isPhotoProblem(err)).toBe(false)
  }

  it.each(['drop', 'safari', 'html', 'portal-511', 'cut'] as const)(
    '%s on one poll: the next poll collects the result, with one POST (one paid read)',
    async (step) => {
      const run = await pollRun([enqueued, pending, step, done], read)
      expect(run.error).toBeUndefined()
      expect(run.value).toEqual({ rules: '2P' })
      expect(run.posts).toBe(1)
      expect(run.polls).toBe(3)
    },
  )

  it.each(['drop', 'safari', 'html', 'portal-511', 'cut'] as const)(
    '%s on every poll: the generic retry line once 30 s have had no answer, well inside the 75 s budget',
    async (step) => {
      ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
      const run = await pollRun([enqueued, step], read)
      expectGenericRetry(run.error)
      expect(run.posts).toBe(1)
      // The first poll goes at 1.5 s, and polls keep going every 1.5 s until
      // 30 s after it: 21 polls, 31.5 s.
      expect(POLL_NO_ANSWER_LIMIT_MS).toBe(30_000)
      expect(run.polls).toBe(21)
      expect(run.ms).toBe(31_500)
    },
  )

  it('before i18n loads, the English of en.json', async () => {
    expectGenericRetry((await pollRun([enqueued, 'drop'], read)).error)
  })

  it('only polls in a row count: an answer in between, a pending job or a busy 503, starts the count again', async () => {
    // 25 s with no answer, an answer, 25 s more: 50 s of failures in all.
    for (const between of [pending, { status: 503, body: { message: 'Service Unavailable' } }]) {
      const run = await pollRun([enqueued, ...steps('drop', 17), between, ...steps('drop', 17), done], read)
      expect(run.error).toBeUndefined()
      expect(run.value).toEqual({ rules: '2P' })
      expect(run.posts).toBe(1)
    }
  })

  it('a budget that runs out while the polls have no answer is the connection, not a busy server', async () => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    // 40 polls pending (60 s), then 10 with no answer: the 50-poll budget
    // ends 15 s into them.
    const cutOff = await pollRun([enqueued, ...steps(pending, 40), 'drop'], read)
    expectGenericRetry(cutOff.error)
    expect(cutOff.polls).toBe(50)
    // Pending to the end is still the heavy load line.
    const slow = await pollRun([enqueued, pending], read)
    expect((slow.error as ApiError).message).toBe(en.errors.heavyLoad)
    expect((slow.error as ApiError).isTimeout).toBe(true)
  })

  it("the route's own JSON error still ends the read at once, as before", async () => {
    const run = await pollRun([enqueued, 'drop', { status: 404, body: { error: 'ERR_JOB_NOT_FOUND' } }], read)
    expect((run.error as ApiError).status).toBe(404)
    expect(run.polls).toBe(2)
  })

  it('the notice and the appeal clients do the same', async () => {
    ;(globalThis as I18nHolder).__parkproof_i18n = { t: lookup }
    const notice = { notice_number: 'N1' }
    const letter = { appeal_letter: 'Dear council' }
    const clients: Array<[() => Promise<unknown>, unknown]> = [
      [() => readNotice('aGVsbG8='), notice],
      [() => draftAppeal('aGVsbG8=', 'image/jpeg', null), letter],
    ]
    for (const [client, result] of clients) {
      const answered: Reply = { status: 200, body: { status: 'done', result, error: null } }
      const once = await pollRun([enqueued, 'drop', 'html', answered], client)
      expect(once.value).toEqual(result)
      expect(once.posts).toBe(1)
      const never = await pollRun([enqueued, 'safari'], client)
      expectGenericRetry(never.error)
      expect(never.posts).toBe(1)
    }
  })
})
