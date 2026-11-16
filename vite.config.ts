import { statSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { handleAiChat, handleAiModels, type AiConfig } from './server/ai.ts'
import { createChat } from './server/chat.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './server/mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM } from './server/music.ts'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'
import { handleRobloxApi } from './server/roblox-api.ts'
import { BLOX_HEADERS, BLOX_PAGE, createRobloxMint } from './server/roblox.ts'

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

const BLOX_DIR = resolve('public', 'blox')
const bloxFileMissing = (path: string) => {
  const file = resolve('public', path.slice(1))
  try {
    return !(file.startsWith(BLOX_DIR + sep) && statSync(file).isFile())
  } catch {
    return true
  }
}

function roblox(mint: ReturnType<typeof createRobloxMint>, getChat: () => ReturnType<typeof createChat>): Plugin {
  const route: Connect.NextHandleFunction = (request, response, next) => {
    const path = request.url?.split('?')[0]
    if (path === '/api/refract-mint') return void mint(request, response)
    if (path?.startsWith('/api/roblox/')) {
      return void handleRobloxApi(request, response, { getUserId: (incoming) => getChat().getUserId(incoming) })
    }
    // The play folder is a static snapshot: a missing file (e.g. config.json) must 404 so it uses
    // its defaults, not fall back to the SPA's index.html.
    if (path?.startsWith('/blox/') && bloxFileMissing(path)) {
      response.statusCode = 404
      return void response.end('Not found')
    }
    if (path === BLOX_PAGE) for (const [name, value] of Object.entries(BLOX_HEADERS)) response.setHeader(name, value)
    next()
  }
  return {
    name: 'roblox',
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['ai_', 'CHAT_', 'MUSIC_', 'REFRACT_'])
  const music = { '/api/music': { target: env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM, changeOrigin: true } }
  const allowedHosts = ['.trycloudflare.com', ...(process.env.ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean)]
  let chat: ReturnType<typeof createChat> | null = null
  const getChat = () => {
    chat ??= createChat(resolve(env.CHAT_DB_PATH || 'data/chat.db'), {
      owners: (env.CHAT_OWNERS ?? '').split(','),
      sdkDir: resolve('sdk'),
      siteName: env.CHAT_SITE_NAME,
      publicUrl: env.CHAT_PUBLIC_URL,
    })
    return chat
  }
  const ai = {
    apiKey: env.ai_key,
    baseUrl: env.ai_base,
    fallbackKey: env.ai_fallback_key,
    fallbackBase: env.ai_fallback_base,
    userWeeklyTokenLimit: Number(env.ai_user_weekly_token_limit) || 100_000,
    maxOutputTokens: Number(env.ai_max_output_tokens) || 1024,
    usageFile: env.ai_usage_file || 'data/ai-user-token-usage.json',
    hcaptchaSiteKey: env.ai_hcaptcha_site_key,
    hcaptchaSecretKey: env.ai_hcaptcha_secret_key,
    getUserId: (request: IncomingMessage) => getChat().getUserId(request),
  }
  return {
    server: { proxy: music, allowedHosts },
    preview: { proxy: music, allowedHosts },
    plugins: [
      react(),
      proxies(),
      aiRelay(ai),
      roblox(
        createRobloxMint({
          partnerKey: env.REFRACT_PARTNER_KEY,
          origins: (env.REFRACT_ORIGINS || 'https://abstracteducation.loan').split(',').map((origin) => origin.trim()),
          getUserId: (request) => getChat().getUserId(request),
        }),
        getChat,
      ),
      chatServer(getChat),
    ],
    build: {
      rolldownOptions: {
        input: { main: 'index.html', background: 'background.html' },
      },
    },
  }
})
