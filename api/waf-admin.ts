import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { recentAlerts, recordAlert } from './waf-alerts.ts'
import { clientIp, limited } from './waf-client.ts'
import { feedStatus } from './waf-lists.ts'

const adminUiDir = new URL('./admin-ui/', import.meta.url)

function adminOrigin(req: IncomingMessage) {
  if (process.env.WAF_ADMIN_ORIGIN) {
    const url = new URL(process.env.WAF_ADMIN_ORIGIN)
    if (url.protocol !== 'https:') throw new Error('WAF_ADMIN_ORIGIN requires HTTPS')
    return url.origin
  }
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\]|admin\.localhost)(:\d+)?$/i.exec(req.headers.host || '')
  return local ? 'http://admin.localhost' + (local[1] || '') : null
}

export function adminHost(req: IncomingMessage) {
  const origin = adminOrigin(req)
  return !!origin && req.headers.host?.toLowerCase() === new URL(origin).host
}

const files = new Map([
  ['/', ['index.html', 'text/html']], ['/panel.css', ['panel.css', 'text/css']],
  ['/panel.js', ['panel.js', 'text/javascript']],
])

export async function serveAdmin(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url || '/').split('?')[0]
  if (!adminHost(req)) {
    if (path !== '/__waf/admin') return false
    const origin = adminOrigin(req)
    res.writeHead(origin ? 303 : 503, origin ? { location: origin, 'cache-control': 'no-store' } : { 'content-type': 'text/plain' })
    res.end(origin ? undefined : 'Configure WAF_ADMIN_ORIGIN on the server to enable the alerts panel.')
    return true
  }
  res.setHeader('cache-control', 'no-store')
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }).end(); return true }
  const file = files.get(path)
  if (file) {
    const contents = await readFile(fileURLToPath(new URL(file[0], adminUiDir)))
    res.writeHead(200, { 'content-type': file[1] + '; charset=utf-8' }).end(contents)
    return true
  }
  if (path !== '/alerts') { res.writeHead(404).end(); return true }
  const token = process.env.WAF_ADMIN_TOKEN
  if (!token || token.length < 32) { res.writeHead(503).end(); return true }
  const ip = clientIp(req)
  if (await limited('admin', ip, 30)) {
    recordAlert('Rate limited', 'Admin request limit', ip, 'Admin')
    res.writeHead(429, { 'retry-after': '60' }).end()
    return true
  }
  const digest = (s: string) => createHash('sha256').update(s).digest()
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest('Bearer ' + token))) {
    recordAlert('Access denied', 'Invalid admin credentials', ip, 'Admin')
    res.writeHead(401).end()
    return true
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    enabled: process.env.WAF_DISABLE !== '1', ...feedStatus(), alerts: recentAlerts(),
  }))
  return true
}
