import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'

function scramjet(): Plugin {
  let publicDir = ''
  return {
    name: 'scramjet',
    configResolved(config) {
      publicDir = config.publicDir
    },
    buildStart() {
      copyProxyAssets(publicDir)
    },
    configureServer(server) {
      server.httpServer?.on('upgrade', handleWispUpgrade)
    },
    configurePreviewServer(server) {
      server.httpServer.on('upgrade', handleWispUpgrade)
    },
  }
}

export default defineConfig({
  plugins: [react(), scramjet()],
  build: {
    rolldownOptions: {
      input: { main: 'index.html', background: 'background.html' },
    },
  },
})
