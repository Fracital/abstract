import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { AI_DEFAULT_MODEL, AI_MAX_CONTEXT_BYTES, AI_MAX_MESSAGES, AI_MAX_OUTPUT_TOKENS, aiByteLength, findAiModel, type AiModel, type AiTurn } from '../src/lib/ai-config.ts'
import { limitOpenAiStream } from './openai-stream.ts'

const ROUTERA_BASE = 'https://api.routera.one/v1'
const MAX_BODY_BYTES = 160 * 1024

function sendError(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error }))
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function validateTurns(value: unknown): AiTurn[] | null {
  if (!Array.isArray(value) || !value.length || value.length > AI_MAX_MESSAGES) return null
  const turns: AiTurn[] = []
  let bytes = 0
  for (const turn of value) {
    if (!turn || (turn.role !== 'user' && turn.role !== 'assistant') || typeof turn.content !== 'string' || !turn.content.trim()) return null
    bytes += aiByteLength(turn.content)
    if (bytes > AI_MAX_CONTEXT_BYTES) return null
    turns.push({ role: turn.role, content: turn.content })
  }
  return turns[0].role === 'user' && turns.at(-1)?.role === 'user' ? turns : null
}

export async function handleChat(req: IncomingMessage, res: ServerResponse) {
  let messages: AiTurn[] | null
  let model: AiModel | undefined = AI_DEFAULT_MODEL
  try {
    const raw = await readBody(req)
    if (raw === null) return sendError(res, 413, 'The request is too large.')
    const payload = JSON.parse(raw)
    messages = validateTurns(payload?.messages)
    if (payload?.model !== undefined) model = findAiModel(payload.model)
  } catch {
    if (!res.destroyed) sendError(res, 400, 'Invalid chat request.')
    return
  }
  if (!messages) return sendError(res, 400, 'Send a valid chat history under 24 KB.')
  if (!model) return sendError(res, 400, 'Select an available AI model.')

  const key = process.env.ROUTERA_API_KEY?.trim() || process.env.ai_key?.trim()
  if (!key) return sendError(res, 503, 'Abstract AI is not configured. Set ai_key or ROUTERA_API_KEY on the server.')

  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    const anthropic = model.protocol === 'anthropic'
    const cap = anthropic ? { max_tokens: AI_MAX_OUTPUT_TOKENS } : { max_completion_tokens: AI_MAX_OUTPUT_TOKENS }
    const upstream = await fetch(`${ROUTERA_BASE}/${anthropic ? 'messages' : 'chat/completions'}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${key}`,
        ...(anthropic ? { 'anthropic-version': '2023-06-01' } : {}),
      },
      body: JSON.stringify({ model: model.id, ...cap, stream: true, messages }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
    })
    if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.includes('text/event-stream')) {
      await upstream.body?.cancel()
      if (upstream.status === 429) return sendError(res, 429, 'Routera is busy. Try again in a moment.')
      return sendError(res, 502, 'Routera could not answer this request.')
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' })
    const stream = anthropic
      ? Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>)
      : Readable.from(limitOpenAiStream(upstream.body))
    await pipeline(stream, res)
  } catch {
    if (!res.headersSent && !res.destroyed) sendError(res, 502, 'The connection to Routera was interrupted.')
  }
}
