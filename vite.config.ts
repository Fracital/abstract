import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { handleAiChat, handleAiModels, type AiConfig } from './server/ai.ts'
import { createChat, type ChatOptions } from './server/chat.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './server/mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM } from './server/music.ts'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'

function proxies(): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    if (request.url?.split('?')[0] === '/api/mullvad/locations') void handleMullvadLocations(request, response)
    else next()
  }
  return {
    name: 'proxies',
    configResolved(config) {
      copyProxyAssets(config.publicDir)
    },
    configureServer(server) {
      server.httpServer?.on('upgrade', handleMullvadUpgrade)
      server.httpServer?.on('upgrade', handleWispUpgrade)
      server.middlewares.use(route)
    },
    configurePreviewServer(server) {
      server.httpServer.on('upgrade', handleMullvadUpgrade)
      server.httpServer.on('upgrade', handleWispUpgrade)
      server.middlewares.use(route)
    },
  }
}

function aiRelay(config: AiConfig): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    const path = request.url?.split('?')[0]
    if (path === '/api/ai/chat') void handleAiChat(request, response, config)
    else if (path === '/api/ai/models') void handleAiModels(request, response, config)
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

function chatServer(file: string, options: ChatOptions): Plugin {
  let handleChat: ReturnType<typeof createChat> | null = null
  const route: Connect.NextHandleFunction = (request, response, next) => {
    if (!request.url?.startsWith('/api/chat/')) return next()
    handleChat ??= createChat(file, options)
    void handleChat(request, response)
  }
  return {
    name: 'chat-server',
    configureServer(server) {
      server.middlewares.use(route)
    },
    configurePreviewServer(server) {
      server.middlewares.use(route)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['NAVY_', 'CHAT_', 'MUSIC_'])
  const music = { '/api/music': { target: env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM, changeOrigin: true } }
  // Allow Cloudflare quick tunnels (random *.trycloudflare.com subdomains) and
  // any other tunnel hosts listed in ALLOWED_HOSTS (comma-separated).
  const allowedHosts = ['.trycloudflare.com', ...(process.env.ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean)]
  return {
    server: { proxy: music, allowedHosts },
    preview: { proxy: music, allowedHosts },
    plugins: [
      react(),
      proxies(),
      aiRelay({ apiKey: env.NAVY_API_KEY, baseUrl: env.NAVY_BASE_URL }),
      chatServer(resolve(env.CHAT_DB_PATH || 'data/chat.db'), {
        owners: (env.CHAT_OWNERS ?? '').split(','),
        sdkDir: resolve('sdk'),
        siteName: env.CHAT_SITE_NAME,
        publicUrl: env.CHAT_PUBLIC_URL,
      }),
    ],
    build: {
      rolldownOptions: {
        input: { main: 'index.html', background: 'background.html' },
      },
    },
  }
})
