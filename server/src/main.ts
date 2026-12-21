import { join } from 'node:path'
import { serveStatic } from '@hono/bun'
import { configFromEnv, openAina, publicUrl } from './app'
import { loginPolicy } from './auth/logins'
import { text } from './core/text'

/** The one process: API, MCP and the built web app (web/dist) on one port. */
const config = configFromEnv()
const webDist = join(import.meta.dir, '..', '..', 'web', 'dist')

const aina = openAina(config.dataDir)
const app = aina.http({
  staticFiles: [serveStatic({ root: webDist }), serveStatic({ root: webDist, path: 'index.html' })],
  ...(config.origins ? { origins: config.origins } : {}),
})
const server = Bun.serve({ port: config.port, fetch: app.fetch })
console.log(`aina listening on http://localhost:${server.port} (data: ${config.dataDir})`)

const setup = aina.setupLink(publicUrl(config, server.port))
if (setup) console.log(`${text.cli.setupLink(loginPolicy.linkMs / 60_000)}\n${setup}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.stop()
    aina.close()
    process.exit(0)
  })
}
