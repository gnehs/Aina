// Notifications, and nothing else (docs/decisions/72). No fetch handler and no cache, so it changes nothing
// about how any page is loaded. Its scope, /push/, is an address with no page: it controls none.

self.addEventListener('install', () => self.skipWaiting())

const wordsIn = (value) => (typeof value === 'string' ? value : undefined)

/** What came. A browser must show something for every push, readable or not, or it takes the permission away. */
function saidIn(data) {
  try {
    const { title, body, tag, url } = data.json() ?? {}
    return { title: wordsIn(title) || 'Aina', body: wordsIn(body), tag: wordsIn(tag), url: wordsIn(url) }
  } catch {
    return { title: 'Aina' }
  }
}

async function show({ title, body, tag, url }) {
  const more = { body, tag, renotify: Boolean(tag), icon: '/icon-192.png', data: { url } }
  try {
    await self.registration.showNotification(title, more)
  } catch {
    // An option this browser does not take is no reason to say nothing.
    await self.registration.showNotification(title)
  }
}

self.addEventListener('push', (event) => event.waitUntil(show(saidIn(event.data))))

/** An address on this Aina and no other. */
const pathOf = (url) => (typeof url === 'string' && /^\/(?![/\\])/.test(url) ? url : '/')

/** Asks a tab, and waits a moment for it to answer. A tab that is not one of Aina's screens says nothing. */
function ask(tab, message) {
  return new Promise((done) => {
    const channel = new MessageChannel()
    const late = setTimeout(() => done(false), 700)
    channel.port1.onmessage = (answer) => {
      clearTimeout(late)
      done(answer.data === true)
    }
    tab.postMessage(message, [channel.port2])
  })
}

async function open(url) {
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const able = await Promise.all(tabs.map((tab) => ask(tab, { type: 'aina:can-open' })))
  const rank = (tab) => (tab.focused ? 0 : tab.visibilityState === 'visible' ? 1 : 2)
  const [tab] = tabs.filter((_, i) => able[i]).sort((a, b) => rank(a) - rank(b))
  if (!tab) return void (await self.clients.openWindow(url))
  tab.postMessage({ type: 'aina:open', url })
  await tab.focus()
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(open(pathOf(event.notification.data?.url)))
})

const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

// The browser replaced the subscription by itself. When it says neither which, or this fails, the next page of
// Aina that is opened finds out (state/push.ts).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const options = event.oldSubscription?.options
      const next = event.newSubscription ?? (options && (await self.registration.pushManager.subscribe(options)))
      if (!next) return
      await fetch('/api/actions/account.push_renew', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: next.endpoint,
          p256dh: base64url(next.getKey('p256dh')),
          auth: base64url(next.getKey('auth')),
        }),
      })
    })(),
  )
})
