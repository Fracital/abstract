import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { applyChatAdminAction, getChatAdminState } from './admin-chat.ts'
import { getAdminLogs } from './admin-log.ts'
import { deskStats } from './desk.ts'
import { filterTelemetrySummary } from './filter-telemetry.ts'
import { recentAlerts, recordAlert } from './waf-alerts.ts'
import { clientIp, limited } from './waf-client.ts'
import { feedStatus } from './waf-lists.ts'

const adminUiDir = new URL('./admin-ui/', import.meta.url)
const bootedAt = Date.now()

function systemDiagnostics() {
  const m = process.memoryUsage()
  const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10
  const native: Record<string, string> = {}
  try {
    for (const line of readFileSync('/proc/self/status', 'utf8').split('\n')) {
      const threads = /^Threads:\s+(\d+)$/.exec(line)
      if (threads) native.Threads = threads[1]
      const mem = /^(VmRSS|VmPeak|VmSize|VmHWM):\s+(\d+)\s*kB$/.exec(line)
      if (mem) native[mem[1]] = `${Math.round((Number(mem[2]) / 1024) * 10) / 10} MB`
    }
  } catch {}
  return {
    uptimeSec: Math.floor((Date.now() - bootedAt) / 1000),
    rssMb: mb(m.rss),
    heapUsedMb: mb(m.heapUsed),
    heapTotalMb: mb(m.heapTotal),
    externalMb: mb(m.external),
    nodeVersion: process.version,
    platform: process.platform,
    native,
  }
}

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
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (req.method !== 'GET' && !(req.method === 'POST' && path === '/admin-action')) {
    res.writeHead(405, { allow: 'GET, POST' }).end()
    return true
  }
  const file = files.get(path)
  if (file && req.method === 'GET') {
    const contents = await readFile(fileURLToPath(new URL(file[0], adminUiDir)))
    res.writeHead(200, { 'content-type': file[1] + '; charset=utf-8' }).end(contents)
    return true
  }
  if (path !== '/alerts' && path !== '/admin-action') { res.writeHead(404).end(); return true }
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
  if (req.method === 'POST' && path === '/admin-action') {
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const c of req.iterator({ destroyOnReturn: false })) {
        size += c.length
        if (size > 8192) { res.writeHead(413).end(); return true }
        chunks.push(c)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      const result = applyChatAdminAction(body)
      res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json' }).end(
        JSON.stringify({ ...result, chatMod: getChatAdminState() }),
      )
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' }).end('{"ok":false,"error":"Invalid JSON"}')
    }
    return true
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    enabled: process.env.WAF_DISABLE !== '1',
    ...feedStatus(),
    alerts: recentAlerts(),
    filters: filterTelemetrySummary(),
    activity: getAdminLogs(200),
    desk: deskStats(),
    chatMod: getChatAdminState(),
    system: systemDiagnostics(),
  }))
  return true
}
