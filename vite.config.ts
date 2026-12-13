import type { IncomingMessage } from 'node:http'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { handleAiAdmin } from './server/ai-admin.ts'
import { handleFilterShieldAdmin } from './server/filter-shield.ts'
import { handleAiChat, handleAiModels, type AiConfig } from './server/ai.ts'
import { createChat } from './server/chat.ts'
import { handleGameProxy } from './server/games.ts'
import { handleLunaApi } from './server/luna.ts'
import { handleOperations } from './server/operations.ts'
import { handleUpdates, handleUpdatesAdmin } from './server/updates.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './server/mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM, proxyMusic } from './server/music.ts'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'

function proxies(getChat: () => ReturnType<typeof createChat>): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    const path = request.url?.split('?')[0] ?? ''
    if (path === '/api/mullvad/locations') void handleMullvadLocations(request, response)
    else if (path.startsWith('/api/gm/')) void handleGameProxy(request, response)
    else if (path === '/api/luna' || path.startsWith('/api/luna/')) void handleLunaApi(request, response)
    else if (path === '/api/music' || path.startsWith('/api/music/')) proxyMusic(process.env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM, request, response, () => getChat().isAdmin(request))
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

function chatServer(getChat: () => ReturnType<typeof createChat>): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    if (!request.url?.startsWith('/api/chat/')) return next()
    void getChat()(request, response)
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

function adminServer(getChat: () => ReturnType<typeof createChat>, ai: AiConfig): Plugin {
  const admin = {
    isOwner: (request: IncomingMessage) => getChat().isOwner(request),
    isAdmin: (request: IncomingMessage) => getChat().isAdmin(request),
    userId: (request: IncomingMessage) => getChat().getUserId(request),
  }
  const route: Connect.NextHandleFunction = (request, response, next) => {
    const path = request.url?.split('?')[0] ?? ''
    if (path === '/api/admin/ops' || path.startsWith('/api/admin/ops/')) {
      void handleOperations(request, response, {
        cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
        spaceshipApiKey: process.env.SPACESHIP_API_KEY,
        spaceshipApiSecret: process.env.SPACESHIP_API_SECRET,
        ...admin,
      })
    } else if (path === '/api/admin/shield' || path.startsWith('/api/admin/shield/')) {
      void handleFilterShieldAdmin(request, response, { isAdmin: admin.isAdmin })
    } else if (path === '/api/admin/ai' || path.startsWith('/api/admin/ai/')) {
      void handleAiAdmin(request, response, { ai, ...admin, userName: (id) => getChat().nameOf(id) })
    } else if (path === '/api/updates') {
      handleUpdates(request, response)
    } else if (path === '/api/admin/updates') {
      void handleUpdatesAdmin(request, response, { isAdmin: admin.isAdmin })
    } else next()
  }
  return {
    name: 'admin-server',
    configureServer(server) {
      server.middlewares.use(route)
    },
    configurePreviewServer(server) {
      server.middlewares.use(route)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['ai_', 'CHAT_', 'MUSIC_'])
  if (env.MUSIC_DEEZER_URL) process.env.MUSIC_DEEZER_URL = env.MUSIC_DEEZER_URL
  const allowedHosts = ['.trycloudflare.com', ...(process.env.ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean)]
  let chat: ReturnType<typeof createChat> | null = null
  const getChat = () => {
    chat ??= createChat(resolve(env.CHAT_DB_PATH || 'data/chat.db'), {
      moderationKey: env.ai_key,
      owners: (env.CHAT_OWNERS ?? '').split(','),
      sdkDir: resolve('sdk'),
      siteName: env.CHAT_SITE_NAME,
      publicUrl: env.CHAT_PUBLIC_URL,
      hcaptchaSiteKey: env.ai_hcaptcha_site_key,
      hcaptchaSecretKey: env.ai_hcaptcha_secret_key,
      hcaptchaHostname: env.ai_hcaptcha_hostname,
    })
    return chat
  }
  const ai = {
    apiBase: env.ai_base,
    apiKey: env.ai_key,
    userDailyTokenLimit: Number(env.ai_user_daily_token_limit) || 30_000,
    maxOutputTokens: Number(env.ai_max_output_tokens) || 768,
    usageFile: env.ai_usage_file || 'data/ai-user-token-usage.json',
    hcaptchaSiteKey: env.ai_hcaptcha_site_key,
    hcaptchaSecretKey: env.ai_hcaptcha_secret_key,
    hcaptchaHostname: env.ai_hcaptcha_hostname,
    getUserId: (request: IncomingMessage) => getChat().getUserId(request),
  }
  return {
    server: { allowedHosts },
    preview: { allowedHosts },
    plugins: [
      react(),
      proxies(getChat),
      aiRelay(ai),
      chatServer(getChat),
      adminServer(getChat, ai),
    ],
    build: {
      rolldownOptions: {
        input: { main: 'index.html', background: 'background.html' },
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              },
            ],
          },
        },
      },
    },
  }
})
