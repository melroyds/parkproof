/**
 * System back for an app with no router: the Android back key and gesture,
 * the browser's back button, and the iPhone Safari swipe.
 *
 * ParkProof's screens are a state machine (the View union in App.tsx) that
 * never touched browser history, so back left the app from any screen. This
 * module gives the browser one empty history entry per back step ("levels"):
 * entries stamped `{ parkproofBack: n }`, where n is how many back presses
 * the app takes before Home with nothing open. A tap that goes deeper adds
 * an entry. The app going up by its own buttons removes entries with one
 * `history.go(-k)`. A back press consumes an entry the browser already has,
 * then runs what the on-screen Back runs: the top layer's close (a sheet, a
 * modal, an inner panel), else the newest mounted BackButton, else App's
 * own step for screens with no Back. The View state machine stays the only
 * source of truth: no view data ever goes into history.
 *
 * Push discipline. When a page adds an entry without a user activation,
 * Chromium marks the entry the page was on, and every entry of the same
 * document, as skipped by the back button until a later activation clears
 * the mark. Firefox and WebKit judge entries one at a time. So:
 * - every entry the app owns carries a stamp, the first one included, so a
 *   popstate onto an unstamped entry can only be a fragment navigation (a
 *   share link opened in the running app);
 * - an entry is pushed only with a fresh activation (a tap or key press
 *   since the last push and since the last traversal the app didn't ask
 *   for), and at most one per activation: a deeper jump owes the rest to
 *   the next tap, and a press meanwhile is made right by walking forward;
 * - a back press never leads to a push, directly or later;
 * - a busy screen (a save or a delete running) refuses at most two presses
 *   in a row, so back can be slowed but never killed.
 *
 * No timers and no React import. App installs it with React's flushSync as
 * `flush`, so a step's render and layout effects have run when it returns,
 * and "refused" is simply the wanted depth not dropping.
 */

type Step = () => void

interface Registration {
  step: Step
}

export interface BackNavOptions {
  /** Runs a step so that its state changes are committed when it returns (App passes flushSync). */
  flush?: (step: Step) => void
}

/** The key the app's history entries carry. Only this module reads or writes it. */
export const BACK_STATE_KEY = 'parkproofBack'

/** Refused presses in a row that are walked forward. The next one stands. */
const MAX_REFUSALS = 2

/** A stamp above this isn't the app's: depths stay in single figures. */
const MAX_LEVEL = 64

/** Activation-triggering events (HTML), and click: a tap's own event, and a test's. */
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'touchend', 'click', 'keydown'] as const

/** After the app's own handlers: pays an owed level when the tap itself added none. */
const CATCH_UP_EVENTS = ['click', 'keydown'] as const

/** Keys whose keydown grants no activation (Escape, and modifiers on their own). */
const NOT_ACTIVATING_KEYS = new Set(['Escape', 'Esc', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'Fn', 'CapsLock'])

const noop: Step = () => {}

let installed = false
/** Bumped on every install and uninstall, so a stale microtask does nothing. */
let generation = 0
let flush: (step: Step) => void = (step) => step()
let screenDepth = 0
let screenStep: Step | null = null
let layers: Registration[] = []
let screenBacks: Registration[] = []
/** The app's own traversals whose popstate hasn't arrived yet (at most one). */
let pending = 0
/** Where that traversal should land. */
let expectTo: number | null = null
/** The level of the current entry, as last seen. */
let seen = 0
/** A reconcile is waiting in a microtask. */
let queued = false
/** A tap or key press since the last push and the last traversal the app didn't ask for. */
let fresh = false
/** Refused presses in a row. */
let refusals = 0

type Stamped = Record<string, unknown> & { [BACK_STATE_KEY]: number }

function isStamped(state: unknown): state is Stamped {
  if (typeof state !== 'object' || state === null) return false
  const level = (state as Record<string, unknown>)[BACK_STATE_KEY]
  return typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= MAX_LEVEL
}

/** The level a history state carries: 0 for an entry with no stamp. */
export function levelOf(state: unknown): number {
  return isStamped(state) ? state[BACK_STATE_KEY] : 0
}

