import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { recordAdminEvent } from './admin-log.ts'

type Role = 'host' | 'viewer'

interface SignalEvent {
  type: 'offer' | 'answer' | 'ice' | 'viewer-joined' | 'peer-left'
  payload?: unknown
}

interface DeskSession {
  code: string
  hostName: string
  deviceKey: string
  hostToken: string
  viewerToken: string | null
  createdAt: number
  lastActivity: number
  hostRes: ServerResponse | null
  viewerRes: ServerResponse | null
  hostQueue: SignalEvent[]
  viewerQueue: SignalEvent[]
}

const sessions = new Map<string, DeskSession>()
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_SESSIONS = 128
const MAX_SESSIONS_PER_DEVICE = 3
const SESSION_TTL_MS = 20 * 60_000
const TURN_TTL_SEC = 600 // 10-minute short-lived TURN credentials
const HMAC_SECRET = process.env.DESK_HMAC_SECRET || randomBytes(32).toString('hex')
const DEVICE_COOKIE = '__abs_dev'

// Per-hardware-device sliding-window rate limiters & lockouts (NO IP limits!)
const rateWindows = new Map<string, { count: number; resetAt: number }>()
const joinLockouts = new Map<string, number>()
const turnCache = new Map<string, { at: number; payload: unknown }>()

function checkRate(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  if (rateWindows.size > 10_000) rateWindows.clear()
  const entry = rateWindows.get(key)
  if (!entry || now > entry.resetAt) {
    rateWindows.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  entry.count += 1
  return entry.count <= limit
}

function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }
}

export function signDeviceId(deviceId: string): string {
  const sig = createHmac('sha256', HMAC_SECRET).update(deviceId).digest('hex').slice(0, 24)
  return `${deviceId}.${sig}`
}

export function verifySignedDeviceCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null
  const match = cookieHeader.match(/(?:^|;\s*)__abs_dev=([a-f0-9]{16,64})\.([a-f0-9]{24})(?:;|$)/i)
  if (!match) return null
  const [, id, sig] = match
  const expected = createHmac('sha256', HMAC_SECRET).update(id).digest('hex').slice(0, 24)
  return safeEqual(sig, expected) ? id : null
}

/**
 * Derives an unspoofable hardware device key:
 * 1. Prefers the server-signed HttpOnly cookie (`__abs_dev`) so clearing localStorage or
 *    spoofing random headers cannot bypass limits.
 * 2. Binds the client hardware fingerprint (`X-Abstract-Device`) with browser UA/CH entropy.
 */
export function resolveDeviceKey(req: IncomingMessage): { deviceKey: string; setCookie?: string } {
  const fromCookie = verifySignedDeviceCookie(req.headers.cookie)
  if (fromCookie) return { deviceKey: fromCookie }

  const rawHw = String(req.headers['x-abstract-device'] || '').trim().toLowerCase()
  const hw = /^[a-f0-9]{16,64}$/.test(rawHw) ? rawHw : ''
  const ua = String(req.headers['user-agent'] || '')
  const ch = `${req.headers['sec-ch-ua'] || ''}|${req.headers['sec-ch-ua-platform'] || ''}`
  const derived = createHash('sha256')
    .update(`abs-dev-v1|${hw || 'no-hw'}|${ua}|${ch}`)
    .digest('hex')
    .slice(0, 32)

  const signed = signDeviceId(derived)
  return {
    deviceKey: derived,
    setCookie: `${DEVICE_COOKIE}=${signed}; Path=/api/desk; HttpOnly; SameSite=Strict; Max-Age=2592000`,
  }
}

export function isSameSiteRequest(req: IncomingMessage): boolean {
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  if (sfs && sfs !== 'same-origin' && sfs !== 'same-site' && sfs !== 'none') return false
  const origin = String(req.headers.origin || '')
  const host = String(req.headers.host || '')
  if (origin && host) {
    try {
      const u = new URL(origin)
      if (u.host.toLowerCase() !== host.toLowerCase()) return false
    } catch {
      return false
    }
  }
  return true
}

function generateCode(): string {
  const bytes = randomBytes(6)
  let out = ''
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  }
  return out
}

function generateToken(): string {
  return randomBytes(24).toString('hex')
}

function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

