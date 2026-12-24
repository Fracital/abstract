import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { clientIp } from './waf-client.ts'

type Role = 'host' | 'viewer'

interface SignalEvent {
  type: 'offer' | 'answer' | 'ice' | 'viewer-joined' | 'peer-left'
  payload?: unknown
}

interface DeskSession {
  code: string
  hostName: string
  hostIp: string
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
const MAX_SESSIONS_PER_IP = 3
const SESSION_TTL_MS = 20 * 60_000
const TURN_TTL_SEC = 600 // 10-minute short-lived TURN credentials

// Sliding-window rate limiters & brute-force lockouts
const rateWindows = new Map<string, { count: number; resetAt: number }>()
const joinLockouts = new Map<string, number>()

// Short-lived in-memory cache per IP for TURN credentials (prevents quota scraping)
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

function safeTokenEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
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

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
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
  hostIp = '127.0.0.1',
): { code: string; formattedCode: string; token: string } {
  pruneExpired()
  let ipCount = 0
  for (const s of sessions.values()) {
    if (s.hostIp === hostIp) ipCount += 1
  }
  if (ipCount >= MAX_SESSIONS_PER_IP) {
    throw new Error('Too many active desk sessions from this IP')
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
    hostIp,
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

export async function handleDesk(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isSameSiteRequest(req)) {
    return sendJson(res, 403, { error: 'Cross-origin desk access denied' })
  }

  const ip = clientIp(req)
  const url = new URL(req.url ?? '/api/desk', 'http://localhost')
  const pathname = url.pathname

  if (pathname === '/api/desk/ice' && req.method === 'GET') {
    const cached = turnCache.get(ip)
    if (cached && Date.now() - cached.at < 30_000) {
      return sendJson(res, 200, cached.payload)
    }
    if (!checkRate(`ice:${ip}`, 5, 10 * 60_000)) {
      return sendJson(res, 429, { error: 'Too many relay requests. Try again later.' })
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
            turnCache.set(ip, { at: Date.now(), payload })
            return sendJson(res, 200, payload)
          }
        }
      } catch {
        // Fall through to Cloudflare STUN
      }
    }
    return sendJson(res, 200, fallbackPayload)
  }

  if (pathname === '/api/desk/session' && req.method === 'POST') {
    if (!checkRate(`create:${ip}`, 10, 10 * 60_000)) {
      return sendJson(res, 429, { error: 'Too many sessions created. Slow down.' })
    }
    try {
      const body = await readJsonBody(req)
      const hostName = typeof body.hostName === 'string' ? body.hostName : 'My Computer'
      const created = createDeskSession(hostName, ip)
      return sendJson(res, 200, { ok: true, ...created })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Invalid session request'
      return sendJson(res, msg.includes('Too many') ? 429 : 400, { error: msg })
    }
  }

  if (pathname === '/api/desk/join' && req.method === 'POST') {
    const lockedUntil = joinLockouts.get(ip) ?? 0
    if (Date.now() < lockedUntil) {
      return sendJson(res, 429, { error: 'Too many invalid pairing attempts. Temporarily locked.' })
    }
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const session = getDeskSession(rawCode)
      if (!session) {
        if (!checkRate(`join-fail:${ip}`, 5, 10 * 60_000)) {
          joinLockouts.set(ip, Date.now() + 15 * 60_000)
        }
        return sendJson(res, 404, { error: 'Pairing code not found or expired' })
      }
      if (session.viewerToken && session.viewerRes && !session.viewerRes.writableEnded) {
        return sendJson(res, 409, { error: 'Session already has an active viewer' })
      }
      const viewerToken = generateToken()
      session.viewerToken = viewerToken
      pushEvent(session, 'host', { type: 'viewer-joined' })
      return sendJson(res, 200, {
        ok: true,
        code: session.code,
        hostName: session.hostName,
        token: viewerToken,
      })
    } catch {
      return sendJson(res, 400, { error: 'Invalid join request' })
    }
  }

  if (pathname === '/api/desk/signal' && req.method === 'POST') {
    if (!checkRate(`sig:${ip}`, 120, 60_000)) {
      return sendJson(res, 429, { error: 'Signal rate limit exceeded' })
    }
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const from = body.from === 'host' || body.from === 'viewer' ? body.from : null
      const token = typeof body.token === 'string' ? body.token : ''
      const type = body.type
      if (!from || (type !== 'offer' && type !== 'answer' && type !== 'ice')) {
        return sendJson(res, 400, { error: 'Invalid signal payload' })
      }
      const session = getDeskSession(rawCode)
      if (!session) return sendJson(res, 404, { error: 'Session not found' })
      const expected = from === 'host' ? session.hostToken : session.viewerToken
      if (!safeTokenEqual(token, expected)) {
        return sendJson(res, 403, { error: 'Invalid session token' })
      }
      const target: Role = from === 'host' ? 'viewer' : 'host'
      pushEvent(session, target, { type, payload: body.payload })
      return sendJson(res, 204, null)
    } catch {
      return sendJson(res, 400, { error: 'Invalid signal request' })
    }
  }

  if (pathname === '/api/desk/events' && req.method === 'GET') {
    const rawCode = url.searchParams.get('code') ?? ''
    const role = url.searchParams.get('role')
    const token = url.searchParams.get('token') ?? ''
    if (role !== 'host' && role !== 'viewer') {
      return sendJson(res, 400, { error: 'Invalid role' })
    }
    const session = getDeskSession(rawCode)
    if (!session) return sendJson(res, 404, { error: 'Session not found' })
    const expected = role === 'host' ? session.hostToken : session.viewerToken
    if (!safeTokenEqual(token, expected)) {
      return sendJson(res, 403, { error: 'Invalid session token' })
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

  sendJson(res, 404, { error: 'Unknown desk endpoint' })
}
