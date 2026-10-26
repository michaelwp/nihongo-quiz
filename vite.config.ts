import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // The API server (server/index.ts, `npm run dev:api`). Proxying keeps
    // the app and its auth cookies on one origin.
    proxy: {
      // xfwd adds X-Forwarded-For, so the API rate-limits per browser
      // rather than treating every request as coming from Vite.
      '/api': { target: `http://localhost:${process.env.API_PORT ?? 3001}`, xfwd: true },
    },
  },
})
