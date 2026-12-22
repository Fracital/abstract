import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { attachDynamo, handleDynamo } from './api/dynamo'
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
    if (server.httpServer) {
      attachWisp(server.httpServer)
      attachDynamo(server.httpServer)
    }
    server.middlewares.use((req, res, next) => {
      void wafGate(req, res).then((blocked) => {
        if (!blocked) next()
      }).catch(() => { if (!res.headersSent) res.writeHead(503); res.end() })
    })
    server.middlewares.use((req, res, next) => {
      if (handleDynamo(req, res)) return
      next()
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
      // Ship the proxy bundles with the build so the Rust/Node server only needs dist/
      if (existsSync(STOMP_DIR)) copyDir(STOMP_DIR, path.join('dist', 'stomp'))
      const dynamoDist = path.join(process.cwd(), 'node_modules', 'dynamo-proxy', 'dist')
      if (existsSync(dynamoDist)) copyDir(dynamoDist, path.join('dist', 'dynamo'))
      if (existsSync(EPOXY_FILE)) {
        mkdirSync(path.join('dist', 'epoxy'), { recursive: true })
        cpSync(EPOXY_FILE, path.join('dist', 'epoxy', 'index.mjs'))
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), [
    'ROUTERA_',
    'ai_',
    'WEBBLOX_URL',
    'MUSIC_',
    'TIDAL_',
    'MONOCHROME_',
    'SOUNDCLOUD_',
    'DYNAMO_',
    'WAF_',
  ])
  for (const [key, value] of Object.entries(env)) process.env[key] ??= value
  // Keep server credentials private, including older names that start with VITE_.
  const chatProxy = { '/chat-api': { target: 'http://127.0.0.1:8091', timeout: 0 } }
  return {
    envPrefix: 'PUBLIC_',
    plugins: [react(), apiMiddleware()],
    build: {
      target: 'es2022',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom'],
          },
        },
      },
    },
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.waf/**', '**/alerts.sqlite*'] }, proxy: chatProxy },
    preview: { proxy: chatProxy },
  }
})
