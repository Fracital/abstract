import { Tiktoken } from 'js-tiktoken/lite'
import ranks from 'js-tiktoken/ranks/o200k_base'
import { AI_MAX_OUTPUT_TOKENS } from '../src/lib/ai-config.ts'

let tokenizer: Tiktoken | undefined
const tokenCount = (text: string) => (tokenizer ??= new Tiktoken(ranks)).encode(text, [], []).length
const frame = (event: object) => `data: ${JSON.stringify(event)}\n\n`

function fitDelta(prefix: string, delta: string) {
  if (tokenCount(prefix + delta) <= AI_MAX_OUTPUT_TOKENS) return { text: delta, limited: false }
  const chars = Array.from(delta)
  let low = 0
  let high = chars.length
  while (low + 1 < high) {
    const mid = (low + high) >>> 1
    if (tokenCount(prefix + chars.slice(0, mid).join('')) <= AI_MAX_OUTPUT_TOKENS) low = mid
    else high = mid
  }
  return { text: chars.slice(0, low).join(''), limited: true }
}

type OpenAiChunk = { error?: unknown; choices?: { delta?: { content?: string }; finish_reason?: string }[] }

/** Convert Routera's OpenAI stream to the events Abstract already consumes. */
export async function* limitOpenAiStream(body: ReadableStream<Uint8Array>) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  let text = ''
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
        if (!data) continue
        if (data === '[DONE]') {
          yield frame({ type: 'message_stop' })
          return
        }
        const chunk = JSON.parse(data) as OpenAiChunk
        if (chunk.error) {
          yield frame({ type: 'error' })
          return
        }
        const choice = chunk.choices?.[0]
        if (typeof choice?.delta?.content === 'string' && choice.delta.content) {
          const delta = fitDelta(text, choice.delta.content)
          if (delta.text) {
            text += delta.text
            yield frame({ type: 'content_block_delta', delta: { type: 'text_delta', text: delta.text } })
          }
          if (delta.limited) {
            yield frame({ type: 'message_delta', delta: { stop_reason: 'max_tokens' } })
            yield frame({ type: 'message_stop' })
            return
          }
        }
        if (choice?.finish_reason) {
          finished = true
          if (choice.finish_reason === 'length') yield frame({ type: 'message_delta', delta: { stop_reason: 'max_tokens' } })
        }
      }
    }
    if (finished) yield frame({ type: 'message_stop' })
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
