import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { backupFor, DEFAULT_MODEL, downModels, markDown, MODELS, PROVIDERS, type Provider } from './ai-models.ts'

export type AiConfig = {
  apiKey?: string
  baseUrl?: string
  fallbackKey?: string
  fallbackBase?: string
  userWeeklyTokenLimit?: number
  maxOutputTokens?: number
  usageFile?: string
  hcaptchaSiteKey?: string
  hcaptchaSecretKey?: string
  getUserId?: (request: IncomingMessage) => number | null
}

type Route = { provider: Provider; base: string; key: string; upstreamModel: string }
type Budget = { limit: number; spent: number; remaining: number; resetAt: string }
type UsageEntry = { week: string; spent: number }
type Ledger = { users: Record<string, UsageEntry> }

const DEFAULT_WEEKLY_LIMIT = 100_000
const DEFAULT_MAX_OUTPUT = 1024
const MAX_OUTPUT_CAP = 8192
const MAX_INPUT_CHARS = 24_000
const MAX_BODY_BYTES = 8_000_000
const MAX_IMAGES = 6
const RATE_LIMITS = { minute: { max: 15, ms: 60_000 }, day: { max: 400, ms: 86_400_000 } }
const hits = new Map<string, number[]>()
const inFlight = new Map<number, number>()

const credentials = (config: AiConfig): Record<Provider, { key?: string; base?: string }> => ({
  routera: { key: config.apiKey, base: config.baseUrl },
  token4r: { key: config.fallbackKey, base: config.fallbackBase },
})

const routesFor = (config: AiConfig, model: string): Route[] => {
  const entry = MODELS.find((item) => item.id === model)
  if (!entry) return []
  const keys = credentials(config)
  return PROVIDERS.flatMap(({ name, base }) => {
    const upstreamModel = entry.routes[name]
    const key = keys[name].key
    return upstreamModel && key ? [{ provider: name, base: keys[name].base || base, key, upstreamModel }] : []
  })
}

const availableModels = (config: AiConfig) => MODELS.filter((item) => routesFor(config, item.id).length > 0).map((item) => item.id)
const okModel = (model: unknown): model is string => typeof model === 'string' && MODELS.some((item) => item.id === model)
const tokenLimit = (config: AiConfig) => boundedInteger(config.userWeeklyTokenLimit, DEFAULT_WEEKLY_LIMIT, 1000, 10_000_000)
const outputLimit = (config: AiConfig) => boundedInteger(config.maxOutputTokens, DEFAULT_MAX_OUTPUT, 128, MAX_OUTPUT_CAP)

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number) {
  const number = Number(value)
  return Number.isSafeInteger(number) ? Math.min(max, Math.max(min, number)) : fallback
}

function clientIp(request: IncomingMessage): string {
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote) || 'unknown'
}

function rateLimit(keys: string[]): string | null {
  const now = Date.now()
  for (const key of keys) {
    for (const [name, { max, ms }] of Object.entries(RATE_LIMITS)) {
      const recent = (hits.get(`${name}:${key}`) ?? []).filter((at) => now - at < ms)
      if (recent.length >= max) return name === 'minute' ? 'you are sending messages too fast; slow down' : 'you have reached the daily ai limit; try again tomorrow'
    }
  }
  for (const key of keys) {
    for (const [name, { ms }] of Object.entries(RATE_LIMITS)) {
      const id = `${name}:${key}`
      const recent = (hits.get(id) ?? []).filter((at) => now - at < ms)
      recent.push(now)
      hits.set(id, recent)
    }
  }
  return null
}

const sweep = setInterval(() => {
  const now = Date.now()
  for (const [key, recent] of hits) if (recent.every((at) => now - at > RATE_LIMITS.day.ms)) hits.delete(key)
}, 600_000)
sweep.unref()

function weekKey(at = new Date()) {
  const date = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

function weekResetAt(key: string) {
  const monday = new Date(`${key}T00:00:00.000Z`)
  monday.setUTCDate(monday.getUTCDate() + 7)
  return monday.toISOString()
}

function usagePath(config: AiConfig) {
  return resolve(config.usageFile || 'data/ai-user-token-usage.json')
}

function readLedger(config: AiConfig): Ledger {
  try {
    const value = JSON.parse(readFileSync(usagePath(config), 'utf8')) as Ledger
    if (value && typeof value.users === 'object' && value.users) return value
  } catch {}
  return { users: {} }
}

function writeLedger(config: AiConfig, ledger: Ledger) {
  const path = usagePath(config)
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(ledger), { mode: 0o600 })
  renameSync(temp, path)
}

function budgetFor(config: AiConfig, userId: number): Budget {
  const limit = tokenLimit(config)
  const week = weekKey()
  const entry = readLedger(config).users[String(userId)]
  const spent = entry?.week === week && Number.isSafeInteger(entry.spent) ? Math.max(0, entry.spent) : 0
  return { limit, spent, remaining: Math.max(0, limit - spent), resetAt: weekResetAt(week) }
}

