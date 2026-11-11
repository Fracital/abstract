import { cpSync } from 'node:fs'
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
Object.assign(wisp.options, {
  allow_udp_streams: false,
  dns_method: 'resolve',
  dns_servers: ['1.1.1.3', '1.0.0.3'],
  dns_result_order: 'ipv4first',
})

export function handleWispUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  if (!request.url?.startsWith('/wisp/')) return false
  wisp.routeRequest(request, socket, head)
  return true
}

const epoxyPath = dirname(createRequire(import.meta.url).resolve('@mercuryworkshop/epoxy-transport'))

const ASSETS = {
  scram: scramjetPath,
  baremux: baremuxPath,
  libcurl: libcurlPath,
  stomp: stompPath,
  epoxy: epoxyPath,
}

export function copyProxyAssets(publicDir: string) {
  for (const [name, source] of Object.entries(ASSETS)) {
    cpSync(source, join(publicDir, name), {
      recursive: true,
      filter: (file) => !/(\.map|\.d\.ts|[\\/]types)$/.test(file),
    })
  }
}
