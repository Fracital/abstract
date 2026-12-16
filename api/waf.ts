import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { isBadIp, isPrivateIp, normalizeIp, startFeeds, feedStatus } from './waf-lists.ts'
import { blockedPage, challengePage } from './waf-pages.ts'

const COOKIE = 'abs_clr'
const COOKIE_DAYS = 30
const POW_DIFFICULTY = 4 // leading hex zeros (~65k hashes)
const SEED_TTL = 5 * 60 * 1000
const TRUST_PROXY = process.env.WAF_TRUST_PROXY === '1'
const WAF_ENABLED = process.env.WAF_DISABLE !== '1'

const BOT_UA =
  /(curl|wget|python|requests|httpclient|aiohttp|scrapy|go-http|java\/|okhttp|libwww|node-fetch|axios|undici|postman|insomnia|headless|phantom|selenium|puppeteer|playwright|crawler|spider|bot\b|scan|nikto|sqlmap|masscan|nmap|zgrab)/i

function loadSecret(): Buffer {
  if (process.env.WAF_SECRET) return Buffer.from(process.env.WAF_SECRET)
  const dir = path.join(process.cwd(), '.waf')
  const file = path.join(dir, 'secret')
  try {
    if (existsSync(file)) return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex')
    mkdirSync(dir, { recursive: true })
    const s = randomBytes(32)
    writeFileSync(file, s.toString('hex'), { mode: 0o600 })
    return s
  } catch {
    return randomBytes(32)
  }
}

const SECRET = loadSecret()
const mac = (data: string) => createHmac('sha256', SECRET).update(data).digest('hex')
const uaHash = (req: IncomingMessage) => createHash('sha256').update(String(req.headers['user-agent'] ?? '')).digest('hex').slice(0, 16)

function safeEq(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function clientIp(req: IncomingMessage): string {
  if (TRUST_PROXY) {
    const cf = req.headers['cf-connecting-ip']
    if (typeof cf === 'string') return normalizeIp(cf)
    const xff = req.headers['x-forwarded-for']
    if (typeof xff === 'string') return normalizeIp(xff.split(',')[0])
  }
  return normalizeIp(req.socket.remoteAddress)
}

function cookieOf(req: IncomingMessage, name: string): string {
  const raw = req.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return ''
}

function hasPass(req: IncomingMessage): boolean {
  const [exp, sig] = cookieOf(req, COOKIE).split('.')
  if (!exp || !sig || Number(exp) < Date.now()) return false
  return safeEq(sig, mac(`pass:${exp}:${uaHash(req)}`))
}

function makeSeed(): string {
  const ts = Date.now()
  const rand = randomBytes(8).toString('hex')
  return `${ts}.${rand}.${mac(`seed:${ts}:${rand}`)}`
}

function seedValid(seed: string): boolean {
  const [ts, rand, sig] = seed.split('.')
  if (!ts || !rand || !sig) return false
  if (Date.now() - Number(ts) > SEED_TTL) return false
  return safeEq(sig, mac(`seed:${ts}:${rand}`))
}

// ---- Rate limiting + strikes -------------------------------------------------
const hits = new Map<string, { n: number; reset: number }>()
const strikes = new Map<string, { n: number; bannedUntil: number }>()

function rateLimited(ip: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const key = `${ip}`
  const h = hits.get(key)
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs })
    return false
  }
  h.n += 1
  return h.n > limit
}

function strike(ip: string) {
  const s = strikes.get(ip) ?? { n: 0, bannedUntil: 0 }
  s.n += 1
  if (s.n >= 6) {
    s.bannedUntil = Date.now() + 60 * 60 * 1000
    s.n = 0
  }
  strikes.set(ip, s)
}

const isBanned = (ip: string) => (strikes.get(ip)?.bannedUntil ?? 0) > Date.now()

setInterval(() => {
  const now = Date.now()
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k)
  for (const [k, v] of strikes) if (v.bannedUntil < now && v.n === 0) strikes.delete(k)
}, 60_000).unref()

