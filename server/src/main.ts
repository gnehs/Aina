import { join } from 'node:path'
import { serveStatic } from '@hono/bun'
import { openAina } from './app'

/** The one process: API, MCP and the built web app (web/dist) on one port. */
const dataDir = process.env.AINA_DATA ?? join(import.meta.dir, '..', '..', 'data')
const webDist = join(import.meta.dir, '..', '..', 'web', 'dist')
const port = Number(process.env.PORT ?? 3000)

const aina = openAina(dataDir)
const app = aina.http({
  staticFiles: [serveStatic({ root: webDist }), serveStatic({ root: webDist, path: 'index.html' })],
})
const server = Bun.serve({ port, fetch: app.fetch })
console.log(`aina listening on http://localhost:${server.port} (data: ${dataDir})`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.stop()
    aina.close()
    process.exit(0)
  })
}
