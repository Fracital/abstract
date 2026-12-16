import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleChat } from './chat.ts'
import { handleMusic } from './music.ts'

export async function handleApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const pathname = (req.url ?? '/').split('?')[0]

  if (pathname === '/api/chat' && req.method === 'POST') {
    await handleChat(req, res)
    return true
  }

  if (pathname.startsWith('/api/music/')) {
    await handleMusic(req, res)
    return true
  }

  return false
}
