import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { icons } from './icons'
import { words } from './languages'
import { styles } from './styles'

const backend = process.env.AINA_BACKEND ?? 'http://localhost:3000'

/**
 * The dev server forwards the server's paths to the backend. `changeOrigin` stays off on purpose: the
 * browser's Origin (this dev server) must match the Host the backend sees, or the backend refuses
 * cookie writes with bad_origin. Links printed by the backend point at AINA_ORIGIN; set it to this
 * dev server's address so login links land here.
 */
const forward = { target: backend, changeOrigin: false }

/** A `.br` and a `.gz` beside every built script and stylesheet, for server/src/adapters/static.ts to send. */
function precompress(): Plugin {
  const br = promisify(brotliCompress)
  const gz = promisify(gzip)
  let dir = ''
  return {
    name: 'aina-precompress',
    apply: 'build',
    configResolved: (config) => {
      dir = join(config.root, config.build.outDir, config.build.assetsDir)
    },
    // Not closeBundle: that one also runs after a failed build, and its error would hide the real one.
    async writeBundle() {
      const files = (await readdir(dir)).filter((f) => /\.(js|css|svg)$/.test(f))
      await Promise.all(
        files.map(async (f) => {
          const path = join(dir, f)
          const body = await readFile(path)
          // Level 9 is within a few percent of the slowest one and takes about a second for everything.
          const params = { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: body.length }
          await Promise.all([
            br(body, { params }).then((b) => writeFile(`${path}.br`, b)),
            gz(body, { level: 9 }).then((b) => writeFile(`${path}.gz`, b)),
          ])
        }),
      )
    },
  }
}

export default defineConfig({
  plugins: [words(), icons(join(import.meta.dirname, 'src')), react(), styles.plugin, precompress()],
  css: { postcss: { plugins: [styles.postcss] } },
  build: { target: 'es2023' },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': forward,
      '/auth': forward,
      '/mcp': forward,
      '/healthz': forward,
      '/git': forward,
      '/app/': forward,
      '/hooks': forward,
      '/calendar-feed': forward,
      '/connect.md': forward,
      '/oauth': forward,
      '/.well-known': forward,
    },
  },
})
