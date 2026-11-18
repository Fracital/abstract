import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'

// Same-origin proxy for game files so clients never contact the (often blocked)
// game CDNs directly. URL form: /api/gm/<host>/<path...> -> https://<host>/<path>.
// Locked to the gmshelf repos to prevent it being used as an open proxy (SSRF).
const ALLOWED: { host: string; prefix: string }[] = [
  { host: 'raw.githubusercontent.com', prefix: '/gmshelf/' },
  { host: 'rawcdn.githack.com', prefix: '/gmshelf/' },
]

const PREFIX = '/api/gm/'

export async function handleGameProxy(request: IncomingMessage, response: ServerResponse) {
  const send = (status: number, body: string) => {
    response.statusCode = status
    response.setHeader('content-type', 'text/plain')
    response.end(body)
  }
  if (request.method !== 'GET') return send(405, 'method not allowed')

  const rest = (request.url ?? '').slice(PREFIX.length)
  if (!rest) return send(400, 'missing target')

  let target: URL
  try {
    target = new URL('https://' + rest)
  } catch {
    return send(400, 'bad target')
  }
  const allowed = ALLOWED.some((entry) => target.hostname === entry.host && target.pathname.startsWith(entry.prefix))
  if (!allowed) return send(403, 'forbidden')

  try {
    const upstream = await fetch(target.href, { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
    response.statusCode = upstream.status
    const type = upstream.headers.get('content-type')
    if (type) response.setHeader('content-type', type)
    const length = upstream.headers.get('content-length')
    if (length) response.setHeader('content-length', length)
    response.setHeader('cache-control', 'public, max-age=3600')
    response.setHeader('access-control-allow-origin', '*')
    if (!upstream.body) return response.end()
    Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0])
      .on('error', () => response.destroy())
      .pipe(response)
  } catch (reason) {
    if (!response.headersSent) send(502, reason instanceof Error ? reason.message : 'proxy error')
    else response.destroy()
  }
}
