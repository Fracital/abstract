import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { dynamo, type DynamoServer } from 'dynamo-proxy'
import { allowRelay } from './waf.ts'

export const DYNAMO_BASE = '/dynamo/'

let instance: DynamoServer | null = null
const attached = new WeakSet<object>()

function getDynamo(): DynamoServer {
  if (!instance) {
    const turnEnabled = process.env.DYNAMO_TURN === '1'
    instance = dynamo({
      base: DYNAMO_BASE,
      allowPrivate: false,
      turn: turnEnabled
        ? {
            port: Number(process.env.DYNAMO_TURN_PORT) || 3478,
            externalIp: process.env.DYNAMO_TURN_IP || undefined,
          }
        : false,
    })
  }
  return instance
}

/** Handles HTTP requests under `/dynamo/` (host API, service worker, relay). */
export function handleDynamo(req: IncomingMessage, res: ServerResponse): boolean {
  if (!(req.url ?? '').startsWith(DYNAMO_BASE)) return false
  return getDynamo().handle(req, res)
}

/** Routes `/dynamo/` WebSocket upgrades (conduit Wisp, mux relay, page WS) behind WAF checks. */
export function attachDynamo(httpServer: {
  on: (ev: 'upgrade', fn: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) => unknown
}) {
  if (attached.has(httpServer)) return
  attached.add(httpServer)
  const dy = getDynamo()
  httpServer.on('upgrade', (req, socket, head) => {
    if (!(req.url ?? '').startsWith(DYNAMO_BASE)) return
    socket.pause()
    void allowRelay(req)
      .then((allowed) => {
        if (!allowed || socket.destroyed) {
          socket.destroy()
          return
        }
        if (!dy.upgrade(req, socket, head)) {
          socket.destroy()
          return
        }
        socket.resume()
      })
      .catch(() => socket.destroy())
  })
}
