import type { IncomingMessage, ServerResponse } from 'node:http'
import { serveAdmin, adminHost } from './waf-admin.ts'
import { recordAlert } from './waf-alerts.ts'
import { clientIp, limited, secureRequest } from './waf-client.ts'
import { isBadIp, isPrivateIp, startFeeds } from './waf-lists.ts'
import { challengePage } from './waf-pages.ts'
import { hasPass, passFor, passSeconds, seedFor, verifyProof } from './waf-proof.ts'

type Decision = { status: number; reason: string }
const slowDown = (reason: string): Decision => ({ status: 429, reason })

function areaFor(path: string) {
  if (path.startsWith('/__waf/')) return 'Firewall'
  if (path.startsWith('/chat-api/')) return 'Chat'
  if (path.startsWith('/api/')) return 'API'
  if (path.startsWith('/wisp/') || path.startsWith('/dynamo/')) return 'Relay'
  return 'Site'
}

function rejected(res: ServerResponse, decision: Decision, ip: string, area: string) {
  const { status, reason } = decision
  recordAlert(status === 429 ? 'Rate limited' : 'Blocked', reason, ip, area)
  res.setHeader('cache-control', 'no-store')
  if (status === 429) res.setHeader('retry-after', '60')
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: reason }))
  return true
}

function sameOrigin(req: IncomingMessage) {
  try {
    const url = new URL(req.headers.origin || '')
    return url.origin === (secureRequest(req) ? 'https://' : 'http://') + req.headers.host
  } catch { return false }
}

async function networkPolicy(ip: string) {
  startFeeds()
  if (!isPrivateIp(ip) && isBadIp(ip)) return { status: 403, reason: 'Blocked network' }
  return null
}

export async function allowRelay(req: IncomingMessage) {
  if (adminHost(req)) return false
  const ip = clientIp(req)
  if (!sameOrigin(req)) {
    recordAlert('Blocked', 'Relay origin mismatch', ip, 'Relay')
    return false
  }
  if (process.env.WAF_DISABLE === '1') return true
  const decision = await networkPolicy(ip)
  if (decision || !hasPass(req)) {
    recordAlert('Blocked', decision?.reason || 'Browser verification required', ip, 'Relay')
    return false
  }
  if (await limited('relay', ip, 20)) {
    recordAlert('Rate limited', 'Relay connection limit', ip, 'Relay')
    return false
  }
  return true
}

async function verify(req: IncomingMessage, res: ServerResponse, ip: string) {
  if (!sameOrigin(req)) return rejected(res, { status: 403, reason: 'Verification origin mismatch' }, ip, 'Firewall')
  if (await limited('verify', ip, 20)) return rejected(res, slowDown('Verification limit'), ip, 'Firewall')
  let result: boolean | 'busy' = false
  let size = 0
  const chunks: Buffer[] = []
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > 2048) {
        req.resume()
        return rejected(res, { status: 413, reason: 'Verification body too large' }, ip, 'Firewall')
      }
      chunks.push(chunk)
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    result = await verifyProof(req, body?.seed, body?.answers)
  } catch { /* Invalid or incomplete proof. */ }
  if (result === 'busy') return rejected(res, slowDown('Verification capacity'), ip, 'Firewall')
  if (!result) return rejected(res, { status: 403, reason: 'Invalid or expired proof' }, ip, 'Firewall')
  res.writeHead(204, {
    'cache-control': 'no-store',
    'set-cookie': 'abs_clr=' + passFor(req) + '; Path=/; Max-Age=' + passSeconds + '; HttpOnly; SameSite=Lax' + (secureRequest(req) ? '; Secure' : ''),
  }).end()
  return true
}

export async function wafGate(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (await serveAdmin(req, res)) return true
  if (process.env.WAF_DISABLE === '1') return false
  const path = (req.url || '/').split('?')[0]
  const ip = clientIp(req)
  const area = areaFor(path)
  const decision = await networkPolicy(ip)
  if (decision) return rejected(res, decision, ip, area)
  if (await limited('all', ip, 1800)) return rejected(res, slowDown('Request limit'), ip, area)
  if (req.method === 'GET' && (path === '/firewall/pow.js' || path === '/firewall/worker.js')) return false
  if (path === '/__waf/verify' && req.method === 'POST') return verify(req, res, ip)
  if (path.startsWith('/__waf/')) { res.writeHead(404).end(); return true }
  if ((area === 'API' || area === 'Chat') && await limited('api', ip, 240)) return rejected(res, slowDown('API request limit'), ip, area)
  if (req.method === 'POST' && (path === '/chat-api/login' || path === '/chat-api/register') && await limited('auth', ip, 12)) {
    return rejected(res, slowDown('Sign-in request limit'), ip, area)
  }
  if (hasPass(req)) return false
  if ((req.method !== 'GET' && req.method !== 'HEAD') || area !== 'Site' || !req.headers.accept?.includes('text/html')) {
    return rejected(res, { status: 403, reason: 'Browser verification required' }, ip, area)
  }
  if (await limited('challenge', ip, 30)) return rejected(res, slowDown('Challenge limit'), ip, area)
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; worker-src 'self'; connect-src 'self'; base-uri 'none'",
  }).end(req.method === 'HEAD' ? undefined : challengePage(seedFor(req)))
  return true
}