/** `prev` with the stamp set to `level`, every other key kept. Never mutates `prev`. */
function stamp(prev: unknown, level: number): Stamped {
  const base = typeof prev === 'object' && prev !== null && !Array.isArray(prev) ? (prev as Record<string, unknown>) : {}
  return { ...base, [BACK_STATE_KEY]: level }
}

/** Back presses the app takes from here before Home: the screen's chain plus one per open layer. */
const want = (): number => screenDepth + layers.length

/** What one press does now: the top layer, else the newest BackButton, else App's step. */
const currentStep = (): Step => layers.at(-1)?.step ?? screenBacks.at(-1)?.step ?? screenStep ?? noop

/**
 * A push needs a fresh activation, and where the browser can tell (most
 * since 2023), a live one: `navigator.userActivation` is what Chromium's
 * intervention reads.
 */
function canPush(): boolean {
  if (!fresh) return false
  const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation
  return activation ? activation.isActive : true
}

function grantsActivation(e: Event): boolean {
  if (e.type === 'keydown') return !NOT_ACTIVATING_KEYS.has((e as KeyboardEvent).key)
  return true
}

/** Capture phase, before any handler: note the activation. A tap also ends a run of refusals. */
function onActivationCapture(e: Event): void {
  if (!grantsActivation(e)) return
  fresh = true
  refusals = 0
}

/**
 * Bubble phase on window, so after the app's own handlers. For a real tap
 * the browser has also run the microtasks they queued by now (React's
 * render, our reconcile), so a tap that went deeper has already paid for
 * itself and a tap that went up adds nothing. The reconcile is queued
 * rather than run here, which keeps that order for a test's synthetic
 * click too, whose handlers React only commits when act() returns.
 */
function onActivationBubble(e: Event): void {
  if (grantsActivation(e)) schedule()
}

function schedule(): void {
  if (!installed || queued) return
  queued = true
  const at = generation
  queueMicrotask(() => {
    if (at !== generation) return
    queued = false
    reconcile()
  })
}

/** One traversal of the app's own. Engines that dispatch popstate synchronously (happy-dom) re-enter here. */
function traverse(delta: number): void {
  pending++
  expectTo = seen + delta
  history.go(delta)
}

/** Make history match the wanted depth: down at once, up by one entry with a fresh activation. */
function reconcile(): void {
  if (!installed || pending > 0) return
  const state: unknown = history.state
  const current = levelOf(state)
  seen = current
  const target = want()
  if (target < current) {
    traverse(target - current)
    return
  }
  if (target === current || !canPush()) return
  // One new entry per activation: anything deeper is owed to the next tap.
  fresh = false
  if (!isStamped(state)) history.replaceState(stamp(state, current), '', location.href)
  history.pushState(stamp(null, current + 1), '', location.href)
  seen = current + 1
}

function onPopState(e: PopStateEvent): void {
  if (!installed) return
  const from = seen
  const to = levelOf(e.state)
  seen = to
  if (pending > 0) {
    // Our own go(), or a press that overtook it. Landing anywhere but where
    // it was aimed means a press got in first: treat it as one for pushing.
    pending--
    if (to !== expectTo) fresh = false
    expectTo = null
    reconcile()
    return
  }
  // A press, a forward or a fragment navigation: none of them may lead to a push.
  fresh = false
  if (!isStamped(e.state)) {
    // Every entry the app owns is stamped, so this is a fragment navigation
    // (a share link opened in the running app). Stamp it one level up and do
    // nothing else in this task: App's hashchange handler, queued next, must
    // still find #share= in the URL. The next reconcile or press converges.
    history.replaceState(stamp(e.state, from + 1), '', location.href)
    seen = from + 1
    return
  }
  // Forward (desktop, or Chrome's menu): never a step. The app walks back down.
  if (to >= from) {
    reconcile()
    return
  }
  let crossed = from - to
  let refused = false
  while (crossed > 0) {
    const before = want()
    try {
      flush(currentStep())
    } catch (err) {
      // The press stands: no walk forward and no push, so presses can always leave.
      console.warn('[back] a back step failed:', err)
      return
    }
    if (want() >= before) {
      refused = true
      break
    }
    refusals = 0
    crossed--
  }
  // Levels the app still has (a refused step) or owes (a deep jump not yet
  // pushed): walk forward onto the entries the press just left, which are
  // ours. Nothing was pushed in between: the step ran synchronously.
  const keep = Math.min(want() - to, from - to)
  if (keep > 0) {
    if (refused && ++refusals > MAX_REFUSALS) return
    traverse(keep)
    return
  }
  reconcile()
}

