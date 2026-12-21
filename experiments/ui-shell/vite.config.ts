import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react()],
  build: { target: "es2023" },
  server: { port: 5310, strictPort: true },
  preview: { port: 5311, strictPort: true },
})
