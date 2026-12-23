/**
 * The server with the in-process stand-in for the runner (testing/backend-runner.ts), for the browser check
 * of apps that have a server side. `main.ts` cannot be told to do this.
 */
import { join, normalize } from 'node:path'
import { type ServeStatic, webApp } from '../adapters/static'
import { configFromEnv, openAina } from '../app'
import { createInProcessRunner } from './backend-runner'

const config = configFromEnv()
/** Enough of Hono's `serveStatic`, which only main.ts may import. */
const serveStatic: ServeStatic =
  ({ root, path }) =>
  async (c, next) => {
    const file = Bun.file(join(root, normalize(path ?? (c.req.path === '/' ? 'index.html' : c.req.path))))
    if (!(await file.exists())) return next()
    return new Response(file)
  }
const aina = openAina(config.dataDir, { ...config, env: process.env, backendRunner: createInProcessRunner().runner })
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: config.port,
  idleTimeout: 60,
  fetch: (request, bun) => app.fetch(request, { requestIP: (r: Request) => bun.requestIP(r) }),
})
const port = server.port ?? config.port
const app = aina.http({
  staticFiles: webApp(serveStatic, join(import.meta.dir, '..', '..', '..', 'web', 'dist')),
  port,
})
console.log(`aina listening on http://localhost:${port}`)
const setup = aina.setupLink()
if (setup) console.log(setup)
process.on('SIGTERM', () => process.exit(0))
