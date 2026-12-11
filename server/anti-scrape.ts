import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

const BOT_UA_RE =
  /curl|wget|python|httpx|aiohttp|requests|node-fetch|undici|axios|go-http-client|scrapy|playwright|puppeteer|headlesschrome|selenium|phantomjs|slimerjs|casperjs|postman|insomnia|httpie|libwww|java\/|okhttp|ruby|perl|php|bot\b|crawler|spider/i

function isPrivateOrLocalIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '')
  if (!clean || clean === 'unknown' || clean === '::1' || clean === '127.0.0.1') return true
  if (clean.startsWith('10.') || clean.startsWith('192.168.')) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) return true
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true
  return false
}

export function extractClientIp(request: IncomingMessage): string {
  const cfIp = request.headers['cf-connecting-ip']
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim()
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote).replace(/^::ffff:/, '') || 'unknown'
}

function checkBrowserHeaders(request: IncomingMessage, ip: string): string | null {
  if (isPrivateOrLocalIp(ip)) return null

  const ua = String(request.headers['user-agent'] ?? '').trim()
  if (!ua || ua.length < 20 || BOT_UA_RE.test(ua)) {
    return 'automated requests are not allowed'
  }

  const origin = String(request.headers.origin ?? '').trim()
  const isAllowedStaticOrigin =
    /^https:\/\/[a-z0-9-]+\.z\d+\.web\.core\.windows\.net$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(origin)

  const secFetchSite = String(request.headers['sec-fetch-site'] ?? '').toLowerCase()
  if (!isAllowedStaticOrigin && secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'same-site') {
    return 'cross-site requests are not allowed'
  }

  const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '')
    .split(',')[0]
    .split(':')[0]
    .trim()
    .toLowerCase()
  const referer = String(request.headers.referer ?? '').trim()
  if (host && !isAllowedStaticOrigin) {
    if (origin) {
      try {
        if (new URL(origin).hostname.toLowerCase() !== host) return 'invalid request origin'
      } catch {
        return 'invalid request origin'
      }
    } else if (referer) {
      try {
        if (new URL(referer).hostname.toLowerCase() !== host) return 'invalid request referer'
      } catch {
        return 'invalid request referer'
      }
    } else {
      return 'missing browser origin'
    }
  }

  const cfThreat = Number(request.headers['cf-threat-score'] ?? 0)
  if (Number.isFinite(cfThreat) && cfThreat >= 20) {
    return 'request blocked by network reputation'
  }

  return null
}

const POW_SECRET = randomBytes(32)
const POW_TTL_MS = 10 * 60 * 1000
const POW_DIFFICULTY = 14 // ~16k SHA-256 hashes (~10ms in browser WebCrypto)
const usedProofs = new Map<string, number>()

const sweepProofs = setInterval(() => {
  const now = Date.now()
  for (const [k, exp] of usedProofs) if (exp < now) usedProofs.delete(k)
}, 300_000)
sweepProofs.unref()

function hasLeadingZeroBits(buf: Buffer, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8)
  const remBits = bits % 8
  for (let i = 0; i < fullBytes; i++) if (buf[i] !== 0) return false
  if (remBits > 0 && (buf[fullBytes] >> (8 - remBits)) !== 0) return false
  return true
}

export function issueChallenge(ip: string): { token: string; difficulty: number } {
  const exp = Date.now() + POW_TTL_MS
  const nonce = randomBytes(12).toString('hex')
  const payload = `${exp}.${nonce}`
  const sig = createHmac('sha256', POW_SECRET).update(`${payload}.${ip}`).digest('hex').slice(0, 32)
  return { token: `${payload}.${sig}`, difficulty: POW_DIFFICULTY }
}

export function verifyChallenge(proofHeader: string | undefined, ip: string): boolean {
  if (isPrivateOrLocalIp(ip)) return true
  if (!proofHeader || typeof proofHeader !== 'string') return false
  const sep = proofHeader.lastIndexOf(':')
  if (sep <= 0) return false
  const token = proofHeader.slice(0, sep)
  const solution = proofHeader.slice(sep + 1)
  if (!solution || solution.length > 32) return false

  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [expStr, nonce, sig] = parts
  const exp = Number(expStr)
  if (!Number.isSafeInteger(exp) || exp < Date.now()) return false

  const expected = createHmac('sha256', POW_SECRET).update(`${expStr}.${nonce}.${ip}`).digest('hex').slice(0, 32)
  if (sig.length !== expected.length) return false
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false

  const replayKey = `${nonce}:${solution}`
  if (usedProofs.has(replayKey)) return false

  const digest = createHash('sha256').update(`${token}:${solution}`).digest()
  if (!hasLeadingZeroBits(digest, POW_DIFFICULTY)) return false

  usedProofs.set(replayKey, exp)
  return true
}

export async function checkAntiScrape(
  request: IncomingMessage,
  _options: { skipIpIntel?: boolean } = {},
): Promise<{ blocked: boolean; reason?: string; ip: string }> {
  const ip = extractClientIp(request)
  const headerError = checkBrowserHeaders(request, ip)
  if (headerError) return { blocked: true, reason: headerError, ip }
  return { blocked: false, ip }
}
