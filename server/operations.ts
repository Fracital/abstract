import type { IncomingMessage, ServerResponse } from 'node:http'
import { wispStatus, setWispEnabled } from './proxy.ts'
import { PUBLISHERS } from './publishers.ts'

const OWNER_ONLY_SECTIONS = new Set(['overview', 'wisp', 'cloudflare', 'spaceship'])

type Level = 'info' | 'warn' | 'error'
type LogEntry = { at: number; level: Level; source: string; message: string; actorId?: number }

type OperationsConfig = {
  cloudflareToken?: string
  spaceshipApiKey?: string
  spaceshipApiSecret?: string
  isOwner: (request: IncomingMessage) => boolean
  isAdmin: (request: IncomingMessage) => boolean
  userId: (request: IncomingMessage) => number | null
}

class OperationsError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const LOG_LIMIT = 500
const BODY_LIMIT = 24_000
const operationsLogs: LogEntry[] = []
const rateHits = new Map<number, number[]>()

export function recordServerLog(entry: Omit<LogEntry, 'at'> & { at?: number }) {
  operationsLogs.push({ ...entry, at: entry.at ?? Date.now() })
  if (operationsLogs.length > LOG_LIMIT) operationsLogs.splice(0, operationsLogs.length - LOG_LIMIT)
}

// Logs about owner-only areas (Cloudflare, Spaceship, AI admin, terminal, Wisp) are hidden from
// non-owner admins. Both the source and the message are checked after normalising: repeated percent
// decoding (so %63loudflare or %2563loudflare match), Unicode NFKC folding, lower-casing, and dropping
// everything but letters and digits (so separators, doubled slashes or case tricks cannot split a
// keyword). "operations" errors come from provider calls and are hidden too. Erring on hiding: a
// safe log that merely mentions one of these words is also withheld from non-owners.
const SENSITIVE_LOG_SOURCES = ['cloudflare', 'spaceship', 'terminal', 'wisp', 'aiadmin', 'operations']
const SENSITIVE_LOG_TERMS = ['cloudflare', 'spaceship', 'terminal', 'wisp', 'apiadminai', 'adminai', 'aiadmin', 'dnsrecords', 'purgecache']

function normaliseLogText(value: unknown) {
  let text = String(value ?? '')
  for (let i = 0; i < 5; i++) {
    let decoded = text
    try { decoded = decodeURIComponent(text) } catch {
      decoded = text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    }
    if (decoded === text) break
    text = decoded
  }
  return text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function isLogVisibleToAdmin(entry: Pick<LogEntry, 'source' | 'message'>) {
  const source = normaliseLogText(entry.source)
  if (SENSITIVE_LOG_SOURCES.some((term) => source.includes(term))) return false
  const message = normaliseLogText(entry.message)
  return !SENSITIVE_LOG_TERMS.some((term) => message.includes(term))
}

function reply(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage) {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > BODY_LIMIT) throw new OperationsError(413, 'request body is too large')
  }
  try {
    return JSON.parse(text || '{}') as Record<string, unknown>
  } catch {
    throw new OperationsError(400, 'send valid JSON')
  }
}

function rateLimit(userId: number) {
  const now = Date.now()
  const recent = (rateHits.get(userId) ?? []).filter((at) => now - at < 60_000)
  if (recent.length >= 90) throw new OperationsError(429, 'operations requests are temporarily rate limited')
  recent.push(now)
  rateHits.set(userId, recent)
}

function providerMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== 'object') return fallback
  const data = payload as { errors?: { message?: unknown }[]; detail?: unknown; message?: unknown }
  const message = data.errors?.map((error) => error.message).filter((item) => typeof item === 'string').join('; ')
  return (message || data.detail || data.message || fallback).toString().slice(0, 400)
}

function redactProviderSecrets(message: string, config: OperationsConfig) {
  return [config.cloudflareToken, config.spaceshipApiKey, config.spaceshipApiSecret]
    .filter((secret): secret is string => Boolean(secret))
    .reduce((value, secret) => value.split(secret).join('[redacted]'), message)
}

