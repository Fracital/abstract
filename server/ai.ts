import type { IncomingMessage, ServerResponse } from 'node:http'

export type AiConfig = {
  apiKey?: string
  baseUrl?: string
}

const DEFAULT_BASE = 'https://api.navy/v1'
const DEFAULT_MODEL = 'gemini-3.8-flash'
const ALLOWED = new Set([
  'gemini-3.8-flash',
  'gemini-3.8-flash-thinking',
  'gpt-5.5',
  'claude-sonnet-5.5',
])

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
  if (!config.apiKey) return send(500, { error: 'ai is not configured (set NAVY_API_KEY in .env.local)' })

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

    const model = typeof body.model === 'string' && ALLOWED.has(body.model) ? body.model : DEFAULT_MODEL
    const stream = body.stream === true

    const upstream = await fetch(`${config.baseUrl || DEFAULT_BASE}/chat/completions`, {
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