// ---- Request classification --------------------------------------------------
function isDocument(req: IncomingMessage, pathname: string): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const dest = req.headers['sec-fetch-dest']
  if (dest === 'document' || dest === 'iframe') return true
  if (dest) return false
  if (pathname.startsWith('/@') || pathname.startsWith('/__') || pathname.startsWith('/node_modules/')) return false
  return !/\.[a-z0-9]{1,6}$/i.test(pathname)
}

function looksLikeBrowser(req: IncomingMessage, doc: boolean): string | null {
  const ua = String(req.headers['user-agent'] ?? '')
  if (!ua || ua.length < 20 || !ua.startsWith('Mozilla/5.0')) return 'Unrecognized client.'
  if (BOT_UA.test(ua)) return 'Automated clients are not allowed.'
  if (!req.headers['accept-language']) return 'Unrecognized client.'
  const mode = req.headers['sec-fetch-mode']
  if (mode && doc && mode !== 'navigate') return 'Unrecognized client.'
  if (/Chrome\/\d+/.test(ua) && !req.headers['sec-ch-ua'] && !req.headers['sec-fetch-site']) return 'Unrecognized client.'
  return null
}

function deny(res: ServerResponse, status: number, html: string, asJson = false) {
  res.writeHead(status, {
    'content-type': asJson ? 'application/json' : 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(asJson ? JSON.stringify({ error: 'forbidden' }) : html)
}

async function readBody(req: IncomingMessage, max = 4096): Promise<string> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > max) break
  }
  return body
}

async function handleVerify(req: IncomingMessage, res: ServerResponse, ip: string) {
  try {
    const { seed, nonce, sig } = JSON.parse(await readBody(req)) as {
      seed: string
      nonce: number
      sig: { wd: boolean; lang: number; ua: boolean; gl: boolean }
    }
    const digest = createHash('sha256').update(`${seed}:${nonce}`).digest('hex')
    const ok =
      typeof seed === 'string' &&
      seedValid(seed) &&
      Number.isInteger(nonce) &&
      digest.startsWith('0'.repeat(POW_DIFFICULTY)) &&
      sig && !sig.wd && !sig.ua && sig.lang > 0 && sig.gl
    if (!ok) {
      strike(ip)
      return deny(res, 403, '', true)
    }
    const exp = Date.now() + COOKIE_DAYS * 86_400_000
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    res.writeHead(204, {
      'set-cookie': `${COOKIE}=${exp}.${mac(`pass:${exp}:${uaHash(req)}`)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; SameSite=Lax${secure}`,
      'cache-control': 'no-store',
    })
    res.end()
  } catch {
    strike(ip)
    deny(res, 400, '', true)
  }
}

/** Returns true when the request was answered by the WAF (blocked or challenged). */
export async function wafGate(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (!WAF_ENABLED) return false
  startFeeds()
  const pathname = (req.url ?? '/').split('?')[0]
  const ip = clientIp(req)
  const priv = isPrivateIp(ip)

  if (pathname === '/__waf/status' && priv) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ enabled: true, ...feedStatus() }))
    return true
  }

  // 1. IP reputation (skipped for private/loopback addresses in local dev)
  if (!priv && (isBadIp(ip) || isBanned(ip))) {
    deny(res, 403, blockedPage('Your network has a poor reputation.'), pathname.startsWith('/api/'))
    return true
  }

  if (pathname === '/__waf/verify' && req.method === 'POST') {
    if (rateLimited(`v:${ip}`, 20, 60_000)) return deny(res, 429, '', true), true
    await handleVerify(req, res, ip)
    return true
  }

  const doc = isDocument(req, pathname)
  const api = pathname.startsWith('/api/')
  if (!doc && !api) return false

  if (rateLimited(`r:${ip}`, api ? 240 : 400, 60_000)) {
    res.writeHead(429, { 'retry-after': '30', 'content-type': 'text/plain' })
    res.end('Too many requests')
    return true
  }

  // 2. Real-browser heuristics
  const why = looksLikeBrowser(req, doc)
  if (why) {
    strike(ip)
    deny(res, 403, blockedPage(why), api)
    return true
  }

  // 3. One-time challenge (cookie lasts 30 days)
  if (!hasPass(req)) {
    if (api) return deny(res, 403, '', true), true
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : challengePage(makeSeed(), POW_DIFFICULTY))
    return true
  }
  return false
}
