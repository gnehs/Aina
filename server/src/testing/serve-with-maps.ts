/**
 * The server with a map cutter that reaches no network, for the browser check of apps that show a map
 * (web/scripts/verify-app-maps.ts). `main.ts` cannot be told to do this. The cutter hands out the map in the
 * fixtures whatever it is asked for, and waits while `<data>/hold-maps` is there.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { type ServeStatic, webApp } from '../adapters/static'
import { configFromEnv, openAina } from '../app'

const config = configFromEnv()
const repo = join(import.meta.dir, '..', '..', '..')
const fixture = join(repo, 'web/scripts/fixtures/maps/station.pmtiles')
const program = join(config.dataDir, 'fixture-pmtiles')
mkdirSync(config.dataDir, { recursive: true })
writeFileSync(
  program,
  `#!${process.execPath}
import { copyFileSync, existsSync, statSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--dry-run')) {
  console.error('archive size of ' + statSync(${JSON.stringify(fixture)}).size + ' B')
} else {
  process.stderr.write('fetching chunks  40% |##|\\r')
  while (existsSync(${JSON.stringify(join(config.dataDir, 'hold-maps'))})) await Bun.sleep(100)
  copyFileSync(${JSON.stringify(fixture)}, args[2])
}
`,
)
chmodSync(program, 0o755)

/** Enough of Hono's `serveStatic`, which only main.ts may import. */
const serveStatic: ServeStatic =
  ({ root, path }) =>
  async (c, next) => {
    const file = Bun.file(join(root, normalize(path ?? (c.req.path === '/' ? 'index.html' : c.req.path))))
    if (!(await file.exists())) return next()
    return new Response(file)
  }
const aina = openAina(config.dataDir, {
  ...config,
  env: process.env,
  maps: { program, source: () => Promise.resolve('fixture') },
})
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: config.port,
  idleTimeout: 60,
  fetch: (request, bun) => app.fetch(request, { requestIP: (r: Request) => bun.requestIP(r) }),
})
const port = server.port ?? config.port
const app = aina.http({ staticFiles: webApp(serveStatic, join(repo, 'web/dist')), port })
console.log(`aina listening on http://localhost:${port}`)
const setup = aina.setupLink()
if (setup) console.log(setup)
process.on('SIGTERM', () => process.exit(0))
