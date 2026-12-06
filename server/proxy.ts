import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { baremuxPath } from '@mercuryworkshop/bare-mux/node'
import { libcurlPath } from '@mercuryworkshop/libcurl-transport'
import { scramjetPath } from '@mercuryworkshop/scramjet/path'
import { logging, server as wisp } from '@mercuryworkshop/wisp-js/server'
import { stompPath } from '@sysce/stomp/path'

logging.set_level(logging.WARN)
let wispEnabled = true
let activeWispConnections = 0
let totalWispConnections = 0
const wispSockets = new Set<Duplex>()
Object.assign(wisp.options, {
  allow_udp_streams: false,
  dns_method: 'resolve',
  dns_servers: ['1.1.1.3', '1.0.0.3'],
  dns_result_order: 'ipv4first',
})

export function handleWispUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  // /api/ws/ is the primary relay path; keep /wisp/ and /fairs/ for compatibility.
  if (!(request.url?.startsWith('/api/ws/') || request.url?.startsWith('/wisp/') || request.url?.startsWith('/fairs/'))) return false
  if (!wispEnabled) {
    socket.destroy()
    return true
  }
  activeWispConnections++
  totalWispConnections++
  wispSockets.add(socket)
  socket.once('close', () => {
    activeWispConnections = Math.max(0, activeWispConnections - 1)
    wispSockets.delete(socket)
  })
  wisp.routeRequest(request, socket, head)
  return true
}

export function wispStatus() {
  return {
    enabled: wispEnabled,
    activeConnections: activeWispConnections,
    totalConnections: totalWispConnections,
    allowUdpStreams: false,
    dnsMethod: 'resolve',
    dnsServers: ['1.1.1.3', '1.0.0.3'],
  }
}

export function setWispEnabled(enabled: boolean) {
  wispEnabled = enabled
  return wispStatus()
}

const require = createRequire(import.meta.url)
const epoxyPath = dirname(require.resolve('@mercuryworkshop/epoxy-transport'))
const controllerPath = dirname(require.resolve('@mercuryworkshop/scramjet-controller'))

const LEGACY_ASSETS = ['scram', 'controller', 'baremux', 'libcurl', 'stomp', 'epoxy']

const DIR_ASSETS: Record<string, string> = {
  messaging: stompPath,
  utils: baremuxPath,
  'network/core': epoxyPath,
  'network/http': libcurlPath,
}

const FILE_ASSETS: [string, string][] = [
  [join(scramjetPath, 'scramjet.js'), 'core/engine.js'],
  [join(scramjetPath, 'scramjet.wasm'), 'core/engine.wasm'],
  [join(controllerPath, 'controller.api.js'), 'api/handler.js'],
  [join(controllerPath, 'controller.sw.js'), 'api/worker.js'],
  [join(controllerPath, 'controller.inject.js'), 'api/inject.js'],
]

export function copyProxyAssets(publicDir: string) {
  for (const legacy of LEGACY_ASSETS) {
    rmSync(join(publicDir, legacy), { recursive: true, force: true })
  }
  for (const dir of ['core', 'api', 'network']) {
    rmSync(join(publicDir, dir), { recursive: true, force: true })
  }
  for (const [name, source] of Object.entries(DIR_ASSETS)) {
    const dest = join(publicDir, name)
    rmSync(dest, { recursive: true, force: true })
    cpSync(source, dest, {
      recursive: true,
      filter: (file) => !/(\.map|\.d\.ts|[\\/]types|[\\/]temp-types-build)$/.test(file),
    })
  }
  for (const [source, target] of FILE_ASSETS) {
    const dest = join(publicDir, target)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(source, dest)
  }
}
