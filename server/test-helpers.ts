// Test-only helpers: run a handler on an ephemeral loopback server and talk to it
// with a cookie-carrying client. Nothing here touches the network beyond 127.0.0.1.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

process.env.CHAT_GEO = 'off'

export async function serve(handler: (request: IncomingMessage, response: ServerResponse) => unknown) {
  const server = createServer((request, response) => {
    Promise.resolve(handler(request, response)).catch((reason) => {
      if (!response.headersSent) response.writeHead(500)
      response.end(String(reason))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()) }),
  }
}

export function client(base: string, realFetch: typeof fetch) {
  let cookie = ''
  return {
    async call(method: string, path: string, body?: unknown) {
      const response = await realFetch(`${base}${path}`, {
        method,
        headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const set = response.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]
      const text = await response.text()
      let json: any = null
      try { json = JSON.parse(text) } catch {}
      return { status: response.status, json }
    },
  }
}
