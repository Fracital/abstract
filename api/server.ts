import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { attachDynamo, handleDynamo } from './dynamo.ts'
import { handleApiRequest } from './index.ts'
import { serveVendor } from './vendor.ts'
import { wafGate } from './waf.ts'
import { attachWisp } from './wisp.ts'

const PORT = Number(process.env.PORT) || 8080
const DIST = path.join(process.cwd(), 'dist')

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

const server = createServer(async (req, res) => {
  try {
    if (await wafGate(req, res)) return
    if (handleDynamo(req, res)) return
    if (serveVendor(req, res)) return
    if (await handleApiRequest(req, res)) return

    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0])
    const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '')
    let filePath = path.join(DIST, safePath === '/' ? 'index.html' : safePath)

    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = path.join(DIST, 'index.html')
    }

    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not found (run npm run build first)')
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    createReadStream(filePath).pipe(res)
  } catch {
    if (!res.headersSent) res.writeHead(500)
    res.end('Internal server error')
  }
}).listen(PORT, () => {
  console.log(`abstract server listening on http://localhost:${PORT}`)
})
attachWisp(server)
attachDynamo(server)
