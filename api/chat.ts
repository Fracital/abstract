import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { BROWSER_JA3, BROWSER_UA, CHROME_H2, captureResponseCookies, ensureSession, getCookieString, getCycleTLS } from './cycleclient.ts'
import { getFeVersion } from './fe-version.ts'
import { AI_DEFAULT_MODEL, AI_MAX_CONTEXT_BYTES, AI_MAX_MESSAGES, aiByteLength, findAiModel, type AiTurn } from '../src/lib/ai-config.ts'

const MAX_BODY_BYTES = 160 * 1024

function randomHex(len: number): string {
  const bytes = new Uint8Array(len / 2)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function buildFeSignals(): string {
  return Buffer.from(JSON.stringify({
    start: Date.now(),
    events: [
      { name: 'startNewChat_free', delta: 30 + Math.floor(Math.random() * 50) },
      { name: 'action', delta: 500 + Math.floor(Math.random() * 500), trusted: true },
    ],
    end: 1000 + Math.floor(Math.random() * 2000),
  })).toString('base64')
}

function sendError(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error }))
}

async function readBody(req: IncomingMessage): Promise<string | null> {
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

/** goose.ai-powered Duck.ai chat proxy (no API key required). */
export async function handleChat(req: IncomingMessage, res: ServerResponse) {
  let messages: AiTurn[] | null = null
  let vqdHash = ''
  let modelId: string = AI_DEFAULT_MODEL.id

  try {
    const raw = await readBody(req)
    if (raw === null) return sendError(res, 413, 'The request is too large.')
    const payload = JSON.parse(raw) as { messages?: unknown; model?: unknown; vqdHash?: unknown }
    messages = validateTurns(payload?.messages)
    vqdHash = typeof payload?.vqdHash === 'string' ? payload.vqdHash : ''
    const found = payload?.model !== undefined ? findAiModel(payload.model) : AI_DEFAULT_MODEL
    if (!found) return sendError(res, 400, 'Select an available AI model.')
    modelId = found.id
  } catch {
    if (!res.destroyed) sendError(res, 400, 'Invalid chat request.')
    return
  }

  if (!messages) return sendError(res, 400, 'Send a valid chat history under 24 KB.')
  if (!vqdHash) return sendError(res, 400, 'Missing browser challenge hash.')

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-store',
    connection: 'keep-alive',
  })

  try {
    await ensureSession()
    const feVersion = await getFeVersion()
    const client = await getCycleTLS()
    const cookies = getCookieString()

    const duckMessages = messages.map(m => ({
      role: m.role,
      content: m.role === 'user' ? [{ type: 'text', text: m.content }] : m.content,
    }))

    const requestBody = JSON.stringify({
      model: modelId,
      messages: duckMessages,
      canUseTools: true,
      reasoningEffort: 'none',
      canUseApproxLocation: null,
      canDelegateImageGeneration: null,
      replySuggestionsVersion: 1,
      canShowGreeting: false,
    })

    const chatRes = await client.post('https://duckduckgo.com/duckchat/v1/chat', {
      body: requestBody,
      ja3: BROWSER_JA3,
      userAgent: BROWSER_UA,
      http2Fingerprint: CHROME_H2,
      timeout: 60000,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        Origin: 'https://duckduckgo.com',
        Referer: 'https://duckduckgo.com/',
        'X-Vqd-Hash-1': vqdHash,
        'x-duckai-continuation': 'resubmit-context',
        'x-duckai-consent-purposes': 'user-location,image-generation,web-search',
        'x-duckai-tool-approval': 'web-search',
        'x-duckai-response-id': randomUUID(),
        'x-fe-version': feVersion,
        'x-fe-signals': buildFeSignals(),
        'x-ddg-journey-id': randomHex(32),
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'Sec-GPC': '1',
        Priority: 'u=0',
        ...(cookies ? { Cookie: cookies } : {}),
      },
    })

    captureResponseCookies(chatRes.headers as Record<string, unknown>)

    if (chatRes.status !== 200) {
      const errText = typeof chatRes.data === 'string' ? chatRes.data : JSON.stringify(chatRes.data)
      res.write(`data: ${JSON.stringify({ error: `duck.ai ${chatRes.status}: ${errText?.slice(0, 300) || 'unknown'}` })}\n\n`)
      res.end('data: [DONE]\n\n')
      return
    }

    const rawVqdHeader = (chatRes.headers['x-vqd-hash-1'] || chatRes.headers['X-Vqd-Hash-1'] || '') as string | string[]
    const rawNextVqd = Array.isArray(rawVqdHeader) ? rawVqdHeader[0] : rawVqdHeader
    const body = typeof chatRes.data === 'string' ? chatRes.data : await chatRes.text()

    for (const line of body.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data: ')) continue
      const data = trimmed.slice(6).trim()
      if (data === '[DONE]') break
      if (!data || data.startsWith('[')) continue
      try {
        const parsed = JSON.parse(data) as { role?: string; message?: string }
        if (parsed.role === 'assistant' && parsed.message) {
          res.write(`data: ${JSON.stringify({ message: parsed.message })}\n\n`)
        }
      } catch {}
    }

    if (rawNextVqd) res.write(`data: ${JSON.stringify({ nextVqdRaw: rawNextVqd })}\n\n`)
    res.end('data: [DONE]\n\n')
  } catch (err) {
    if (!res.destroyed) {
      res.write(`data: ${JSON.stringify({ error: err instanceof Error ? err.message : 'goose.ai request failed' })}\n\n`)
      res.end('data: [DONE]\n\n')
    }
  }
}
