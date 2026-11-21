// /blox/: the Refract play folder, served byte-for-byte as plain static files
// from the same origin as the page that runs the embed. The entry is the
// explicit file blox.html. The folder carries its own service worker, which
// adds the Document-Isolation-Policy the play page needs; we also send that
// header on blox.html itself for the very first load, before the worker is
// active. Nothing here holds the partner key.
import { createReadStream, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'

export const BLOX_PREFIX = '/blox/'

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

export function createBloxHandler(dir: string) {
  const root = resolve(dir)

  return function handleBlox(request: IncomingMessage, response: ServerResponse, pathname: string): void {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.statusCode = 405
      response.setHeader('Allow', 'GET, HEAD')
      return void response.end('Method not allowed')
    }
    let relative: string
    try {
      relative = decodeURIComponent(pathname.slice(BLOX_PREFIX.length))
    } catch {
      response.statusCode = 404
      return void response.end('Not found')
    }
    if (relative === '' || relative.endsWith('/')) relative = `${relative}blox.html`

    const file = resolve(root, relative)
    if (file !== root && !file.startsWith(root + sep)) {
      response.statusCode = 404
      return void response.end('Not found')
    }
    let info
    try {
      info = statSync(file)
      if (!info.isFile()) throw new Error('not a file')
    } catch {
      response.statusCode = 404
      return void response.end('Not found')
    }

    const ext = extname(file).toLowerCase()
    response.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream')
    // The folder's file names change with every release, so its assets are safe
    // to cache hard; blox.html is the mutable entry and must revalidate.
    if (relative === 'blox.html') {
      response.setHeader('Cache-Control', 'no-cache')
      response.setHeader('Document-Isolation-Policy', 'isolate-and-require-corp')
    } else {
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }
    if (request.method === 'HEAD') return void response.end()
    createReadStream(file).on('error', () => response.destroy()).pipe(response)
  }
}
