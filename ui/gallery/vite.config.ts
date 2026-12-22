import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** Every component in every state, for looking at while changing them. Never part of the site. */
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@aina/ui': new URL('../src/index.ts', import.meta.url).pathname,
      '@aina/sdk': new URL('./sdk.ts', import.meta.url).pathname,
    },
  },
  build: { modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
  server: { port: 5174 },
})
