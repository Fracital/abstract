import { AI_MAX_CONTEXT_BYTES, AI_MAX_MESSAGES, aiByteLength, type AiModelId, type AiTurn } from './ai-config.ts'

export type AiMessage = AiTurn & { id: string; model?: string; limited?: boolean; createdAt: number }
export type AiConversation = { id: string; title: string; messages: AiMessage[]; createdAt: number; updatedAt: number }

export function fitAiHistory(turns: AiTurn[]): AiTurn[] {
  let bytes = 0
  let start = turns.length
  while (start > 0 && turns.length - start < AI_MAX_MESSAGES) {
    bytes += aiByteLength(turns[start - 1].content)
    if (bytes > AI_MAX_CONTEXT_BYTES) break
    start -= 1
  }
  if (turns[start]?.role === 'assistant') start += 1
  return turns.slice(start)
}

let currentVqdHash: string | null = null
let cachedFeVersion: string | null = null
let cachedUa: string | null = null

async function sha256Base64(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
}

async function solveChallenge(challengeB64: string, feVersion: string, ua: string): Promise<string> {
  const challengeJs = atob(challengeB64)
  const result = await new Function(`return (async () => { const __r = await (${challengeJs}); return __r; })()`)()
  result.client_hashes[0] = ua
  result.client_hashes = await Promise.all(result.client_hashes.map((h: string) => sha256Base64(h)))
  result.meta.origin = 'https://duckduckgo.com'
  result.meta.stack = feVersion
  result.meta.duration = 5 + Math.floor(Math.random() * 35)
  return btoa(JSON.stringify(result))
}

async function getVqdHash(signal: AbortSignal): Promise<string> {
  if (currentVqdHash) {
    const h = currentVqdHash
    currentVqdHash = null
    return h
  }
  const res = await fetch('/api/vqd', { signal })
  if (!res.ok) throw new Error('Failed to fetch browser challenge.')
  const { challengeB64, feVersion, ua } = await res.json() as { challengeB64?: string; feVersion: string; ua: string }
  if (!challengeB64) throw new Error('No browser challenge received.')
  cachedFeVersion = feVersion
  cachedUa = ua
  return solveChallenge(challengeB64, feVersion, ua)
}

/** Streams responses from Abstract's goose.ai backend (`/api/vqd` + `/api/chat`). */
export async function* streamAiChat(
  messages: AiTurn[],
  model: AiModelId,
  signal: AbortSignal,
): AsyncGenerator<{ text?: string; limited?: boolean }> {
  const vqdHash = await getVqdHash(signal)
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: fitAiHistory(messages), vqdHash }),
    signal,
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error || 'Abstract AI could not connect.')
  }
  if (!response.body) throw new Error('Abstract AI returned an empty response.')

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += value
      let newline: number
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        const event = JSON.parse(data) as { error?: string; message?: string; nextVqdRaw?: string }
        if (event.error) throw new Error(event.error)
        if (event.message) yield { text: event.message }
        if (event.nextVqdRaw && cachedFeVersion && cachedUa) {
          currentVqdHash = await solveChallenge(event.nextVqdRaw, cachedFeVersion, cachedUa).catch(() => null)
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
