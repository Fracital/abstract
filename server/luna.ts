import type { IncomingMessage, ServerResponse } from 'node:http'

const DEFAULT_LUNA_BASE = 'https://luna.loan'
const MAX_BODY_BYTES = 64_000
const UPSTREAM_TIMEOUT_MS = 15_000

function lunaBase() {
  return (process.env.LUNA_BASE_URL || process.env.luna_base || DEFAULT_LUNA_BASE).trim().replace(/\/+$/, '')
}

function lunaKey() {
  return (process.env.LUNA_API_KEY || process.env.luna_key || process.env.LUNA_KEY || '').trim()
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(body))
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let data = ''
    request.on('data', (chunk) => {
      data += chunk
      if (data.length > MAX_BODY_BYTES) reject(new Error('request too large'))
    })
    request.on('end', () => resolveBody(data))
    request.on('error', reject)
  })
}

export async function handleLunaApi(request: IncomingMessage, response: ServerResponse) {
  const key = lunaKey()
  if (!key) {
    return sendJson(response, 503, { error: 'Cloud gaming is not configured yet (missing LUNA_API_KEY).' })
  }

  const parsed = new URL(request.url ?? '/api/luna', 'http://localhost')
  const subpath = parsed.pathname.replace(/^\/api\/luna/, '') || '/'
  const method = (request.method ?? 'GET').toUpperCase()

  let upstreamPath: string | null = null
  if (method === 'GET' && subpath === '/games') {
    const q = parsed.searchParams.get('q')
    upstreamPath = q ? `/api/v1/games?q=${encodeURIComponent(q)}` : '/api/v1/games'
  } else if (method === 'GET' && /^\/games\/[^/]+$/.test(subpath)) {
    upstreamPath = `/api/v1${subpath}`
  } else if (method === 'POST' && subpath === '/sessions') {
    upstreamPath = '/api/v1/sessions'
  } else if ((method === 'GET' || method === 'DELETE') && /^\/sessions\/[^/]+$/.test(subpath)) {
    upstreamPath = `/api/v1${subpath}`
  }

  if (!upstreamPath) {
    return sendJson(response, 404, { error: 'Unknown Luna API route' })
  }

  let body: string | undefined
  if (method === 'POST') {
    try {
      body = await readBody(request)
    } catch {
      return sendJson(response, 413, { error: 'Request too large' })
    }
  }

  try {
    const upstream = await fetch(`${lunaBase()}${upstreamPath}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })

    const text = await upstream.text()
    response.statusCode = upstream.status
    response.setHeader('content-type', upstream.headers.get('content-type') || 'application/json; charset=utf-8')
    response.setHeader('cache-control', 'no-store')
    response.end(text)
  } catch (reason) {
    sendJson(response, 502, {
      error: reason instanceof Error ? reason.message : 'Could not reach Luna API',
    })
  }
}
