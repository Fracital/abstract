import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { handleAiChat, type AiConfig } from './server/ai.ts'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'

function proxies(): Plugin {
  return {
    name: 'proxies',
    configResolved(config) {
      copyProxyAssets(config.publicDir)
    },
    configureServer(server) {
      server.httpServer?.on('upgrade', handleWispUpgrade)
    },
    configurePreviewServer(server) {
      server.httpServer.on('upgrade', handleWispUpgrade)
    },
  }
}

function aiRelay(config: AiConfig): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    if (request.url?.split('?')[0] === '/api/ai/chat') void handleAiChat(request, response, config)
    else next()
  }
  return {
    name: 'ai-relay',
    configureServer(server) {
      server.middlewares.use(route)
    },
    configurePreviewServer(server) {
      server.middlewares.use(route)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'NAVY_')
  return {
    plugins: [react(), proxies(), aiRelay({ apiKey: env.NAVY_API_KEY, baseUrl: env.NAVY_BASE_URL })],
    build: {
      rolldownOptions: {
        input: { main: 'index.html', background: 'background.html' },
      },
    },
  }
})