function pruneExpired() {
  const now = Date.now()
  for (const [code, s] of sessions) {
    if (now - s.lastActivity > SESSION_TTL_MS) {
      s.hostRes?.end()
      s.viewerRes?.end()
      sessions.delete(code)
    }
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown, setCookie?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  if (setCookie) headers['set-cookie'] = setCookie
  res.writeHead(status, headers)
  res.end(JSON.stringify(data))
}

function pushEvent(session: DeskSession, target: Role, event: SignalEvent) {
  session.lastActivity = Date.now()
  const res = target === 'host' ? session.hostRes : session.viewerRes
  const queue = target === 'host' ? session.hostQueue : session.viewerQueue
  if (res && !res.writableEnded) {
    res.write(`data: ${JSON.stringify(event)}\n\n`)
  } else if (queue.length < 64) {
    queue.push(event)
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 32 * 1024) throw new Error('Payload too large')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
}

export function createDeskSession(
  hostName = 'My Computer',
  deviceKey = 'local-device',
): { code: string; formattedCode: string; token: string } {
  pruneExpired()
  let devCount = 0
  for (const s of sessions.values()) {
    if (s.deviceKey === deviceKey) devCount += 1
  }
  if (devCount >= MAX_SESSIONS_PER_DEVICE) {
    throw new Error('Too many active desk sessions on this device')
  }
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest) sessions.delete(oldest)
  }
  let code = generateCode()
  while (sessions.has(code)) code = generateCode()
  const token = generateToken()
  const now = Date.now()
  sessions.set(code, {
    code,
    hostName: hostName.slice(0, 40) || 'My Computer',
    deviceKey,
    hostToken: token,
    viewerToken: null,
    createdAt: now,
    lastActivity: now,
    hostRes: null,
    viewerRes: null,
    hostQueue: [],
    viewerQueue: [],
  })
  return { code, formattedCode: `${code.slice(0, 3)}-${code.slice(3)}`, token }
}

export function getDeskSession(rawCode: string): DeskSession | undefined {
  pruneExpired()
  return sessions.get(normalizeCode(rawCode))
}

export function deskStats() {
  pruneExpired()
  const now = Date.now()
  let lockedDevices = 0
  for (const until of joinLockouts.values()) {
    if (until > now) lockedDevices += 1
  }
  return {
    activeSessions: sessions.size,
    lockedDevices,
  }
}

