import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { handleApiRequest } from './api/index'
import { serveVendor, EPOXY_FILE, STOMP_DIR } from './api/vendor'
import { wafGate } from './api/waf'
import { attachWisp } from './api/wisp'

function copyDir(src: string, dest: string) {
  mkdirSync(dest, { recursive: true })
  for (const name of readdirSync(src)) {
    if (name.endsWith('.map') || name === 'types') continue
    const from = path.join(src, name)
    if (statSync(from).isDirectory()) copyDir(from, path.join(dest, name))
    else cpSync(from, path.join(dest, name))
  }
}

function apiMiddleware(): Plugin {
  const install = (server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void }; httpServer?: any }) => {
    if (server.httpServer) attachWisp(server.httpServer)
    server.middlewares.use((req, res, next) => {
      void wafGate(req, res).then((blocked) => {
        if (!blocked) next()
      }).catch(() => { if (!res.headersSent) res.writeHead(503); res.end() })
    })
    server.middlewares.use((req, res, next) => {
      if (serveVendor(req, res)) return
      next()
    })
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next()
      void handleApiRequest(req, res).then((handled) => {
        if (!handled) next()
      })
    })
  }
  return {
    name: 'abstract-api',
    configureServer: install,
    configurePreviewServer: install,
    closeBundle() {
      // Ship the proxy bundle with the build so the VPS only needs dist/
      if (existsSync(STOMP_DIR)) copyDir(STOMP_DIR, path.join('dist', 'stomp'))
      if (existsSync(EPOXY_FILE)) {
        mkdirSync(path.join('dist', 'epoxy'), { recursive: true })
        cpSync(EPOXY_FILE, path.join('dist', 'epoxy', 'index.mjs'))
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['ROUTERA_', 'ai_', 'WEBBLOX_URL', 'MUSIC_LIBRARY_DIR', 'WAF_'])
  for (const [key, value] of Object.entries(env)) if (key.startsWith('WAF_')) process.env[key] ??= value
  process.env.ROUTERA_API_KEY ??= env.ROUTERA_API_KEY ?? ''
  process.env.ai_key ??= env.ai_key ?? ''
  process.env.WEBBLOX_URL ??= env.WEBBLOX_URL ?? ''
  process.env.MUSIC_LIBRARY_DIR ??= env.MUSIC_LIBRARY_DIR ?? ''
  // Keep server credentials private, including older names that start with VITE_.
  const chatProxy = { '/chat-api': { target: 'http://127.0.0.1:8091', timeout: 0 } }
  return { envPrefix: 'PUBLIC_', plugins: [react(), apiMiddleware()], server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.waf/**', '**/alerts.sqlite*'] }, proxy: chatProxy }, preview: { proxy: chatProxy } }
})
