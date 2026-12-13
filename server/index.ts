import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, extname, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream'
import { brotliCompressSync, constants as zlibConstants, createBrotliCompress, createGzip, gzipSync } from 'node:zlib'
import { handleAiAdmin } from './ai-admin.ts'
import { handleAiChat, handleAiModels, type AiConfig } from './ai.ts'
import { checkFilterShield, handleFilterShieldAdmin } from './filter-shield.ts'
import { BLOX_PREFIX, createBloxHandler } from './blox.ts'
import { createChat } from './chat.ts'
import { createMintHandler, toNodeListener } from './refract-roblox-mint.js'
import { handleGameProxy } from './games.ts'
import { handleLunaApi } from './luna.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM, proxyMusic } from './music.ts'
import { handleOperations, recordServerLog } from './operations.ts'
import { ACTIVE_REV_PUBLISHERS } from './publishers.ts'
import { handleTerminal } from './terminal.ts'
import { handleWispUpgrade } from './proxy.ts'
import { handleUpdates, handleUpdatesAdmin } from './updates.ts'

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../.env.local'))
} catch {}

const ai: AiConfig = {
  apiBase: process.env.ai_base,
  apiKey: process.env.ai_key,
  userDailyTokenLimit: Number(process.env.ai_user_daily_token_limit) || 30_000,
  maxOutputTokens: Number(process.env.ai_max_output_tokens) || 768,
  usageFile: process.env.ai_usage_file || 'data/ai-user-token-usage.json',
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
  hcaptchaHostname: process.env.ai_hcaptcha_hostname,
  getUserId: () => null,
}
const musicUpstream = process.env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM
const handleChat = createChat(resolve(process.env.CHAT_DB_PATH || resolve(import.meta.dirname, '../data/chat.db')), {
  moderationKey: process.env.ai_key,
  owners: (process.env.CHAT_OWNERS ?? '').split(','),
  sdkDir: resolve(import.meta.dirname, '../sdk'),
  siteName: process.env.CHAT_SITE_NAME,
  publicUrl: process.env.CHAT_PUBLIC_URL,
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
  hcaptchaHostname: process.env.ai_hcaptcha_hostname,
})
ai.getUserId = (request) => handleChat.getUserId(request)
const handleOps = (request: IncomingMessage, response: ServerResponse) =>
  handleOperations(request, response, {
    cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
    spaceshipApiKey: process.env.SPACESHIP_API_KEY,
    spaceshipApiSecret: process.env.SPACESHIP_API_SECRET,
    isOwner: (incoming) => handleChat.isOwner(incoming),
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
  })
const handleAdminAi = (request: IncomingMessage, response: ServerResponse) =>
  handleAiAdmin(request, response, {
    ai,
    isOwner: (incoming) => handleChat.isOwner(incoming),
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
    userName: (id) => handleChat.nameOf(id),
  })
const handleAdminUpdates = (request: IncomingMessage, response: ServerResponse) =>
  handleUpdatesAdmin(request, response, { isAdmin: (incoming) => handleChat.isAdmin(incoming) })
const root = resolve(import.meta.dirname, '../dist')
const assets = resolve(root, 'assets')
const indexHtml = resolve(root, 'index.html')
const port = Number(process.env.PORT) || 8080

// The Refract play folder (blox/) is served byte-for-byte at /blox/.
const handleBlox = createBloxHandler(resolve(import.meta.dirname, '../blox'))

// The Refract mint endpoint signs a one-time launch token with the partner key
// (server-only) for the exact origin that asked. Only configured when the key is
// present; a malformed key throws here, failing fast at boot.
const refractOrigins = (process.env.REFRACT_ORIGINS || 'https://abstracteducation.loan')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
let handleMint: ((request: IncomingMessage, response: ServerResponse) => Promise<void>) | null = null
if (process.env.REFRACT_PARTNER_KEY) {
  handleMint = toNodeListener(createMintHandler({ key: process.env.REFRACT_PARTNER_KEY, origins: refractOrigins }))
}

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

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.wasm'])
const BROTLI_OPTIONS = { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }

function preferredEncoding(request: IncomingMessage): 'br' | 'gzip' | null {
  const header = request.headers['accept-encoding']
  if (!header) return null
  const raw = Array.isArray(header) ? header.join(',') : header
  let acceptsBr = false
  let acceptsGzip = false
  for (const part of raw.toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(';')
    if (!name) continue
    const qParam = params.find((param) => param.trim().startsWith('q='))
    if (qParam && Number(qParam.trim().slice(2)) === 0) continue
    if (name === 'br') acceptsBr = true
    else if (name === 'gzip') acceptsGzip = true
  }
  if (acceptsBr) return 'br'
  if (acceptsGzip) return 'gzip'
  return null
}

function hostOf(request: IncomingMessage) {
  const raw = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '')
  return raw.split(',')[0].split(':')[0].trim().toLowerCase().replace(/^www\./, '')
}

function publisherOf(host: string) {
  if (!host || host.startsWith('staging.')) return null
  if (ACTIVE_REV_PUBLISHERS.has(host)) return host
  for (const domain of ACTIVE_REV_PUBLISHERS) {
    if (host.endsWith(`.${domain}`)) return domain
  }
  return null
}

function revTag(request: IncomingMessage) {
  const pub = publisherOf(hostOf(request))
  return pub ? `<script src="//js.rev.iq/${pub}" defer></script>` : ''
}

