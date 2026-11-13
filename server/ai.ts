import type { IncomingMessage, ServerResponse } from 'node:http'
import { backupFor, DEFAULT_MODEL, downModels, markDown, MODELS, PROVIDERS, type Provider } from './ai-models.ts'

export type AiConfig = {
  apiKey?: string
  baseUrl?: string
  fallbackKey?: string
  fallbackBase?: string
}

type Route = { provider: Provider; base: string; key: string; upstreamModel: string }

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

const RATE_LIMITS = {
  minute: { max: 15, ms: 60_000 },
  day: { max: 400, ms: 86_400_000 },
}
const MAX_INPUT_CHARS = 24_000
const hits = new Map<string, number[]>()

function clientIp(request: IncomingMessage): string {
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote) || 'unknown'
}

function rateLimit(ip: string): string | null {
  const now = Date.now()
  for (const [name, { max, ms }] of Object.entries(RATE_LIMITS)) {
    const recent = (hits.get(`${name}:${ip}`) ?? []).filter((at) => now - at < ms)
    if (recent.length >= max) {
      return name === 'minute'
        ? "you're sending messages too fast, slow down"
        : 'you have reached the daily ai limit, try again tomorrow'
    }
  }
  for (const [name, { ms }] of Object.entries(RATE_LIMITS)) {
    const key = `${name}:${ip}`
    const recent = (hits.get(key) ?? []).filter((at) => now - at < ms)
    recent.push(now)
    hits.set(key, recent)
  }
  return null
}

const sweep = setInterval(() => {
  const now = Date.now()
  for (const [key, recent] of hits) {
    if (recent.every((at) => now - at > RATE_LIMITS.day.ms)) hits.delete(key)
  }
}, 600_000)
sweep.unref()

type ChatMessage = { role: 'user' | 'assistant' | 'system'; content: string }

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    request.on('data', (chunk) => {
      data += chunk
      if (data.length > 200_000) reject(new Error('request too large'))
    })
    request.on('end', () => resolve(data))
    request.on('error', reject)
  })
}

export async function handleAiChat(request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(body))
  }

  if (request.method !== 'POST') return send(405, { error: 'method not allowed' })
  if (!config.apiKey && !config.fallbackKey) return send(500, { error: 'ai is not configured (set ai_key in .env.local)' })

  const upstreamAbort = new AbortController()
  response.on('close', () => upstreamAbort.abort())

  try {
    const raw: unknown = JSON.parse((await readBody(request)) || '{}')
    const body = (raw && typeof raw === 'object' ? raw : {}) as {
      model?: unknown
      messages?: unknown
      stream?: unknown
    }
    if (!Array.isArray(body.messages)) return send(400, { error: 'messages required' })

    const messages: ChatMessage[] = []
    for (const item of body.messages) {
      if (!item || typeof item !== 'object') continue
      const { role, content } = item as Record<string, unknown>
      if ((role === 'user' || role === 'assistant' || role === 'system') && typeof content === 'string') {
        messages.push({ role, content: content.slice(0, 8000) })
      }
    }
    if (messages.length === 0) return send(400, { error: 'messages required' })

    const totalChars = messages.reduce((sum, message) => sum + message.content.length, 0)
    if (totalChars > MAX_INPUT_CHARS) return send(413, { error: 'that is too much text for one request' })

    const limited = rateLimit(clientIp(request))
    if (limited) {
      response.setHeader('retry-after', '60')
      return send(429, { error: limited })
    }

    const stream = body.stream === true
    const ask = (route: Route) =>
      fetch(`${route.base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${route.key}` },
        body: JSON.stringify({
          model: route.upstreamModel,
          messages: messages.slice(-20),
          max_tokens: 1024,
          temperature: 0.7,
          stream,
        }),
        signal: upstreamAbort.signal,
      })

    const chosen = okModel(body.model) ? body.model : DEFAULT_MODEL
    const backup = backupFor(chosen)
    const attempts = [
      ...routesFor(config, chosen).map((route) => ({ model: chosen, route })),
      ...(backup ? routesFor(config, backup).map((route) => ({ model: backup, route })) : []),
    ].slice(0, 3)

    let answered: { model: string; upstream: Response } | null = null
    let failure = { status: 502, type: 'application/json', text: JSON.stringify({ error: 'no ai provider is configured for that model' }) }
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
        if (upstreamAbort.signal.aborted) return
        failure = { status: 502, type: 'application/json', text: JSON.stringify({ error: reason instanceof Error ? reason.message : 'ai request failed' }) }
      }
    }

    if (!answered) {
      response.statusCode = failure.status
      response.setHeader('content-type', failure.type)
      return void response.end(failure.text)
    }

    const { model, upstream } = answered
    response.setHeader('x-ai-model', model)
    response.statusCode = upstream.status
    response.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')

    if (stream && upstream.body) {
      response.setHeader('cache-control', 'no-cache')
      response.setHeader('x-accel-buffering', 'no')
      response.flushHeaders()
      for await (const chunk of upstream.body) response.write(chunk)
      response.end()
      return
    }

    response.end(await upstream.text())
  } catch (reason) {
    if (upstreamAbort.signal.aborted) return
    if (response.headersSent) return void response.end()
    send(502, { error: reason instanceof Error ? reason.message : 'ai request failed' })
  }
}

export function handleAiModels(_request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify({ models: availableModels(config), default: DEFAULT_MODEL, down: downModels() }))
}
