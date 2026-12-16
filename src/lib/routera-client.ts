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

type Event = { type: string; delta?: { type?: string; text?: string; stop_reason?: string } }

export async function* streamAiChat(messages: AiTurn[], model: AiModelId, signal: AbortSignal) {
  const response = await fetch('/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: fitAiHistory(messages) }), signal,
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error || 'Abstract AI could not connect.')
  }
  if (!response.body) throw new Error('Abstract AI returned an empty response.')

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  let finished = false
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
        const event = JSON.parse(data) as Event
        if (event.type === 'error') throw new Error('Routera interrupted the response.')
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
          yield { text: event.delta.text }
        }
        if (event.type === 'message_delta' && event.delta?.stop_reason === 'max_tokens') yield { limited: true }
        if (event.type === 'message_stop') finished = true
      }
    }
    if (!finished) throw new Error('The connection to Routera was interrupted.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
