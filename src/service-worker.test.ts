// @vitest-environment node
//
// Which page loads the service worker answers from the app saved on the
// phone, and which it leaves to the network. A reminder opens
// /app/?session=<record id>. The worker used to answer /app/ only, so a
// reminder tapped with no connection (a basement car park) opened the
// browser's own error page, over ParkProof if it was open.
//
// And which window a tapped reminder opens in. The browser lets the worker
// move only the windows it runs. It used to pick the first one open on the
// site, so with the website's front page there the tap did nothing.
//
// The worker and Workbox here are the real ones. The worker's global scope,
// its cache and the network are stand-ins. e2e/specs/offline.android.spec.ts
// checks the same thing in a browser.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const ORIGIN = 'https://www.parkproof.com.au'
const APP = `${ORIGIN}/app/`
const RECORD = '11111111-2222-4333-8444-555555555555'

/** What the driver ends up looking at. */
const SAVED = 'ParkProof, from the phone'
const FETCHED = 'ParkProof, from the network'
const ERROR_PAGE = "the browser's error page"

/** An event as the worker gets it: the fields it reads, and what it waits for. */
class WorkerEvent {
  readonly waits: Promise<unknown>[] = []
  answer: Promise<Response> | undefined
  readonly type: string
  constructor(type: string, fields: object = {}) {
    this.type = type
    Object.assign(this, fields)
  }
  waitUntil(work: Promise<unknown>): void {
    this.waits.push(work)
  }
  respondWith(answer: Promise<Response>): void {
    this.answer = answer
  }
}

const listeners = new Map<string, ((event: WorkerEvent) => void)[]>()

/** Send the worker an event, then wait for everything it asked the browser to wait for. */
async function fire(type: string, fields: object = {}): Promise<WorkerEvent> {
  const event = new WorkerEvent(type, fields)
  for (const listener of listeners.get(type) ?? []) listener(event)
  await Promise.all(event.waits)
  return event
}

/** What the server has now: the version the phone saves first, a newer one after that. */
let served = SAVED
let online = true
async function network(): Promise<Response> {
  if (!online) throw new TypeError('Failed to fetch')
  return new Response(served)
}

/** Open an address in a window: the worker answers it, or the browser asks the network. */
async function open(address: string): Promise<string> {
  const { answer } = await fire('fetch', { request: new Request(new URL(address, APP)) })
  return (answer ?? network()).then(
    (page) => page.text(),
    () => ERROR_PAGE,
  )
}

/** Cache Storage, the parts Workbox's precache uses. */
function cacheStorage() {
  const saved = new Map<string, Response>()
  const urlOf = (request: Request | string) => (typeof request === 'string' ? request : request.url)
  const match = async (request: Request | string) => saved.get(urlOf(request))?.clone()
  const cache = {
    match,
    put: async (request: Request | string, response: Response) => void saved.set(urlOf(request), response),
    keys: async () => [...saved.keys()].map((url) => new Request(url)),
    delete: async (request: Request | string) => saved.delete(urlOf(request)),
  }
  return { open: async () => cache, match }
}

/**
 * A window open on ParkProof's site, and what it shows. Whether this worker
 * runs it is settled as it loads, by its address: only under /app/. The
 * browser won't let the worker move any other (Chromium, WebKit and Firefox
 * all refuse).
 */
interface OpenWindow {
  url: string
  shows: string
  ours: boolean
  focus: () => Promise<OpenWindow>
  navigate: (address: string) => Promise<OpenWindow | null>
}
/** Every open window, the last used first, as the browser lists them. */
const windows: OpenWindow[] = []
function addWindow(address: string, shows: string): OpenWindow {
  const win: OpenWindow = {
    url: new URL(address, APP).href,
    shows,
    ours: new URL(address, APP).href.startsWith(APP),
    focus: async () => bringUp(win),
    navigate: async (to) => {
      if (!win.ours) throw new TypeError("This service worker is not the client's active service worker.")
      win.shows = await open(to)
      win.url = new URL(to, APP).href
      return win
    },
  }
  windows.push(win)
  return win
}

/** What the driver is looking at since the tap, if anything came up. */
let inFront: OpenWindow | undefined
/** One tap lets the worker bring one window up, an open one or a new one. */
let mayBringUp = false
function bringUp(win: OpenWindow): OpenWindow {
  if (!mayBringUp) throw new DOMException('Not allowed to bring up a window.', 'InvalidAccessError')
  mayBringUp = false
  inFront = win
  return win
}

/** The driver taps a reminder that opens `address`. Returns the window that comes up. */
async function tapReminder(address: string): Promise<OpenWindow | undefined> {
  inFront = undefined
  mayBringUp = true
  // The driver never sees an error in the worker: nothing comes up, that's all.
  await fire('notificationclick', { notification: { close: () => {}, data: { url: address } } }).catch(() => {})
  return inFront
}

// The app's own links are made from BASE_URL, which is '/' in the tests.
vi.stubEnv('BASE_URL', '/app/')
const { DEEP_LINK_PARAMS, recurringLink, sessionLink } = await import('./lib/deep-link')