async function cloudflare(config: OperationsConfig, path: string, init: RequestInit = {}) {
  if (!config.cloudflareToken) throw new OperationsError(503, 'Cloudflare API token is not configured on the server')
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${config.cloudflareToken}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(12_000),
    redirect: 'error',
  })
  const payload = (await response.json().catch(() => null)) as { success?: boolean; result?: unknown } | null
  if (!response.ok || !payload?.success) {
    throw new OperationsError(response.status >= 400 && response.status < 600 ? response.status : 502, redactProviderSecrets(providerMessage(payload, 'Cloudflare API request failed'), config))
  }
  return payload.result
}

async function cloudflarePages<T>(config: OperationsConfig, path: string) {
  const items: T[] = []
  for (let page = 1; page <= 10; page++) {
    const separator = path.includes('?') ? '&' : '?'
    const payload = (await cloudflare(config, `${path}${separator}per_page=100&page=${page}`)) as T[] | null
    if (!Array.isArray(payload)) break
    items.push(...payload)
    if (payload.length < 100) break
  }
  return items
}

async function spaceship(config: OperationsConfig, path: string, init: RequestInit = {}) {
  if (!config.spaceshipApiKey || !config.spaceshipApiSecret) {
    throw new OperationsError(503, 'Spaceship API keys are not configured on the server')
  }
  const response = await fetch(`https://spaceship.dev/api/v1${path}`, {
    ...init,
    headers: {
      'X-API-Key': config.spaceshipApiKey,
      'X-API-Secret': config.spaceshipApiSecret,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(12_000),
    redirect: 'error',
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new OperationsError(response.status, redactProviderSecrets(providerMessage(payload, 'Spaceship API request failed'), config))
  return payload
}

function validateZone(value: string) {
  if (!/^[a-f\d]{16,64}$/i.test(value)) throw new OperationsError(400, 'invalid Cloudflare zone id')
}

function validateRecordId(value: string) {
  if (!/^[a-f\d]{16,64}$/i.test(value)) throw new OperationsError(400, 'invalid DNS record id')
}

function validateDomain(value: string) {
  if (value.length > 253 || value.length < 3 || !/^(?=.{3,253}$)([a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/i.test(value)) {
    throw new OperationsError(400, 'invalid domain name')
  }
}

const RECORD_TYPES = new Set(['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS'])

function dnsInput(body: Record<string, unknown>) {
  const type = String(body.type ?? '').toUpperCase()
  const name = String(body.name ?? '').trim()
  const content = String(body.content ?? '').trim()
  const ttl = Number(body.ttl ?? 1)
  if (!RECORD_TYPES.has(type) || !name || name.length > 253 || !content || content.length > 4096) {
    throw new OperationsError(400, 'enter a supported DNS type, record name, and value')
  }
  if (!Number.isInteger(ttl) || (ttl !== 1 && (ttl < 60 || ttl > 86_400))) {
    throw new OperationsError(400, 'TTL must be automatic or between 60 and 86400 seconds')
  }
  const priority = type === 'MX' ? Number(body.priority) : undefined
  if (type === 'MX' && (!Number.isInteger(priority) || priority! < 0 || priority! > 65_535)) {
    throw new OperationsError(400, 'MX records need a priority from 0 to 65535')
  }
  return { type, name, content, ttl, proxied: body.proxied === true, ...(priority === undefined ? {} : { priority }) }
}

export async function handleOperations(request: IncomingMessage, response: ServerResponse, config: OperationsConfig) {
  const userId = config.userId(request)
  if (!userId) return reply(response, 401, { error: 'sign in first' })
  if (!config.isAdmin(request)) return reply(response, 403, { error: 'admin access required' })
  try {
    rateLimit(userId)
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/api\/admin\/ops\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
    const method = request.method ?? 'GET'
    const actor = userId
    // Owner-only sections: System (overview), Wisp (unchanged), Cloudflare and Spaceship. The first
    // segment is already percent-decoded; it is also case-folded and cut at any decoded "/" so that
    // variants like %63loudflare, CLOUDFLARE or cloudflare%2Fzones cannot slip past. Other routes
    // (logs, rev/publishers) keep their previous admin access.
    const section = (path[0] ?? '').toLowerCase().split(/[/\\]/)[0].trim()
    if (OWNER_ONLY_SECTIONS.has(section) && !config.isOwner(request)) {
      return reply(response, 403, { error: 'owner access required' })
    }

    if (method === 'GET' && path[0] === 'overview') {
      const memory = process.memoryUsage()
      return reply(response, 200, {
        providers: {
          cloudflare: Boolean(config.cloudflareToken),
          spaceship: Boolean(config.spaceshipApiKey && config.spaceshipApiSecret),
        },
        server: {
          uptimeSeconds: Math.floor(process.uptime()),
          startedAt: Date.now() - Math.floor(process.uptime() * 1000),
          node: process.version,
          platform: process.platform,
          memory: {
            rss: memory.rss,
            heapUsed: memory.heapUsed,
            heapTotal: memory.heapTotal,
          },
          logsBuffered: operationsLogs.length,
          wisp: wispStatus(),
        },
      })
    }

    if (method === 'GET' && path[0] === 'logs') {
      const count = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 100))
      const visible = config.isOwner(request) ? operationsLogs : operationsLogs.filter(isLogVisibleToAdmin)
      return reply(response, 200, { logs: visible.slice(-count).reverse() })
    }

    if (path[0] === 'wisp' && method === 'GET') return reply(response, 200, { wisp: wispStatus() })

    if (path[0] === 'wisp' && method === 'PATCH') {
      const body = await readJson(request)
      if (typeof body.enabled !== 'boolean') throw new OperationsError(400, 'choose whether the Wisp endpoint should accept new connections')
      const state = setWispEnabled(body.enabled)
      recordServerLog({ level: 'warn', source: 'admin', message: `Wisp new connections ${state.enabled ? 'enabled' : 'paused'} by account ${actor}`, actorId: actor })
      return reply(response, 200, { wisp: state })
    }

    if (path[0] === 'rev' && path[1] === 'publishers' && method === 'GET') {
      const publishers = [...PUBLISHERS].sort().map((host) => ({
        host,
        tag: `<meta name="abstract-ad-script" content="https://js.rev.iq/${host}">`,
        adsTxt: `https://rev.iq/${host}/ads.txt`,
        dashboard: `https://rev.iq/${host}`,
      }))
      return reply(response, 200, { publishers })
    }

    if (path[0] === 'cloudflare') {
      if (method === 'GET' && path[1] === 'zones' && path.length === 2) {
        const zones = await cloudflarePages<{ id: string; name: string; status?: string; paused?: boolean; type?: string; name_servers?: string[] }>(config, '/zones')
        return reply(response, 200, { zones })
      }

      if (path[1] === 'zones' && path[2]) {
        const zoneId = path[2]
        validateZone(zoneId)
        if (path[3] === 'records' && method === 'GET') {
          const records = await cloudflarePages<{ id: string; type: string; name: string; content: string; ttl: number; proxied?: boolean; comment?: string | null }>(config, `/zones/${zoneId}/dns_records`)
          return reply(response, 200, { records })
        }
        if (path[3] === 'records' && path[4] && method === 'PATCH') {
          const recordId = path[4]
          validateRecordId(recordId)
          const input = dnsInput(await readJson(request))
          const result = await cloudflare(config, `/zones/${zoneId}/dns_records/${recordId}`, {
            method: 'PATCH', body: JSON.stringify({ type: input.type, name: input.name, content: input.content, ttl: input.ttl, proxied: input.proxied, ...(input.priority === undefined ? {} : { priority: input.priority }) }),
          })
          recordServerLog({ level: 'warn', source: 'cloudflare', message: `Updated ${input.type} record ${input.name} in zone ${zoneId} by account ${actor}`, actorId: actor })
          return reply(response, 200, { record: result })
        }
        if (path[3] === 'records' && path.length === 4 && method === 'POST') {
          const input = dnsInput(await readJson(request))
          const result = await cloudflare(config, `/zones/${zoneId}/dns_records`, {
            method: 'POST', body: JSON.stringify({ type: input.type, name: input.name, content: input.content, ttl: input.ttl, proxied: input.proxied, ...(input.priority === undefined ? {} : { priority: input.priority }) }),
          })
          recordServerLog({ level: 'warn', source: 'cloudflare', message: `Created ${input.type} record ${input.name} in zone ${zoneId} by account ${actor}`, actorId: actor })
          return reply(response, 200, { record: result })
        }
        if (path[3] === 'records' && path[4] && method === 'DELETE') {
          const recordId = path[4]
          validateRecordId(recordId)
          await cloudflare(config, `/zones/${zoneId}/dns_records/${recordId}`, { method: 'DELETE' })
          recordServerLog({ level: 'warn', source: 'cloudflare', message: `Deleted record ${recordId} in zone ${zoneId} by account ${actor}`, actorId: actor })
          return reply(response, 200, { ok: true })
        }
        if (path[3] === 'purge' && method === 'POST') {
          const body = await readJson(request)
          const target = typeof body.url === 'string' ? body.url : ''
          let parsed: URL
          try { parsed = new URL(target) } catch { throw new OperationsError(400, 'enter a valid http or https URL') }
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new OperationsError(400, 'purge URL must use http or https')
          const zone = await cloudflare(config, `/zones/${zoneId}`) as { name?: string }
          const hostname = parsed.hostname.toLowerCase()
          const zoneName = String(zone.name ?? '').toLowerCase()
          if (!zoneName || (hostname !== zoneName && !hostname.endsWith(`.${zoneName}`))) {
            throw new OperationsError(400, 'the URL must belong to the selected zone')
          }
          await cloudflare(config, `/zones/${zoneId}/purge_cache`, { method: 'POST', body: JSON.stringify({ files: [parsed.toString()] }) })
          recordServerLog({ level: 'warn', source: 'cloudflare', message: `Purged cache for ${parsed.hostname}${parsed.pathname} by account ${actor}`, actorId: actor })
          return reply(response, 200, { ok: true })
        }
      }
    }

    if (path[0] === 'spaceship') {
      if (method === 'GET' && path[1] === 'domains' && path.length === 2) {
        const take = Math.max(1, Math.min(100, Number(url.searchParams.get('take')) || 100))
        const skip = Math.max(0, Number(url.searchParams.get('skip')) || 0)
        const domains = await spaceship(config, `/domains?take=${take}&skip=${skip}&orderBy=expirationDate`)
        return reply(response, 200, domains)
      }
      if (path[1] === 'domains' && path[2] && path[3] === 'records') {
        const domain = path[2].toLowerCase()
        validateDomain(domain)
        if (method === 'GET') {
          const records = await spaceship(config, `/dns/records/${encodeURIComponent(domain)}?take=500&skip=0&orderBy=name`)
          return reply(response, 200, records)
        }
        if (method === 'POST') {
          const input = dnsInput(await readJson(request))
          const result = await spaceship(config, `/dns/records/${encodeURIComponent(domain)}`, {
            method: 'PUT',
            body: JSON.stringify({ force: false, items: [{ type: input.type, name: input.name, address: input.content, ttl: input.ttl === 1 ? 3600 : input.ttl, ...(input.priority === undefined ? {} : { priority: input.priority }) }] }),
          })
          recordServerLog({ level: 'warn', source: 'spaceship', message: `Saved ${input.type} record ${input.name} for ${domain} by account ${actor}`, actorId: actor })
          return reply(response, 200, { result: result ?? null })
        }
        if (method === 'DELETE') {
          const body = await readJson(request)
          const type = String(body.type ?? '').toUpperCase()
          const name = String(body.name ?? '').trim()
          const address = String(body.content ?? '').trim()
          const priority = body.priority === undefined ? undefined : Number(body.priority)
          if (!RECORD_TYPES.has(type) || !name || name.length > 253 || !address || address.length > 4096) {
            throw new OperationsError(400, 'select a record and retry')
          }
          if (type === 'MX' && (!Number.isInteger(priority) || priority! < 0 || priority! > 65_535)) {
            throw new OperationsError(400, 'MX records need a priority from 0 to 65535')
          }
          await spaceship(config, `/dns/records/${encodeURIComponent(domain)}`, {
            method: 'DELETE', body: JSON.stringify([{ type, name, address, ...(priority === undefined ? {} : { priority }) }]),
          })
          recordServerLog({ level: 'warn', source: 'spaceship', message: `Deleted ${type} record ${name} for ${domain} by account ${actor}`, actorId: actor })
          return reply(response, 200, { ok: true })
        }
      }
    }

    return reply(response, 404, { error: 'unknown operations route' })
  } catch (reason) {
    const status = reason instanceof OperationsError ? reason.status : 502
    const message = reason instanceof Error ? reason.message : 'operations request failed'
    if (!(reason instanceof OperationsError)) recordServerLog({ level: 'error', source: 'operations', message: message.slice(0, 400), actorId: userId })
    return reply(response, status, { error: message.slice(0, 400) })
  }
}
