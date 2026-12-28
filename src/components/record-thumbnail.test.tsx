// @vitest-environment happy-dom
//
// List thumbnails (History, the recent-scans list) read a record's photo
// only when its row comes near the screen (design audit PERF-06). Each read
// pulls the whole photo out of the device's photo store and the list drew
// every one at once, a cost that grew with the list. Until its row is near,
// a thumbnail shows its fallback and reads nothing; the image it then shows
// loads lazily and decodes off the main thread. No thumbnail is stored: the
// row draws the photo the record keeps.
//
// happy-dom's IntersectionObserver never reports, so this one is a stand-in
// the test drives.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParkingSession } from '../types'
import { createMemoryPhotoBackend, putPhoto, setPhotoBackendForTests } from '../lib/photo-store'
import { NEAR_VIEWPORT_MARGIN } from '../lib/use-near-viewport'
import { RecordThumbnail } from './RecordPhoto'

const PHOTO = 'data:image/jpeg;base64,' + btoa('a-sign-photo')

/** The IntersectionObserver stand-in: what each one watches, and a way to say an element came near. */
class FakeObserver {
  static all: FakeObserver[] = []
  readonly watched = new Set<Element>()
  private readonly report: (entries: { target: Element; isIntersecting: boolean }[]) => void
  readonly options: { rootMargin?: string }
  constructor(report: (entries: { target: Element; isIntersecting: boolean }[]) => void, options: { rootMargin?: string } = {}) {
    this.report = report
    this.options = options
    FakeObserver.all.push(this)
  }
  observe(element: Element) {
    this.watched.add(element)
  }
  unobserve(element: Element) {
    this.watched.delete(element)
  }
  disconnect() {
    this.watched.clear()
  }
  takeRecords() {
    return []
  }
  /** Every live observer watching `element` hears that it came near. */
  static comeNear(element: Element) {
    for (const observer of FakeObserver.all) {
      if (observer.watched.has(element)) observer.report([{ target: element, isIntersecting: true }])
    }
  }
  static watching(element: Element) {
    return FakeObserver.all.some((observer) => observer.watched.has(element))
  }
}

let backend: ReturnType<typeof createMemoryPhotoBackend>

function record(id: string, sha256: string): ParkingSession {
  return {
    id,
    arrived_at: '2026-10-20T01:00:00.000Z',
    location: null,
    sign_photo: null,
    car_photo: null,
    rules: '2P',
    observations: [],
    expires_at: null,
    confidence: 'high',
    photos: [{ role: 'sign', sha256, captured_at: '2026-10-20T00:59:00.000Z', source: 'camera_input' }],
  }
}

function thumbnail(session: ParkingSession) {
  return (
    <RecordThumbnail
      session={session}
      roles={['sign']}
      className="w-16 h-16"
      fallback={<div data-testid={`fallback-${session.id}`} className="w-16 h-16" />}
    />
  )
}

/** Lets the photo store's reads and React's renders run. */
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)))

beforeEach(() => {
  FakeObserver.all = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  backend = createMemoryPhotoBackend()
  setPhotoBackendForTests(backend)
})
afterEach(() => {
  cleanup()
  setPhotoBackendForTests(null)
  vi.unstubAllGlobals()
})

describe('A list thumbnail', () => {
  it('reads nothing until its row comes near the screen, then shows the photo, lazily and decoded off the main thread', async () => {
    const sha = await putPhoto('rec-1', PHOTO)
    const reads = vi.spyOn(backend, 'get')
    render(thumbnail(record('rec-1', sha)))
    await settle()

    const fallback = screen.getByTestId('fallback-rec-1')
    expect(FakeObserver.watching(fallback)).toBe(true)
    expect(reads).not.toHaveBeenCalled()
    expect(document.querySelector('img')).toBeNull()

    act(() => FakeObserver.comeNear(fallback))
    await waitFor(() => expect(document.querySelector('img')).not.toBeNull())
    const img = document.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(PHOTO)
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('decoding')).toBe('async')
    expect(img.getAttribute('alt')).toBe('')
    expect(reads).toHaveBeenCalledTimes(1)
    expect(FakeObserver.watching(fallback), 'it stops watching once near').toBe(false)
  })

  it('in a list, only the rows that come near read their photos', async () => {
    const sessions = await Promise.all(
      ['rec-a', 'rec-b', 'rec-c'].map(async (id) => record(id, await putPhoto(id, PHOTO))),
    )
    const reads = vi.spyOn(backend, 'get')
    render(<>{sessions.map((s) => <div key={s.id}>{thumbnail(s)}</div>)}</>)
    await settle()
    expect(reads).not.toHaveBeenCalled()

    act(() => FakeObserver.comeNear(screen.getByTestId('fallback-rec-a')))
    await waitFor(() => expect(document.querySelectorAll('img').length).toBe(1))
    await settle()
    expect(reads).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('fallback-rec-b')).toBeTruthy()
    expect(screen.getByTestId('fallback-rec-c')).toBeTruthy()
  })

  it('starts a few rows ahead of the screen, so a photo is ready as its row scrolls in', () => {
    const sha = 'f'.repeat(64)
    render(thumbnail(record('rec-margin', sha)))
    expect(FakeObserver.all.at(-1)?.options.rootMargin).toBe(NEAR_VIEWPORT_MARGIN)
    expect(NEAR_VIEWPORT_MARGIN).toMatch(/^\d+px 0px$/)
    expect(Number.parseInt(NEAR_VIEWPORT_MARGIN, 10)).toBeGreaterThanOrEqual(100)
  })

  it('stops watching when its row leaves the list', async () => {
    const sha = await putPhoto('rec-gone', PHOTO)
    const { unmount } = render(thumbnail(record('rec-gone', sha)))
    const fallback = screen.getByTestId('fallback-rec-gone')
    expect(FakeObserver.watching(fallback)).toBe(true)
    unmount()
    expect(FakeObserver.watching(fallback)).toBe(false)
  })

  it('in a browser without IntersectionObserver, it reads at once rather than never', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const sha = await putPhoto('rec-old', PHOTO)
    render(thumbnail(record('rec-old', sha)))
    await waitFor(() => expect(document.querySelector('img')?.getAttribute('src')).toBe(PHOTO))
  })

  it('a record with no photo keeps its fallback, near or not', async () => {
    render(thumbnail(record('rec-none', 'e'.repeat(64))))
    act(() => FakeObserver.comeNear(screen.getByTestId('fallback-rec-none')))
    await settle()
    expect(screen.getByTestId('fallback-rec-none')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
  })
})
