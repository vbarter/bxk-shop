import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createApi } from './server/index.mjs'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env } as Record<string, string>
  return {
    plugins: [
      vue(),
      {
        name: 'xbuding-local-api',
        configureServer(server) {
          const api = createApi({ origin: env.APP_ORIGIN, database: env.DATABASE_PATH, security: { env } })
          server.middlewares.use(api.handler)
          server.httpServer?.once('close', api.close)
        },
        configurePreviewServer(server) {
          const api = createApi({ origin: env.APP_ORIGIN, database: env.DATABASE_PATH, security: { env } })
          server.middlewares.use(api.handler)
          server.httpServer?.once('close', api.close)
        },
      },
    ],
  }
})
