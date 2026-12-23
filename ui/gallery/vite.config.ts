import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { drawingsIn } from '../../server/src/core/solar-drawings'

/** Every drawing, where an app would have the few it names (server/src/apps/icons.ts). */
const solar: Plugin = {
  name: 'aina-solar',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('/ui/src/solar.ts')) return null
    const svg = readFileSync(new URL('../src/solar.svg', import.meta.url), 'utf8')
    return `export const solar = ${JSON.stringify(Object.fromEntries(drawingsIn(svg)))}`
  },
}

/** Every component in every state, for looking at while changing them. Never part of the site. */
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [solar, react()],
  resolve: {
    alias: {
      '@aina/ui/date': new URL('../src/date/index.ts', import.meta.url).pathname,
      '@aina/ui': new URL('../src/index.ts', import.meta.url).pathname,
      '@aina/sdk': new URL('./sdk.ts', import.meta.url).pathname,
    },
  },
  build: { modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
  server: { port: 5174 },
})
