import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

type Role = 'host' | 'viewer'

interface SignalEvent {
  type: 'offer' | 'answer' | 'ice' | 'viewer-joined' | 'peer-left'
  payload?: unknown
}

interface DeskSession {
  code: string
  hostName: string
  createdAt: number
  lastActivity: number
  hostRes: ServerResponse | null
  viewerRes: ServerResponse | null
  hostQueue: SignalEvent[]
  viewerQueue: SignalEvent[]
}

const sessions = new Map<string, DeskSession>()
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_SESSIONS = 256
const SESSION_TTL_MS = 30 * 60_000

function generateCode(): string {
  const bytes = randomBytes(6)
  let out = ''
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  }
  return out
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
    if (size > 64 * 1024) throw new Error('Payload too large')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
}

export function createDeskSession(hostName = 'My Computer'): { code: string; formattedCode: string } {
  pruneExpired()
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest) sessions.delete(oldest)
  }
  let code = generateCode()
  while (sessions.has(code)) code = generateCode()
  const now = Date.now()
  sessions.set(code, {
    code,
    hostName: hostName.slice(0, 40) || 'My Computer',
    createdAt: now,
    lastActivity: now,
    hostRes: null,
    viewerRes: null,
    hostQueue: [],
    viewerQueue: [],
  })
  return { code, formattedCode: `${code.slice(0, 3)}-${code.slice(3)}` }
}

export function getDeskSession(rawCode: string): DeskSession | undefined {
  pruneExpired()
  return sessions.get(normalizeCode(rawCode))
}

export async function handleDesk(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/api/desk', 'http://localhost')
  const pathname = url.pathname

  if (pathname === '/api/desk/ice' && req.method === 'GET') {
    const keyId = process.env.CF_TURN_KEY_ID?.trim()
    const apiToken = process.env.CF_TURN_API_TOKEN?.trim()
    const fallbackIce = [{ urls: 'stun:stun.cloudflare.com:3478' }]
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
            body: JSON.stringify({ ttl: 3600 }),
            signal: AbortSignal.timeout(4000),
          },
        )
        if (cfRes.ok) {
          const data = (await cfRes.json()) as { iceServers?: unknown }
          if (data?.iceServers) {
            return sendJson(res, 200, {
              provider: 'cloudflare',
              relayMode: 'turn+stun',
              iceServers: Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers],
            })
          }
        }
      } catch {
        // Fall through to Cloudflare STUN
      }
    }
    return sendJson(res, 200, {
      provider: 'cloudflare',
      relayMode: 'stun',
      iceServers: fallbackIce,
    })
  }

  if (pathname === '/api/desk/session' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const hostName = typeof body.hostName === 'string' ? body.hostName : 'My Computer'
      const created = createDeskSession(hostName)
      return sendJson(res, 200, { ok: true, ...created })
    } catch {
      return sendJson(res, 400, { error: 'Invalid session request' })
    }
  }

  if (pathname === '/api/desk/join' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const session = getDeskSession(rawCode)
      if (!session) return sendJson(res, 404, { error: 'Pairing code not found or expired' })
      pushEvent(session, 'host', { type: 'viewer-joined' })
      return sendJson(res, 200, { ok: true, code: session.code, hostName: session.hostName })
    } catch {
      return sendJson(res, 400, { error: 'Invalid join request' })
    }
  }

  if (pathname === '/api/desk/signal' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const rawCode = typeof body.code === 'string' ? body.code : ''
      const from = body.from === 'host' || body.from === 'viewer' ? body.from : null
      const type = body.type
      if (!from || (type !== 'offer' && type !== 'answer' && type !== 'ice')) {
        return sendJson(res, 400, { error: 'Invalid signal payload' })
      }
      const session = getDeskSession(rawCode)
      if (!session) return sendJson(res, 404, { error: 'Session not found' })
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
    if (role !== 'host' && role !== 'viewer') {
      return sendJson(res, 400, { error: 'Invalid role' })
    }
    const session = getDeskSession(rawCode)
    if (!session) return sendJson(res, 404, { error: 'Session not found' })

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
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
