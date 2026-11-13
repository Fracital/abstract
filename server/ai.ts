import type { IncomingMessage, ServerResponse } from 'node:http'
import { backupFor, DEFAULT_MODEL, downModels, markDown, UNAVAILABLE, WORKING_MODELS } from './ai-models.ts'

export type AiConfig = {
  apiKey?: string
  baseUrl?: string
}

export const DEFAULT_BASE = 'https://emis.zxs-is-very.cool/v1'

const WORKING = new Set(WORKING_MODELS)

const okModel = (model: unknown): model is string => typeof model === 'string' && WORKING.has(model)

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
  if (!config.apiKey) return send(500, { error: 'ai is not configured (set ai_key in .env.local)' })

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
    const ask = (model: string) =>
      fetch(`${config.baseUrl || DEFAULT_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model,
          messages: messages.slice(-20),
          max_tokens: 1024,
          temperature: 0.7,
          stream,
        }),
        signal: upstreamAbort.signal,
      })

    let model = okModel(body.model) ? body.model : DEFAULT_MODEL
    let upstream = await ask(model)
    if (!upstream.ok) {
      const failure = await upstream.text()
      const unavailable = upstream.status === 503 || UNAVAILABLE.test(failure)
      if (unavailable) markDown(model)
      const backup = unavailable ? backupFor(model) : undefined
      if (!backup) {
        response.statusCode = upstream.status
        response.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')
        return void response.end(failure)
      }
      model = backup
      upstream = await ask(model)
    }

    response.setHeader('x-ai-model', model)
    response.statusCode = upstream.status
    response.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')

    if (stream && upstream.ok && upstream.body) {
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

let modelCache: { at: number; models: string[] } | null = null

export async function handleAiModels(_request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  response.setHeader('content-type', 'application/json')
  const reply = () =>
    response.end(JSON.stringify({ models: modelCache?.models ?? WORKING_MODELS, default: DEFAULT_MODEL, down: downModels() }))
  if (!config.apiKey) return void response.end(JSON.stringify({ models: [], default: DEFAULT_MODEL, down: [] }))
  try {
    if (!modelCache || Date.now() - modelCache.at > 3600_000) {
      const upstream = await fetch(`${config.baseUrl || DEFAULT_BASE}/models`, {
        headers: { authorization: `Bearer ${config.apiKey}` },
        signal: AbortSignal.timeout(10_000),
      })
      const data = (await upstream.json()) as { data?: { id?: unknown }[] }
      const listed = new Set(Array.isArray(data.data) ? data.data.map((item) => item?.id) : [])
      const models = WORKING_MODELS.filter((id) => listed.has(id))
      if (models.length > 0) modelCache = { at: Date.now(), models }
    }
    reply()
  } catch {
    reply()
  }
}