/** Back-forward cache restore: the page is as it was left, with no activation. */
function onPageShow(e: PageTransitionEvent): void {
  if (!e.persisted) return
  fresh = false
  reconcile()
}

function uninstall(): void {
  if (!installed) return
  installed = false
  generation++
  window.removeEventListener('popstate', onPopState)
  window.removeEventListener('pageshow', onPageShow)
  for (const type of ACTIVATION_EVENTS) window.removeEventListener(type, onActivationCapture, true)
  for (const type of CATCH_UP_EVENTS) window.removeEventListener(type, onActivationBubble)
  pending = 0
  expectTo = null
  queued = false
  fresh = false
  refusals = 0
  // App's own report goes with it. Layers and BackButtons belong to their
  // components, which unregister themselves when they unmount.
  screenDepth = 0
  screenStep = null
}

/**
 * Start the levels (App, once). Stamps the current entry 0 when it carries
 * no stamp, keeping its URL and any other state keys; on a stamped entry (a
 * reload away from Home) the first reconcile walks down to the app's first
 * entry with one go(), running no step. Never pushes: there is no
 * activation yet. Returns the uninstall, which leaves history alone, so a
 * remount or a reload reads where it is. A second install while installed
 * is a no-op with a no-op cleanup.
 */
export function installBackNav(options: BackNavOptions = {}): () => void {
  if (typeof window === 'undefined' || installed) return noop
  installed = true
  generation++
  const mine = generation
  flush = options.flush ?? ((step) => step())
  try {
    // Neither presses nor the app's own go() may move the page. Inherited by every entry pushed after.
    history.scrollRestoration = 'manual'
  } catch {
    /* not settable here: scroll is restored as before */
  }
  const state: unknown = history.state
  if (!isStamped(state)) history.replaceState(stamp(state, 0), '', location.href)
  seen = levelOf(history.state)
  window.addEventListener('popstate', onPopState)
  window.addEventListener('pageshow', onPageShow)
  for (const type of ACTIVATION_EVENTS) window.addEventListener(type, onActivationCapture, true)
  for (const type of CATCH_UP_EVENTS) window.addEventListener(type, onActivationBubble)
  schedule()
  return () => {
    // Only the install this cleanup came from.
    if (installed && generation === mine) uninstall()
  }
}

/** App only: the screen's back depth (Home 0) and its step for screens with no BackButton. */
export function setScreen(depth: number, step: Step | null): void {
  screenDepth = Number.isFinite(depth) ? Math.min(MAX_LEVEL, Math.max(0, Math.floor(depth))) : 0
  screenStep = step
  schedule()
}

/** A sheet, modal or inner panel that back closes before the screen moves. Newest first. */
export function registerLayer(step: Step): () => void {
  const entry: Registration = { step }
  layers = [...layers, entry]
  schedule()
  return () => {
    if (!layers.includes(entry)) return
    layers = layers.filter((l) => l !== entry)
    schedule()
  }
}

/** BackButton only: its tap is the screen's back step. The newest mounted one wins. No depth change. */
export function registerScreenBack(step: Step): () => void {
  const entry: Registration = { step }
  screenBacks = [...screenBacks, entry]
  return () => {
    screenBacks = screenBacks.filter((b) => b !== entry)
  }
}

/**
 * The app can't take back presses any more (ErrorBoundary's fallback):
 * uninstall, then go down to the app's first entry, so the next press
 * leaves instead of two or three presses doing nothing first.
 */
export function dropLevels(): void {
  if (typeof window === 'undefined') return
  uninstall()
  const level = levelOf(history.state)
  if (level > 0) history.go(-level)
}