function changeUsage(config: AiConfig, userId: number, week: string, delta: number) {
  const ledger = readLedger(config)
  const id = String(userId)
  const existing = ledger.users[id]
  const spent = existing?.week === week ? Math.max(0, existing.spent + delta) : Math.max(0, delta)
  ledger.users[id] = { week, spent }
  writeLedger(config, ledger)
}

function reserveUsage(config: AiConfig, userId: number, tokens: number) {
  const budget = budgetFor(config, userId)
  if (tokens > budget.remaining) return null
  const week = weekKey()
  changeUsage(config, userId, week, tokens)
  return { week, tokens }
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

async function verifyHcaptcha(token: string, request: IncomingMessage, config: AiConfig) {
  if (!config.hcaptchaSiteKey && !config.hcaptchaSecretKey) return true
  if (!token || !config.hcaptchaSiteKey || !config.hcaptchaSecretKey) return false
  try {
    const body = new URLSearchParams({ secret: config.hcaptchaSecretKey, sitekey: config.hcaptchaSiteKey, response: token })
    const ip = clientIp(request)
    if (ip !== 'unknown') body.set('remoteip', ip)
    const result = await fetch('https://api.hcaptcha.com/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8000),
    })
    const data = (await result.json()) as { success?: boolean }
    return result.ok && data.success === true
  } catch {
    return false
  }
}

type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
type ChatMessage = { role: 'user' | 'assistant' | 'system'; content: string | ContentPart[] }

const textLength = (content: string | ContentPart[]) =>
  typeof content === 'string' ? content.length : content.reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0)

function normalizeContent(content: unknown): string | ContentPart[] | null {
  if (typeof content === 'string') return content.slice(0, 8000)
  if (!Array.isArray(content)) return null
  const parts: ContentPart[] = []
  let images = 0
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const record = part as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string') {
      parts.push({ type: 'text', text: record.text.slice(0, 8000) })
    } else if (record.type === 'image_url' && record.image_url && typeof record.image_url === 'object' && images < MAX_IMAGES) {
      const url = (record.image_url as Record<string, unknown>).url
      if (typeof url === 'string' && (url.startsWith('data:image/') || url.startsWith('https://'))) {
        parts.push({ type: 'image_url', image_url: { url } })
        images++
      }
    }
  }
  return parts.length ? parts : null
}

function parseSseUsage(lineBuffer: string, carry: string) {
  const parts = `${carry}${lineBuffer}`.split('\n')
  const nextCarry = parts.pop() ?? ''
  let tokens: number | null = null
  for (const line of parts) {
    const payload = line.startsWith('data:') ? line.slice(5).trim() : ''
    if (!payload || payload === '[DONE]') continue
    try {
      const value = JSON.parse(payload) as { usage?: { total_tokens?: number } }
      if (typeof value.usage?.total_tokens === 'number') tokens = value.usage.total_tokens
    } catch {}
  }
  return { tokens, carry: nextCarry }
}

