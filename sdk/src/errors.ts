/**
 * Sends what goes wrong in the page back to Aina, where whoever wrote the app reads it with get_app.
 * Every app gets this, whether or not it imports the SDK (server/src/apps/bundle.ts).
 */
const most = 10
let sent = 0

function report(e: unknown) {
  if (sent++ >= most) return
  const error = e instanceof Error ? e : new Error(String(e))
  void fetch('/_aina/error', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: `${error.name}: ${error.message}`.slice(0, 1000),
      stack: (error.stack ?? '').slice(0, 8000),
      path: location.pathname.slice(0, 500),
    }),
    keepalive: true,
  }).catch(() => undefined)
}

window.addEventListener('error', (e) => report(e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => report(e.reason))
