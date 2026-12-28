import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { serveStatic } from '@hono/bun'
import { isSafeIssuer } from './actions/settings'
import { isUpload } from './adapters/body'
import type { LiveHandler } from './adapters/live'
import { webApp } from './adapters/static'
import { configFromEnv, languageIn, openAina } from './app'
import { loginPolicy } from './auth/logins'
import { setServerLanguage } from './core/speaking'
import { text } from './core/text'
import { isolates } from './isolate/pool'

/** The one process: API, MCP and the built web app (web/dist) on one port. */
const config = configFromEnv()
// What keeps it from starting is said in the environment's language, everything after in the setting's.
setServerLanguage(languageIn(process.env))
const webDist = join(import.meta.dir, '..', '..', 'web', 'dist')

const aina = openAina(config.dataDir, { ...config, env: process.env })
const speakAsSet = () => setServerLanguage(aina.settings.value('language'))
speakAsSet()
aina.settings.onChange(speakAsSet)
// Requests are handled after this module has run, so `app` exists by the first one; it needs the
// port actually bound (PORT=0 picks one) to know this machine's own addresses.
const server = Bun.serve({
  port: config.port,
  // Bun drops a request that is quiet for 10 seconds; one that waits for an isolate may take longer.
  idleTimeout: 60,
  // No limit of its own: this one cannot change while it runs. An upload is counted as it is written, against
  // the setting of that moment, and every other body where adapters/http.ts reads it.
  maxRequestBodySize: Number.MAX_SAFE_INTEGER,
  fetch(request, bun) {
    const address = bun.requestIP(request)
    // Reading a large upload back to hash it can be quiet for longer than idleTimeout.
    // So can a push, while it is checked and built, and a clone.
    if (isUpload(request) || new URL(request.url).pathname.startsWith('/git/')) bun.timeout(request, 255)
    aina.rememberClientIp(request, address?.address ?? null)
    // Not `bun` itself: a route that has read its body holds another Request, which Bun does not know.
    return app.fetch(request, {
      requestIP: () => address,
      upgrade: (live: LiveHandler, protocol?: string) =>
        bun.upgrade(request, {
          data: live,
          ...(protocol ? { headers: { 'sec-websocket-protocol': protocol } } : {}),
        }),
    })
  },
  websocket: {
    data: {} as LiveHandler,
    maxPayloadLength: 256 * 1024,
    // A slow phone gets fewer pictures, not a growing pile of old ones: actions/browser.ts waits for `drawn`.
    backpressureLimit: 8 * 1024 * 1024,
    open: (ws) => ws.data.open(ws),
    message: (ws, data) => ws.data.message(data),
    close: (ws) => ws.data.close(),
  },
})
const port = server.port ?? config.port
const app = aina.http({
  staticFiles: webApp(serveStatic, webDist),
  port,
})
console.log(`aina listening on http://localhost:${port} (data: ${config.dataDir})`)
if (!aina.settings.value('origins').length) console.log(text.cli.localOnly(port))
const issuer = aina.settings.value('sso.issuer')
if (issuer && !isSafeIssuer(issuer)) console.warn(text.cli.insecureOidcIssuer(issuer))

// Whether children that open other people's files can reach ours: the databases and keys next to them. When
// they can, the features that need them stay off and the log says why. Everything else works.
const own = readdirSync(config.dataDir, { withFileTypes: true }).filter((f) => f.isFile())
void isolates.check(own.map((f) => join(config.dataDir, f.name)))

const setup = aina.setupLink()
if (setup) console.log(`${text.cli.setupLink(loginPolicy.linkMs / 60_000)}\n${setup}`)

// Automatic restore points. The schedule keeps its state in each project's log.db, so a restart picks up
// where it left off; checking every few minutes keeps an hourly point at most a few minutes late.
const tickPoints = () => {
  for (const f of aina.pointSchedule.tick().failed) console.error(text.cli.scheduleFailed(f.id), f.error)
}
tickPoints()
const pointTimer = setInterval(tickPoints, 5 * 60_000)

/** Uploads nobody finished and links nobody used, so half files do not pile up. */
const sweepUploads = () => aina.sweepUploads().catch((e) => console.error(text.cli.sweepFailed, e))
void sweepUploads()
const sweepTimer = setInterval(sweepUploads, 5 * 60_000)
/** Old versions of apps, and restore points from before it was written down which of those they need. */
const tidyApps = async () => {
  for (const f of await aina.tidyApps()) console.error(`apps: old versions in ${f.id} were not all looked at`, f.error)
}
void tidyApps()
const appsTimer = setInterval(tidyApps, 60 * 60_000)
/** Deleted projects whose files are not all gone: a stop in the middle, or the terminal program was away. */
const clearDeleted = () => aina.deletion.settle().catch((e) => console.error(text.cli.sweepFailed, e))
void clearDeleted()
const deletedTimer = setInterval(clearDeleted, 5 * 60_000)
/** What `bun run --cwd server settings` changed meanwhile, in a process of its own. */
const followSettings = setInterval(() => {
  try {
    if (aina.settings.follow()) for (const problem of aina.settings.problems()) console.warn(problem)
  } catch (e) {
    console.error(text.cli.settingsNotRead, e)
  }
}, 1_000)
void aina.browser.tidy()
void aina.terminal.tidy()

/** Schedules, and what webhooks and people set off. Its state is in aina.db, so it goes on after a restart. */
const tickAutomation = () => {
  try {
    aina.automation.tick()
  } catch (e) {
    console.error(text.cli.automationFailed, e)
  }
}
tickAutomation()
const automationTimer = setInterval(tickAutomation, 1_000)

/**
 * Docker sends SIGKILL 10 seconds after SIGTERM by default. Requests still running get most of that,
 * then lose their connections; closing the databases folds each WAL into its file and takes the -wal
 * and -shm files away. A write transaction or a restore point never spans an await, so neither is
 * ever cut in half here: the handler runs between them.
 */
const drainMs = 6_000
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  clearInterval(pointTimer)
  clearInterval(sweepTimer)
  clearInterval(appsTimer)
  clearInterval(deletedTimer)
  clearInterval(automationTimer)
  clearInterval(followSettings)
  // First, and beside the drain: agents' calls end with it, and no Chromium or command may be left behind.
  const browserGone = aina.browser.stop().catch((e) => console.error(text.cli.browserStopFailed, e))
  const terminalGone = aina.terminal.stop().catch((e) => console.error(text.cli.terminalStopFailed, e))
  const sent = aina.automation.stop()
  aina.push.stop()
  const mapsGone = aina.maps.stop().catch((e) => console.error('maps: stopping failed', e))
  // Whoever waits for a picture gets the original now, so the drain does not wait for it.
  void aina.pictures.stop()
  const backendGone = aina.backends.stop().catch((e) => console.error(text.cli.backendStopFailed, e))
  const drained = await Promise.race([server.stop().then(() => true), Bun.sleep(drainMs).then(() => false)])
  if (!drained) await server.stop(true)
  else await Promise.race([sent, Bun.sleep(1_000)])
  await Promise.all([browserGone, terminalGone, backendGone, mapsGone])
  aina.close()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void shutdown())
