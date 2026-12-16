import { randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { captureResponseCookies, ensureSession, getCookieString, getCycleTLS } from './cycleclient.ts'
import { getFeVersion } from './fe-version.ts'

function randomHex(len: number): string {
  return randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len)
}

function buildFeSignals(): string {
  const signals = {
    start: Date.now(),
    events: [
      { name: 'startNewChat_free', delta: 30 + Math.floor(Math.random() * 50) },
      { name: 'action', delta: 500 + Math.floor(Math.random() * 500), trusted: true },
    ],
    end: 1000 + Math.floor(Math.random() * 2000),
  }
  return Buffer.from(JSON.stringify(signals)).toString('base64')
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

function sendSseError(res: ServerResponse, message: string) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.write(`data: ${JSON.stringify({ error: message })}\n\ndata: [DONE]\n\n`)
  res.end()
}

export async function handleChat(req: IncomingMessage, res: ServerResponse) {
  try {
    const payload = await readJsonBody(req)
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    const model = typeof payload.model === 'string' && payload.model ? payload.model : 'gpt-6-luna'
    const vqdHash = typeof payload.vqdHash === 'string' ? payload.vqdHash : ''
    const webSearch = payload.webSearch !== false
    const reasoning = payload.reasoning === true

    if (!vqdHash) {
      sendSseError(res, 'Missing VQD hash')
      return
    }

    await ensureSession()
    const feVersion = await getFeVersion()
    const client = await getCycleTLS()
    const cookies = getCookieString()

    const duckMessages = messages.map((m: { role?: string; content?: string }) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content:
        m.role === 'assistant'
          ? String(m.content ?? '')
          : [{ type: 'text', text: String(m.content ?? '') }],
    }))

    const requestBody = JSON.stringify({
      model,
      messages: duckMessages,
      canUseTools: webSearch,
      reasoningEffort: reasoning ? 'medium' : 'none',
      canUseApproxLocation: null,
      canDelegateImageGeneration: null,
      replySuggestionsVersion: 1,
      canShowGreeting: false,
    })

    const requestHeaders: Record<string, string> = {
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
      ...(webSearch ? { 'x-duckai-tool-approval': 'web-search' } : {}),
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
    }

    const chatRes = await client.post('https://duckduckgo.com/duckchat/v1/chat', {
      body: requestBody,
      timeout: 60_000,
      headers: requestHeaders,
    })

    captureResponseCookies(chatRes.headers)

    if (chatRes.status !== 200) {
      const errText = typeof chatRes.data === 'string' ? chatRes.data : JSON.stringify(chatRes.data)
      sendSseError(res, `duck.ai ${chatRes.status}: ${errText?.slice(0, 300) || 'unknown'}`)
      return
    }

    const rawVqdHeader = chatRes.headers['x-vqd-hash-1'] || chatRes.headers['X-Vqd-Hash-1'] || ''
    const rawNextVqd = Array.isArray(rawVqdHeader) ? rawVqdHeader[0] : rawVqdHeader
    const body = typeof chatRes.data === 'string' ? chatRes.data : await chatRes.text()

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })

    for (const line of body.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || !trimmed.startsWith('data: ')) continue
      const data = trimmed.slice(6).trim()
      if (data === '[DONE]') break
      if (data.startsWith('[') || !data) continue
      try {
        const parsed = JSON.parse(data) as { role?: string; message?: string }
        if (parsed.role === 'assistant' && parsed.message) {
          res.write(`data: ${JSON.stringify({ message: parsed.message })}\n\n`)
        }
      } catch {}
    }

    if (rawNextVqd) {
      res.write(`data: ${JSON.stringify({ nextVqdRaw: rawNextVqd })}\n\n`)
    }
    res.write('data: [DONE]\n\n')
    res.end()
  } catch (err) {
    sendSseError(res, `Failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}