beforeAll(async () => {
  const scope = {
    // What the build puts in: the page and its files, by their address under /app/.
    __WB_MANIFEST: [
      { url: 'index.html', revision: '1' },
      { url: 'assets/index-abc123.js', revision: null },
    ],
    __WB_DISABLE_DEV_LOGS: true,
    ExtendableEvent: WorkerEvent,
    FetchEvent: WorkerEvent,
    location: new URL('service-worker.js', APP),
    registration: { scope: APP },
    caches: cacheStorage(),
    fetch: network,
    addEventListener: (type: string, listener: (event: WorkerEvent) => void) =>
      void listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
      matchAll: async ({ includeUncontrolled = false } = {}) => windows.filter((w) => w.ours || includeUncontrolled),
      openWindow: async (address: string) => bringUp(addWindow(address, await open(address))),
    },
  }
  for (const [name, value] of Object.entries(scope)) vi.stubGlobal(name, value)
  vi.stubGlobal('self', scope)
  await import('./service-worker')
  await fire('install')
  await fire('activate')
  // From here on the server has a newer version than the phone.
  served = FETCHED
})

beforeEach(() => {
  online = false
  windows.length = 0
})

describe('with no connection', () => {
  it.each([
    ['a parking reminder', sessionLink(RECORD)],
    ['a weekly reminder', recurringLink()],
  ])('%s opens ParkProof, whether it was closed or open', async (_what, address) => {
    expect(address).toMatch(/^\/app\/\?/)

    await tapReminder(address)
    expect(windows.map((w) => w.shows)).toEqual([SAVED])

    windows.length = 0
    const win = addWindow('/app/', SAVED)
    await tapReminder(address)
    expect(windows).toEqual([win])
    expect(win.shows).toBe(SAVED)
    // The page still gets its link: only the worker's comparison ignores it.
    expect(win.url).toBe(`${ORIGIN}${address}`)
  })

  it.each([
    ['the app itself', '/app/'],
    ['a share link', '/app/#share=1.abc'],
    ['a link with campaign tags', '/app/?utm_source=poster&utm_medium=print'],
    ['a link from Facebook', '/app/?fbclid=abc'],
    ...DEEP_LINK_PARAMS.map((name) => [`a link with ?${name}=`, `/app/?${name}=open`]),
  ])('%s opens ParkProof', async (_what, address) => {
    expect(await open(address)).toBe(SAVED)
  })
})

describe('with a connection', () => {
  beforeEach(() => {
    online = true
  })

  // The app then updates itself the way it does from /app/: src/app-sw-update.test.tsx.
  it('a reminder opens the saved version too, as /app/ does', async () => {
    expect(await open('/app/')).toBe(SAVED)
    await tapReminder(sessionLink(RECORD))
    expect(windows.map((w) => w.shows)).toEqual([SAVED])
  })

  it.each([
    ['a sign-in coming back', '/app/?code=abc&state=xyz'],
    ['a sign-in coming back to a record', `/app/?session=${RECORD}&code=abc&state=xyz`],
    ['a name that only starts like one of ours', '/app/?sessions=open'],
    ['a name that only ends like one of ours', '/app/?my-session=open'],
  ])('%s goes to the network', async (_what, address) => {
    expect(await open(address)).toBe(FETCHED)
  })
})

describe('a tapped reminder opens its record, whichever windows are open', () => {
  const WEBSITE = '/'
  // The app since a Google or Apple sign-in, which comes back outside /app/.
  const SIGNED_IN = '/auth/callback?code=abc&state=xyz'
  const PARKPROOF = '/app/'
  const LEFT = 'as the driver left it'
  const NEW = 'a new window'

  describe.each([
    ['with a connection', true],
    ['with no connection', false],
  ])('%s', (_when, connected) => {
    beforeEach(() => {
      online = connected
    })

    // The open windows, the last used first, and which one the record opens in.
    it.each<[string, string[], number | typeof NEW]>([
      ['none', [], NEW],
      ["the website's front page", [WEBSITE], NEW],
      ['ParkProof since a sign-in', [SIGNED_IN], NEW],
      ['both of those', [SIGNED_IN, WEBSITE], NEW],
      ['ParkProof', [PARKPROOF], 0],
      ['ParkProof, with the website behind it', [PARKPROOF, WEBSITE], 0],
      ['the website, with ParkProof behind it', [WEBSITE, PARKPROOF], 1],
      ['ParkProof since a sign-in, with another behind it', [SIGNED_IN, PARKPROOF], 1],
      ['two of ParkProof', [PARKPROOF, PARKPROOF], 0],
    ])('%s', async (_which, addresses, where) => {
      const before = addresses.map((address) => addWindow(address, LEFT))
      const seen = await tapReminder(sessionLink(RECORD))

      expect(seen?.url).toBe(`${ORIGIN}${sessionLink(RECORD)}`)
      expect(seen?.shows).toBe(SAVED)
      expect(seen).toBe(where === NEW ? windows[before.length] : before[where])
      expect(windows).toHaveLength(before.length + (where === NEW ? 1 : 0))
      // Every other window stays as it was.
      expect(before.filter((w) => w !== seen).every((w) => w.shows === LEFT)).toBe(true)
    })
  })

  // It closes, or goes to another site, as the reminder is tapped.
  it.each<[string, OpenWindow['navigate']]>([
    ['is gone', async () => Promise.reject(new TypeError('The client was not found.'))],
    ['is no longer on this site', async () => null],
  ])('a window that %s by then: in a new one', async (_what, navigate) => {
    const gone = addWindow(PARKPROOF, LEFT)
    gone.navigate = navigate
    const seen = await tapReminder(sessionLink(RECORD))
    expect(seen).not.toBe(gone)
    expect(seen?.url).toBe(`${ORIGIN}${sessionLink(RECORD)}`)
  })
})