export async function handleDesk(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isSameSiteRequest(req)) {
    recordAdminEvent('security', 'Desk cross-origin blocked', `Origin=${req.headers.origin || 'none'}`, 'scraper')
    return sendJson(res, 403, { error: 'Cross-origin desk access denied' })
  }

  const { deviceKey, setCookie } = resolveDeviceKey(req)
  const devShort = `dev:${deviceKey.slice(0, 8)}`
  const url = new URL(req.url ?? '/api/desk', 'http://localhost')
  const pathname = url.pathname

  if (pathname === '/api/desk/ice' && req.method === 'GET') {
    const cached = turnCache.get(deviceKey)
    if (cached && Date.now() - cached.at < 30_000) {
      return sendJson(res, 200, cached.payload, setCookie)
    }
    if (!checkRate(`ice:${deviceKey}`, 5, 10 * 60_000)) {
      recordAdminEvent('security', 'TURN rate limit hit', 'Exceeded 5 TURN mints / 10m', devShort)
      return sendJson(res, 429, { error: 'Too many relay requests from this device.' }, setCookie)
    }

    const keyId = process.env.CF_TURN_KEY_ID?.trim()
    const apiToken = process.env.CF_TURN_API_TOKEN?.trim()
    const fallbackPayload = {
      provider: 'cloudflare',
      relayMode: 'stun',
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    }
    if (keyId && apiToken) {
      try {
        const cfRes = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${apiToken}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ ttl: TURN_TTL_SEC }),
            signal: AbortSignal.timeout(4000),
          },
        )
        if (cfRes.ok) {
          const data = (await cfRes.json()) as { iceServers?: unknown }
          if (data?.iceServers) {
            const payload = {
              provider: 'cloudflare',
              relayMode: 'turn+stun',
              iceServers: Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers],
            }
            if (turnCache.size > 2000) turnCache.clear()
            turnCache.set(deviceKey, { at: Date.now(), payload })
            return sendJson(res, 200, payload, setCookie)
          }
        }
      } catch {
        // Fall through to Cloudflare STUN
      }
    }
    return sendJson(res, 200, fallbackPayload, setCookie)
  }

  if (pathname === '/api/desk/session' && req.method === 'POST') {
    if (!checkRate(`create:${deviceKey}`, 10, 10 * 60_000)) {
      return sendJson(res, 429, { error: 'Too many sessions created on this device.' }, setCookie)
    }
    try {
      const body = await readJsonBody(req)
      const hostName = typeof body.hostName === 'string' ? body.hostName : 'My Computer'
      const created = createDeskSession(hostName, deviceKey)
      recordAdminEvent('desk', 'Desk session hosted', `Code ${created.formattedCode} · ${hostName}`, devShort)
      return sendJson(res, 200, { ok: true, ...created }, setCookie)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Invalid session request'
      return sendJson(res, msg.includes('Too many') ? 429 : 400, { error: msg }, setCookie)
    }
  }

  if (pathname === '/api/desk/join' && req.method === 'POST') {
    const lockedUntil = joinLockouts.get(deviceKey) ?? 0
    if (Date.now() < lockedUntil) {
      return sendJson(res, 429, { error: 'Too many invalid pairing attempts on this device.' }, setCookie)
    }
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const session = getDeskSession(rawCode)
      if (!session) {
        if (!checkRate(`join-fail:${deviceKey}`, 5, 10 * 60_000)) {
          joinLockouts.set(deviceKey, Date.now() + 15 * 60_000)
          recordAdminEvent('security', 'Desk brute-force lockout', '5 invalid pairing codes (15m lock)', devShort)
        }
        return sendJson(res, 404, { error: 'Pairing code not found or expired' }, setCookie)
      }
      if (session.viewerToken && session.viewerRes && !session.viewerRes.writableEnded) {
        return sendJson(res, 409, { error: 'Session already has an active viewer' }, setCookie)
      }
      const viewerToken = generateToken()
      session.viewerToken = viewerToken
      pushEvent(session, 'host', { type: 'viewer-joined' })
      recordAdminEvent('desk', 'Desk viewer joined', `Code ${session.code} · ${session.hostName}`, devShort)
      return sendJson(res, 200, {
        ok: true,
        code: session.code,
        hostName: session.hostName,
        token: viewerToken,
      }, setCookie)
    } catch {
      return sendJson(res, 400, { error: 'Invalid join request' }, setCookie)
    }
  }

  if (pathname === '/api/desk/signal' && req.method === 'POST') {
    if (!checkRate(`sig:${deviceKey}`, 120, 60_000)) {
      return sendJson(res, 429, { error: 'Signal rate limit exceeded on this device' }, setCookie)
    }
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const from = body.from === 'host' || body.from === 'viewer' ? body.from : null
      const token = typeof body.token === 'string' ? body.token : ''
      const type = body.type
      if (!from || (type !== 'offer' && type !== 'answer' && type !== 'ice')) {
        return sendJson(res, 400, { error: 'Invalid signal payload' }, setCookie)
      }
      const session = getDeskSession(rawCode)
      if (!session) return sendJson(res, 404, { error: 'Session not found' }, setCookie)
      const expected = from === 'host' ? session.hostToken : session.viewerToken
      if (!safeEqual(token, expected)) {
        return sendJson(res, 403, { error: 'Invalid session token' }, setCookie)
      }
      const target: Role = from === 'host' ? 'viewer' : 'host'
      pushEvent(session, target, { type, payload: body.payload })
      return sendJson(res, 204, null, setCookie)
    } catch {
      return sendJson(res, 400, { error: 'Invalid signal request' }, setCookie)
    }
  }

  if (pathname === '/api/desk/events' && req.method === 'GET') {
    const rawCode = url.searchParams.get('code') ?? ''
    const role = url.searchParams.get('role')
    const token = url.searchParams.get('token') ?? ''
    if (role !== 'host' && role !== 'viewer') {
      return sendJson(res, 400, { error: 'Invalid role' }, setCookie)
    }
    const session = getDeskSession(rawCode)
    if (!session) return sendJson(res, 404, { error: 'Session not found' }, setCookie)
    const expected = role === 'host' ? session.hostToken : session.viewerToken
    if (!safeEqual(token, expected)) {
      return sendJson(res, 403, { error: 'Invalid session token' }, setCookie)
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    })
    res.write(': connected\n\n')

    if (role === 'host') {
      session.hostRes?.end()
      session.hostRes = res
      while (session.hostQueue.length) {
        const ev = session.hostQueue.shift()!
        res.write(`data: ${JSON.stringify(ev)}\n\n`)
      }
    } else {
      session.viewerRes?.end()
      session.viewerRes = res
      while (session.viewerQueue.length) {
        const ev = session.viewerQueue.shift()!
        res.write(`data: ${JSON.stringify(ev)}\n\n`)
      }
    }

    const keepalive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n')
    }, 20_000)

    req.on('close', () => {
      clearInterval(keepalive)
      if (role === 'host' && session.hostRes === res) {
        session.hostRes = null
        pushEvent(session, 'viewer', { type: 'peer-left' })
      } else if (role === 'viewer' && session.viewerRes === res) {
        session.viewerRes = null
        pushEvent(session, 'host', { type: 'peer-left' })
      }
    })
    return
  }

  sendJson(res, 404, { error: 'Unknown desk endpoint' }, setCookie)
}
