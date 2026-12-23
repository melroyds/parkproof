/// <reference lib="webworker" />
/**
 * Custom service worker. Replaces the auto-generated Workbox SW so we can
 * handle `push` and `notificationclick` events — vite-plugin-pwa's
 * `generateSW` strategy doesn't expose those event hooks.
 *
 * Two responsibilities:
 *   1. Precache the build manifest, and open the app from it (below)
 *   2. Handle Web Push events — render the notification + route the click
 *
 * The Workbox `precacheAndRoute` call below uses `self.__WB_MANIFEST`,
 * which vite-plugin-pwa's `injectManifest` plugin replaces at build-time
 * with the actual list of precachable assets. Keep the literal string —
 * the plugin looks for it.
 */
import { precacheAndRoute } from 'workbox-precaching'
import { DEEP_LINK_PARAMS } from './lib/deep-link'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ revision: string | null; url: string }>
}

// ─── Page loads ─────────────────────────────────────────────────────────
// `/app/` opens from the copy of the app saved on the phone. Workbox compares
// the whole address, so on its own it sends `/app/?session=<id>` to the
// network, and a reminder tapped in a basement car park opened the browser's
// error page. It ignores the params matched here when it looks for the saved
// page. The page still gets them, because the address doesn't change.
//
// Exact names only, and no catch-all for every page load: a sign-in comes
// back with `?code=` and `?state=`, and has to keep going to the network.
precacheAndRoute(self.__WB_MANIFEST, {
  ignoreURLParametersMatching: [
    // Workbox's own two, which this option replaces.
    /^utm_/,
    /^fbclid$/,
    ...DEEP_LINK_PARAMS.map((name) => new RegExp(`^${name}$`)),
  ],
})

// ─── Web Push event handler ─────────────────────────────────────────────
// Payload shape (lambda/index.js handlePushDispatch):
//   { title, body, url?, tag?, session_id?, kind?: 'before' | 'expiry' | 'check' }
//
// Each reminder carries its own tag (pp-<session>-<fire ms>). A new tag
// always alerts; the old shared per-session tag made Chrome replace earlier
// reminders silently, so the final "expires now" could arrive without sound.
// To keep the tray tidy we close the session's earlier reminders ourselves.
type PushPayload = {
  title?: string
  body?: string
  url?: string
  tag?: string
  session_id?: string | null
  kind?: 'before' | 'expiry' | 'check' | null
}

// lib.dom drops some options Chrome and Firefox still honour.
type RichNotificationOptions = NotificationOptions & {
  renotify?: boolean
  vibrate?: number[]
  timestamp?: number
}
self.addEventListener('push', (event: PushEvent) => {
  if (!event.data) {
    // Browser shouldn't deliver dataless pushes when userVisibleOnly is set,
    // but guard anyway — better a generic notification than a silent failure
    // that could trigger Chrome's auto-unsubscribe behaviour.
    event.waitUntil(
      self.registration.showNotification('ParkProof', {
        body: 'You have an update.',
        // Relative paths — Notification.icon resolves against the SW's
        // own URL (/app/service-worker.js), so 'pwa-192x192.png' becomes
        // /app/pwa-192x192.png. Leading-slash absolute paths would 404
        // after the two-app cutover.
        icon: 'pwa-192x192.png',
        badge: 'pwa-64x64.png',
      }),
    )
    return
  }

  let payload: PushPayload = {}
  try {
    payload = event.data.json() as typeof payload
  } catch {
    // Non-JSON payload (shouldn't happen from our sender, but be resilient).
    payload = { title: 'ParkProof', body: event.data.text() }
  }

  const title = payload.title || 'ParkProof'
  const sessionId = payload.session_id || null
  const tag = payload.tag || `parkproof-${Date.now()}`
  const isExpiry = payload.kind === 'expiry'
  const options: RichNotificationOptions = {
    body: payload.body || '',
    // Relative paths — see comment above. Resolves to /app/pwa-*.png
    // because the SW lives at /app/service-worker.js post-cutover.
    icon: 'pwa-192x192.png',
    badge: 'pwa-64x64.png',
    tag,
    // Alert even if a notification with this tag is already showing (a push
    // from an older server that still reused the session tag). Turned off
    // below when the one showing is the in-tab copy of this same reminder.
    renotify: true,
    // The final reminder stays on screen until dismissed on desktop.
    requireInteraction: isExpiry,
    vibrate: isExpiry ? [300, 150, 300, 150, 300] : [200, 100, 200],
    timestamp: Date.now(),
    // data carries the click-through URL into the notificationclick handler.
    data: { url: payload.url || '/', session_id: sessionId },
  }

  event.waitUntil(
    (async () => {
      if (sessionId) {
        // Close this session's earlier reminders so only the newest shows.
        const open = await self.registration.getNotifications()
        for (const n of open) {
          const data = n.data as { session_id?: string; in_tab?: boolean } | undefined
          if (data?.session_id === sessionId && n.tag !== tag) n.close()
          // The in-tab copy of this same reminder already alerted (an open
          // page shows it through this registration on Android): replace it
          // quietly instead of buzzing a second time.
          if (n.tag === tag && data?.in_tab === true) options.renotify = false
        }
      }
      await self.registration.showNotification(title, options)
    })(),
  )
})

// ─── Notification click handler ─────────────────────────────────────────
// A tapped reminder opens at the address it carries, in a ParkProof window
// that is already open when there is one.
//
// It has to be one this worker runs, which is all matchAll lists. The browser
// refuses to move any other window on the site: the website's front page, or
// ParkProof since a Google or Apple sign-in, which comes back to
// /auth/callback, outside /app/. The worker used to take the first window
// whatever it was, and then the tap did nothing at all.
self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  const url =
    (event.notification.data as { url?: string } | undefined)?.url || '/'
  event.waitUntil(openAt(url))
})

async function openAt(url: string): Promise<unknown> {
  // The last one used comes first.
  const [open] = await self.clients.matchAll({ type: 'window' })
  try {
    const moved = await open?.navigate(url)
    // focus() last: a tap lets the worker bring up one window, once.
    if (moved) return await moved.focus()
  } catch {
    // It closed in the meantime, say. A new window, then.
  }
  return self.clients.openWindow(url)
}

// Activate immediately on update — no stale "old SW still running" state
// when we ship the schedule-layer changes later.
self.addEventListener('install', () => {
  self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
