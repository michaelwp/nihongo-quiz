import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { openaiProxyPlugin } from './vite-plugins/openaiProxy.ts'
import { vocabularyStorePlugin } from './vite-plugins/vocabularyStore.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Third argument '' loads every var (not just VITE_-prefixed ones) into
  // this Node-side config, without exposing them to client code via
  // import.meta.env. API_KEY only ever lives here and in the dev-server
  // middleware — never in the browser bundle.
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), openaiProxyPlugin(env.API_KEY), vocabularyStorePlugin()],
  }
})