function injectRevTag(html: string, request: IncomingMessage) {
  const tag = revTag(request)
  if (!tag) return html.replace('<!--reviq-->', '')
  if (html.includes('<!--reviq-->')) return html.replace('<!--reviq-->', tag)
  if (html.includes('js.rev.iq/')) return html
  if (html.includes('</head>')) return html.replace('</head>', `${tag}</head>`)
  if (html.includes('<body')) return html.replace('<body', `${tag}<body`)
  return html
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
  const reqOrigin = String(request.headers.origin ?? '')
  const allowCrossOrigin =
    /^https:\/\/[a-z0-9-]+\.z\d+\.web\.core\.windows\.net$/i.test(reqOrigin) ||
    /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(reqOrigin)
  if (allowCrossOrigin) {
    response.setHeader('Access-Control-Allow-Origin', reqOrigin)
    response.setHeader('Access-Control-Allow-Credentials', 'true')
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AI-Proof, X-HCaptcha-Token, X-Device-Id, Range')
    response.setHeader('Vary', 'Origin')
    if (request.method === 'OPTIONS') {
      response.statusCode = 204
      return void response.end()
    }
  }
  if (pathname === '/api/ping') {
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    return void response.end('{"ok":true}')
  }
  if (pathname === '/api/admin/shield' || pathname.startsWith('/api/admin/shield/')) {
    return void handleFilterShieldAdmin(request, response, { isAdmin: (incoming) => handleChat.isAdmin(incoming) })
  }
  if (checkFilterShield(request, response, hostOf(request), pathname)) return
  if (pathname === '/api/updates') return void handleUpdates(request, response)
  if (pathname === '/api/admin/updates') return void handleAdminUpdates(request, response)
  if (pathname === '/api/ai/chat') return void handleAiChat(request, response, ai)
  if (pathname === '/api/ai/models') return void handleAiModels(request, response, ai)
  if (pathname.startsWith('/api/admin/ops/terminal')) {
    return void handleTerminal(request, response, {
      isOwner: (incoming) => handleChat.isOwner(incoming),
      userId: (incoming) => handleChat.getUserId(incoming),
    })
  }
  if (pathname === '/api/admin/ops' || pathname.startsWith('/api/admin/ops/')) return void handleOps(request, response)
  if (pathname === '/api/admin/ai' || pathname.startsWith('/api/admin/ai/')) return void handleAdminAi(request, response)
  if (pathname.startsWith('/api/chat/')) return void handleChat(request, response)
  if (pathname.startsWith('/api/music/')) return proxyMusic(musicUpstream, request, response, () => handleChat.isAdmin(request))
  if (pathname === '/api/mullvad/locations') return void handleMullvadLocations(request, response)
  if (pathname.startsWith('/api/gm/')) return void handleGameProxy(request, response)
  if (pathname === '/api/luna' || pathname.startsWith('/api/luna/')) return void handleLunaApi(request, response)
  if (pathname === '/api/refract-mint') {
    if (!handleMint) {
      response.statusCode = 503
      return void response.end('mint not configured')
    }
    return void handleMint(request, response)
  }
  if (pathname === '/blox') return void response.writeHead(308, { location: '/blox/' }).end()
  if (pathname.startsWith(BLOX_PREFIX)) return void handleBlox(request, response, pathname)
  const file = findFile(pathname) ?? indexHtml
  const ext = extname(file)
  const compressible = COMPRESSIBLE.has(ext)
  const encoding = compressible ? preferredEncoding(request) : null
  response.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream')
  response.setHeader('Access-Control-Allow-Origin', '*')
  if (compressible) response.setHeader('Vary', 'Accept-Encoding')
  if (encoding) response.setHeader('Content-Encoding', encoding)

  if (ext === '.html') {
    response.setHeader('Cache-Control', 'no-cache')
    if (request.method === 'HEAD') return void response.end()
    try {
      const rawHtml = readFileSync(file, 'utf8')
      const html = file === indexHtml ? injectRevTag(rawHtml, request) : rawHtml
      const raw = Buffer.from(html)
      const body =
        encoding === 'br'
          ? brotliCompressSync(raw, BROTLI_OPTIONS)
          : encoding === 'gzip'
            ? gzipSync(raw)
            : raw
      response.setHeader('Content-Length', body.byteLength)
      response.end(body)
    } catch {
      response.destroy()
    }
    return
  }

  if (file.startsWith(assets + sep)) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  } else if (basename(file) === 'sw.js') {
    response.setHeader('Cache-Control', 'no-cache')
  } else {
    response.setHeader('Cache-Control', 'public, max-age=3600')
  }

  if (request.method === 'HEAD') return void response.end()

  const source = createReadStream(file)
  if (!encoding) {
    pipeline(source, response, (error) => {
      if (error && !response.destroyed) response.destroy()
    })
    return
  }
  const compressor = encoding === 'br' ? createBrotliCompress(BROTLI_OPTIONS) : createGzip()
  pipeline(source, compressor, response, (error) => {
    if (error && !response.destroyed) response.destroy()
  })
})
  .on('upgrade', (request, socket, head) => {
    if (handleMullvadUpgrade(request, socket, head)) return
    if (!handleWispUpgrade(request, socket, head)) socket.end()
  })
  .listen(port, () => console.log(`abstract is running on http://localhost:${port}`))