export async function handleAiChat(request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    response.end(JSON.stringify(body))
  }
  if (request.method !== 'POST') return send(405, { error: 'method not allowed' })
  const userId = config.getUserId?.(request) ?? null
  if (!userId) return send(401, { error: 'sign in to use ai' })
  if (!config.apiKey && !config.fallbackKey) return send(500, { error: 'ai is not configured (set ai_key in .env.local)' })
  const limited = rateLimit([clientIp(request), `user:${userId}`])
  if (limited) {
    response.setHeader('retry-after', '60')
    return send(429, { error: limited })
  }
  if ((inFlight.get(userId) ?? 0) >= 3) return send(429, { error: 'you already have three ai requests running' })

  const captchaToken = request.headers['x-hcaptcha-token']?.toString() ?? ''
  if (!(await verifyHcaptcha(captchaToken, request, config))) return send(403, { error: 'complete the security check and try again' })

  let reservation: { week: string; tokens: number } | null = null
  let actualTokens = 0
  inFlight.set(userId, (inFlight.get(userId) ?? 0) + 1)
  const upstreamAbort = new AbortController()
  response.on('close', () => upstreamAbort.abort())
  try {
    const raw: unknown = JSON.parse((await readBody(request)) || '{}')
    const body = (raw && typeof raw === 'object' ? raw : {}) as { model?: unknown; messages?: unknown; stream?: unknown }
    if (!Array.isArray(body.messages)) return send(400, { error: 'messages required' })
    const messages: ChatMessage[] = []
    for (const item of body.messages) {
      if (!item || typeof item !== 'object') continue
      const { role, content } = item as Record<string, unknown>
      if (role !== 'user' && role !== 'assistant' && role !== 'system') continue
      const normalized = normalizeContent(content)
      if (normalized !== null) messages.push({ role, content: normalized })
    }
    if (!messages.length) return send(400, { error: 'messages required' })
    const totalChars = messages.reduce((sum, message) => sum + textLength(message.content), 0)
    if (totalChars > MAX_INPUT_CHARS) return send(413, { error: 'that is too much text for one request' })

    const chosen = okModel(body.model) ? body.model : DEFAULT_MODEL
    const backup = backupFor(chosen)
    const attempts = [
      ...routesFor(config, chosen).map((route) => ({ model: chosen, route })),
      ...(backup ? routesFor(config, backup).map((route) => ({ model: backup, route })) : []),
    ].slice(0, 3)
    if (!attempts.length) return send(503, { error: 'no ai provider is configured for that model' })

    const reserve = Math.ceil(totalChars / 3) + outputLimit(config)
    reservation = reserveUsage(config, userId, reserve)
    if (!reservation) {
      const budget = budgetFor(config, userId)
      response.setHeader('retry-after', '3600')
      return send(429, { error: 'you have reached your weekly token limit', budget })
    }

    const stream = body.stream === true
    const ask = (route: Route) =>
      fetch(`${route.base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${route.key}` },
        body: JSON.stringify({
          model: route.upstreamModel,
          messages: messages.slice(-20),
          max_tokens: outputLimit(config),
          temperature: 0.7,
          stream,
          ...(stream ? { stream_options: { include_usage: true } } : {}),
        }),
        signal: upstreamAbort.signal,
      })

    let answered: { model: string; upstream: Response } | null = null
    let failure = { status: 502, type: 'application/json', text: JSON.stringify({ error: 'ai provider request failed' }) }
    for (const { model, route } of attempts) {
      if (model !== chosen && !answered) markDown(chosen)
      try {
        const upstream = await ask(route)
        if (upstream.ok) {
          answered = { model, upstream }
          break
        }
        failure = { status: upstream.status, type: upstream.headers.get('content-type') || 'application/json', text: await upstream.text() }
      } catch (reason) {
        if (upstreamAbort.signal.aborted) {
          if (reservation) actualTokens = reservation.tokens
          return
        }
        failure = { status: 502, type: 'application/json', text: JSON.stringify({ error: reason instanceof Error ? reason.message : 'ai request failed' }) }
      }
    }
    if (!answered) {
      response.statusCode = failure.status
      response.setHeader('content-type', failure.type)
      response.end(failure.text)
      return
    }

    const { model, upstream } = answered
    response.setHeader('x-ai-model', model)
    response.statusCode = upstream.status
    response.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')
    if (stream && upstream.body) {
      response.setHeader('cache-control', 'no-cache')
      response.setHeader('x-accel-buffering', 'no')
      response.flushHeaders()
      let carry = ''
      let output = ''
      for await (const chunk of upstream.body) {
        response.write(chunk)
        const parsed = parseSseUsage(new TextDecoder().decode(chunk, { stream: true }), carry)
        carry = parsed.carry
        if (parsed.tokens !== null) actualTokens = parsed.tokens
        output += new TextDecoder().decode(chunk)
      }
      response.end()
      if (!actualTokens) actualTokens = Math.ceil((totalChars + output.length) / 3)
      return
    }

    const text = await upstream.text()
    try {
      const data = JSON.parse(text) as { usage?: { total_tokens?: number }; choices?: { message?: { content?: string } }[] }
      actualTokens = typeof data.usage?.total_tokens === 'number' ? data.usage.total_tokens : Math.ceil((totalChars + (data.choices?.[0]?.message?.content?.length ?? 0)) / 3)
    } catch {
      actualTokens = Math.ceil(totalChars / 3)
    }
    response.end(text)
  } catch (reason) {
    if (upstreamAbort.signal.aborted) {
      if (reservation) actualTokens = reservation.tokens
      return
    }
    if (response.headersSent) return void response.end()
    send(reason instanceof Error && reason.message === 'request too large' ? 413 : 400, {
      error: reason instanceof Error ? reason.message : 'ai request failed',
    })
  } finally {
    inFlight.set(userId, Math.max(0, (inFlight.get(userId) ?? 1) - 1))
    if (reservation) {
      const delta = actualTokens - reservation.tokens
      if (weekKey() === reservation.week) changeUsage(config, userId, reservation.week, delta)
    }
  }
}

export function handleAiModels(request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  response.setHeader('content-type', 'application/json')
  response.setHeader('cache-control', 'no-store')
  const userId = config.getUserId?.(request) ?? null
  if (!userId) {
    response.statusCode = 401
    response.end(JSON.stringify({ error: 'sign in to use ai' }))
    return
  }
  response.end(JSON.stringify({
    models: availableModels(config),
    default: DEFAULT_MODEL,
    down: downModels(),
    budget: budgetFor(config, userId),
    hcaptchaSiteKey: config.hcaptchaSiteKey && config.hcaptchaSecretKey ? config.hcaptchaSiteKey : null,
  }))
}
