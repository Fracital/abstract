import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { copyProxyAssets, handleWispUpgrade } from './server/proxy.ts'

function proxies(): Plugin {
  return {
    name: 'proxies',
    configResolved(config) {
      copyProxyAssets(config.publicDir)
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
  plugins: [react(), proxies()],
  build: {
    rolldownOptions: {
      input: { main: 'index.html', background: 'background.html' },
    },
  },
})
