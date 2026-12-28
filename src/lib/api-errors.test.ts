// How a failed sign reading is worded (design audit F13). Any 500, 502,
// 503, 504 or 529 that survived its one retry used to read "This sign took
// too long to process ... Try a clearer photo", blaming the driver's photo
// for an outage. A second 504 is now a timeout (the heavy load line, as a
// job past its deadline already was), any other an outage ("ParkProof
// can't read signs right now. It isn't your photo."). And an error carries
// the server's ERR code, so the error screen can tell a photo that is the
// trouble (a new photo is needed) from everything else (the same photo
// can go again). The real poller, with fetch stood in for.
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../locales/en.json'
import { ApiError, isPhotoProblem, postJsonAndPoll } from './api'
import { APPEAL_ERROR_COPY, NOTICE_ERROR_COPY } from './claude'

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
