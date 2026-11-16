import { createReadStream, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { handleAiChat, handleAiModels, type AiConfig } from './ai.ts'
import { createChat } from './chat.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM, proxyMusic } from './music.ts'
import { handleOperations, recordServerLog } from './operations.ts'
import { handleWispUpgrade } from './proxy.ts'
import { handleRobloxApi } from './roblox-api.ts'
import { BLOX_HEADERS, BLOX_PAGE, createRobloxMint } from './roblox.ts'

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../.env.local'))
} catch {}

const ai: AiConfig = {
  apiKey: process.env.ai_key,
  baseUrl: process.env.ai_base,
  fallbackKey: process.env.ai_fallback_key,
  fallbackBase: process.env.ai_fallback_base,
  userWeeklyTokenLimit: Number(process.env.ai_user_weekly_token_limit) || 100_000,
  maxOutputTokens: Number(process.env.ai_max_output_tokens) || 1024,
  usageFile: process.env.ai_usage_file || 'data/ai-user-token-usage.json',
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
  getUserId: () => null,
}
const musicUpstream = process.env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM
const handleChat = createChat(resolve(process.env.CHAT_DB_PATH || resolve(import.meta.dirname, '../data/chat.db')), {
  owners: (process.env.CHAT_OWNERS ?? '').split(','),
  sdkDir: resolve(import.meta.dirname, '../sdk'),
  siteName: process.env.CHAT_SITE_NAME,
  publicUrl: process.env.CHAT_PUBLIC_URL,
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
})
ai.getUserId = (request) => handleChat.getUserId(request)
const handleRobloxMint = createRobloxMint({
  partnerKey: process.env.REFRACT_PARTNER_KEY,
  origins: (process.env.REFRACT_ORIGINS || 'https://abstracteducation.loan').split(',').map((origin) => origin.trim()),
  getUserId: (request) => handleChat.getUserId(request),
})
const handleOps = (request: IncomingMessage, response: ServerResponse) =>
  handleOperations(request, response, {
    cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
    spaceshipApiKey: process.env.SPACESHIP_API_KEY,
    spaceshipApiSecret: process.env.SPACESHIP_API_SECRET,
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
  })
const root = resolve(import.meta.dirname, '../dist')
const assets = resolve(root, 'assets')
const port = Number(process.env.PORT) || 8080

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function findFile(pathname: string) {
  try {
    const file = resolve(root, `.${decodeURIComponent(pathname)}`)
    return file.startsWith(root + sep) && statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost')
  const startedAt = Date.now()
  if (pathname !== '/api/admin/ops/logs' && pathname !== '/api/chat/events') {
    response.once('finish', () => {
      const status = response.statusCode
      recordServerLog({
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        source: 'http',
        message: `${request.method ?? 'GET'} ${pathname} ${status} ${Date.now() - startedAt}ms`,
      })
    })
  }
  if (pathname === '/api/ai/chat') return void handleAiChat(request, response, ai)
  if (pathname === '/api/ai/models') return void handleAiModels(request, response, ai)
  if (pathname === '/api/admin/ops' || pathname.startsWith('/api/admin/ops/')) return void handleOps(request, response)
  if (pathname.startsWith('/api/chat/')) return void handleChat(request, response)
  if (pathname.startsWith('/api/music/')) return proxyMusic(musicUpstream, request, response)
  if (pathname === '/api/mullvad/locations') return void handleMullvadLocations(request, response)
  if (pathname === '/api/refract-mint') return void handleRobloxMint(request, response)
  if (pathname.startsWith('/api/roblox/')) {
    return void handleRobloxApi(request, response, { getUserId: (incoming) => handleChat.getUserId(incoming) })
  }
  const found = findFile(pathname)
  // The play folder is a static snapshot: a missing file under /blox/ must 404 (so it uses its
  // defaults), not fall back to the SPA's index.html.
  if (!found && pathname.startsWith('/blox/')) {
    response.statusCode = 404
    return void response.end('Not found')
  }
  const file = found ?? resolve(root, 'index.html')
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  if (pathname === BLOX_PAGE) for (const [name, value] of Object.entries(BLOX_HEADERS)) response.setHeader(name, value)
  if (file.startsWith(assets + sep)) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  }
  createReadStream(file)
    .on('error', () => response.destroy())
    .pipe(response)
})
  .on('upgrade', (request, socket, head) => {
    if (handleMullvadUpgrade(request, socket, head)) return
    if (!handleWispUpgrade(request, socket, head)) socket.end()
  })
  .listen(port, () => console.log(`abstract is running on http://localhost:${port}`))
