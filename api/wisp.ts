import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { server as wisp } from '@mercuryworkshop/wisp-js/server'
import { allowRelay } from './waf.ts'

wisp.options.allow_private_ips = false
wisp.options.allow_loopback_ips = false
wisp.options.dns_method = 'resolve'
wisp.options.dns_servers = ['1.1.1.3', '1.0.0.3']
wisp.options.dns_result_order = 'ipv4first'

const attached = new WeakSet<object>()

/** Routes `/wisp/` WebSocket upgrades to the Wisp relay that powers powerMouse. */
export function attachWisp(httpServer: { on: (ev: 'upgrade', fn: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) => unknown }) {
  if (attached.has(httpServer)) return
  attached.add(httpServer)
  httpServer.on('upgrade', (req, socket, head) => {
    if (!(req.url ?? '').startsWith('/wisp/')) return
    socket.pause()
    void allowRelay(req).then(allowed => {
      if (!allowed || socket.destroyed) { socket.destroy(); return }
      wisp.routeRequest(req, socket, head)
      socket.resume()
    }).catch(() => socket.destroy())
  })
}
