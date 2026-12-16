import { createReadStream, existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'

const NM = path.join(process.cwd(), 'node_modules')
export const STOMP_DIR = path.join(NM, '@sysce', 'stomp', 'dist')
export const EPOXY_FILE = path.join(NM, '@mercuryworkshop', 'epoxy-transport', 'dist', 'index.mjs')

const MIME: Record<string, string> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.dat': 'application/octet-stream',
}

function resolveVendor(pathname: string): string | null {
  if (pathname === '/epoxy/index.mjs') return EPOXY_FILE
  if (!pathname.startsWith('/stomp/')) return null
  const rel = path.normalize(decodeURIComponent(pathname.slice('/stomp/'.length)))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.endsWith('.map')) return null
  const file = path.join(STOMP_DIR, rel)
  return file.startsWith(STOMP_DIR) ? file : null
}

/** Serves the powerMouse (STomp) bundle and epoxy transport from node_modules. */
export function serveVendor(req: IncomingMessage, res: ServerResponse): boolean {
  const pathname = (req.url ?? '/').split('?')[0]
  const file = resolveVendor(pathname)
  if (!file || !existsSync(file) || !statSync(file).isFile()) return false
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
    'service-worker-allowed': '/stomp/',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
  return true
}
