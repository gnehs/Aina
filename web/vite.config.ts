import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const backend = process.env.AINA_BACKEND ?? 'http://localhost:3000'

/**
 * The dev server forwards the server's paths to the backend. `changeOrigin` stays off on purpose: the
 * browser's Origin (this dev server) must match the Host the backend sees, or the backend refuses
 * cookie writes with bad_origin. Links printed by the backend point at AINA_ORIGIN; set it to this
 * dev server's address so login links land here.
 */
const forward = { target: backend, changeOrigin: false }

export default defineConfig({
  plugins: [react()],
  build: { target: 'es2023' },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': forward, '/auth': forward, '/mcp': forward, '/healthz': forward },
  },
})
