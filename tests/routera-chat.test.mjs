import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { handleChat } from '../api/chat.ts'
import { fitAiHistory, streamAiChat } from '../src/lib/routera-client.ts'
import { AI_MODELS } from '../src/lib/ai-config.ts'

const nativeFetch = globalThis.fetch
const user = (content) => ({ role: 'user', content })

test('only available models are routed and GPT output stops at the cap even if Routera overruns it', async (t) => {
  const server = createServer(handleChat).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const endpoint = `http://127.0.0.1:${server.address().port}/api/chat`
  const priorKey = process.env.ROUTERA_API_KEY
  const priorLocalKey = process.env.ai_key
  t.after(() => {
    if (priorKey === undefined) delete process.env.ROUTERA_API_KEY
    else process.env.ROUTERA_API_KEY = priorKey
    if (priorLocalKey === undefined) delete process.env.ai_key
    else process.env.ai_key = priorLocalKey
  })
  delete process.env.ROUTERA_API_KEY
  process.env.ai_key = 'test-key'
  const upstreamRequests = []
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url === '/api/chat') return nativeFetch(endpoint, init)
    const { pathname } = new URL(url)
    upstreamRequests.push({ pathname, payload: JSON.parse(init.body) })
    assert.equal(init.headers.authorization, 'Bearer test-key')
    if (pathname === '/v1/chat/completions') {
      const chunk = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
      return new Response(`${chunk(' word'.repeat(300))}${chunk(' word'.repeat(400))}data: [DONE]\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      })
    }
    assert.equal(pathname, '/v1/messages')
    const events = [
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
      { type: 'message_stop' },
    ]
    const encoder = new TextEncoder()
    const stream = new ReadableStream({ start(controller) {
      for (const event of events) {
        const frame = `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`
        controller.enqueue(encoder.encode(frame.slice(0, 17)))
        controller.enqueue(encoder.encode(frame.slice(17)))
      }
      controller.close()
    } })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  })
  const post = (body) => nativeFetch(endpoint, { method: 'POST', body: JSON.stringify(body) })
  const oversized = await post({ messages: [user('🌊'.repeat(6100))] })
  assert.equal(oversized.status, 400)
  assert.equal(upstreamRequests.length, 0)
  const rejected = await post({ messages: [user('Hi')], model: 'different-model' })
  assert.equal(rejected.status, 400)
  await rejected.text()
  assert.equal(upstreamRequests.length, 0)
  const request = await post({ messages: [user('Hi')], max_tokens: 5000, stream: false })
  await request.text()
  assert.deepEqual(upstreamRequests[0].payload, { model: 'anthropic/claude-haiku-4.5', max_tokens: 512, stream: true, messages: [user('Hi')] })
  const events = []
  for await (const event of streamAiChat([user('Hi')], 'anthropic/claude-haiku-4.5', new AbortController().signal)) events.push(event)
  assert.deepEqual(events, [{ text: 'Hello' }, { limited: true }])
  for (const { id } of AI_MODELS.filter((model) => model.protocol === 'openai')) {
    const gptEvents = []
    for await (const event of streamAiChat([user('Hi')], id, new AbortController().signal)) gptEvents.push(event)
    assert.equal(gptEvents.map((event) => event.text ?? '').join(''), ' word'.repeat(512))
    assert.deepEqual(gptEvents.at(-1), { limited: true })
    assert.deepEqual(upstreamRequests.at(-1), {
      pathname: '/v1/chat/completions',
      payload: { model: id, max_completion_tokens: 512, stream: true, messages: [user('Hi')] },
    })
  }
  delete process.env.ai_key
  const missing = await post({ messages: [user('Hi')] })
  assert.equal(missing.status, 503)
  assert.match((await missing.json()).error, /ROUTERA_API_KEY/)
  assert.equal(upstreamRequests.length, 6)
})

test('older turns are dropped without starting the request on an assistant turn', () => {
  assert.deepEqual(fitAiHistory([user('🌊'.repeat(6000)), { role: 'assistant', content: 'old' }, user('new')]), [user('new')])
})
