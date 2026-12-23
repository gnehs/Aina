import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { see, solar } from '../../ui/gallery/plugins'

/** The parts of web/src/ui/parts in every state, for looking at while changing them. Never part of the site. */
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [solar, see, react()],
  server: { port: 5175 },
})
