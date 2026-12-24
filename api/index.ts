import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleChat } from './chat.ts'
import { handleDesk } from './desk.ts'
import { handleFilterTelemetry } from './filter-telemetry.ts'
import { handleMusic } from './music.ts'
import { sendRobloxCovers, sendRobloxLauncher } from './roblox.ts'
import { handleVqd } from './vqd.ts'

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = (req.url ?? '/').split('?')[0]

  if (pathname === '/api/health' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({
      ok: true,
      engine: 'node',
      uptimeSec: Math.round(process.uptime()),
      apis: ['health', 'telemetry/filters', 'desk', 'vqd', 'chat', 'music', 'roblox', 'dynamo'],
    }))
    return true
  }

  if (pathname.startsWith('/api/desk/')) {
    await handleDesk(req, res)
    return true
  }

  if (pathname === '/api/telemetry/filters' && req.method === 'POST') {
    await handleFilterTelemetry(req, res)
    return true
  }

  if (pathname === '/api/vqd' && req.method === 'GET') {
    await handleVqd(req, res)
    return true
  }

  if (pathname === '/api/chat' && req.method === 'POST') {
    await handleChat(req, res)
    return true
  }

  if (pathname.startsWith('/api/music/')) {
    await handleMusic(req, res)
    return true
  }

  if (req.method === 'GET' && pathname === '/api/roblox') {
    sendRobloxLauncher(res)
    return true
  }

  if (req.method === 'GET' && pathname === '/api/roblox/covers') {
    await sendRobloxCovers(res)
    return true
  }

  return false
}
