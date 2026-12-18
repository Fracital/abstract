import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { normalizeIp } from './waf-lists.ts'
import { memoryStore } from './abhi/store.js'

const limits = memoryStore({ maxKeys: 16_384 })

function trustedPeer(req: IncomingMessage) {
  const peers = (process.env.WAF_TRUSTED_PROXIES || '127.0.0.1,::1').split(',').map(ip => ip.trim())
  return process.env.WAF_TRUST_PROXY === '1' && peers.includes(normalizeIp(req.socket.remoteAddress))
}

export function clientIp(req: IncomingMessage) {
  if (trustedPeer(req)) {
    const header = req.headers['x-forwarded-for']
    const last = typeof header === 'string' && normalizeIp(header.split(',').at(-1))
    if (last && isIP(last)) return last
  }
  return normalizeIp(req.socket.remoteAddress)
}

export function secureRequest(req: IncomingMessage) {
  return ('encrypted' in req.socket && req.socket.encrypted === true) ||
    (trustedPeer(req) && req.headers['x-forwarded-proto'] === 'https')
}

export async function limited(group: string, ip: string, limit: number) {
  return await limits.incr(group + ':' + ip, 60_000) > limit
}
