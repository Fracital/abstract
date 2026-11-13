import net from 'node:net'
import { Resolver } from 'node:dns/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { server as wisp } from '@mercuryworkshop/wisp-js/server'

// The abs server's Mullvad wisp endpoint (/mwisp?loc=<city>). Each browsing
// stream is dialled through a Mullvad SOCKS5 relay, so traffic egresses from
// Mullvad, never the VPS IP. A chosen city connects straight to that city's
// relay (resolved via Mullvad's in-tunnel DNS); no city falls back to the local
// pool. The production pool is never touched.

const POOL_HOST = process.env.MULLVAD_SOCKS_HOST || '127.0.0.1'
const POOL_PORT = Number(process.env.MULLVAD_SOCKS_PORT) || 1080
const MULLVAD_DNS = process.env.MULLVAD_DNS || '100.64.0.3'
const RELAYS_URL = 'https://api.mullvad.net/www/relays/wireguard/'

type Relay = { socks: string; port: number }
type Location = { code: string; country: string; city: string }

const resolver = new Resolver()
resolver.setServers([MULLVAD_DNS])

// --- relay directory (cached) ----------------------------------------------
type Directory = { at: number; byCity: Map<string, Relay[]>; locations: Location[] }
let directory: Directory | null = null
let pending: Promise<Directory> | null = null

async function loadDirectory() {
  const response = await fetch(RELAYS_URL, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`relay directory: ${response.status}`)
  const relays: unknown = await response.json()
  const byCity = new Map<string, Relay[]>()
  const locations = new Map<string, Location>()
  if (Array.isArray(relays)) {
    for (const relay of relays) {
      if (!relay || typeof relay !== 'object') continue
      const r = relay as Record<string, unknown>
      if (r.active !== true || typeof r.socks_name !== 'string' || typeof r.city_code !== 'string') continue
      const list = byCity.get(r.city_code) ?? []
      list.push({ socks: r.socks_name, port: typeof r.socks_port === 'number' ? r.socks_port : 1080 })
      byCity.set(r.city_code, list)
      if (!locations.has(r.city_code)) {
        locations.set(r.city_code, {
          code: r.city_code,
          country: typeof r.country_name === 'string' ? r.country_name : '',
          city: typeof r.city_name === 'string' ? r.city_name : r.city_code,
        })
      }
    }
  }
  return {
    at: Date.now(),
    byCity,
    locations: [...locations.values()].sort((a, b) => a.country.localeCompare(b.country) || a.city.localeCompare(b.city)),
  }
}

function getDirectory() {
  if (directory && Date.now() - directory.at < 6 * 3600_000) return Promise.resolve(directory)
  pending ??= loadDirectory().then((fresh) => {
    directory = fresh
    pending = null
    return fresh
  })
  return pending
}

// --- in-tunnel DNS resolution (cached) -------------------------------------
const resolved = new Map<string, { at: number; ip: string }>()
async function resolveRelay(socksName: string): Promise<string> {
  const hit = resolved.get(socksName)
  if (hit && Date.now() - hit.at < 300_000) return hit.ip
  const addresses = await resolver.resolve4(socksName)
  const ip = addresses.find((address) => address.startsWith('10.')) ?? addresses[0]
  if (!ip) throw new Error(`no address for ${socksName}`)
  resolved.set(socksName, { at: Date.now(), ip })
  return ip
}

/** The SOCKS5 server to dial for a given location: a city's relay, or the pool. */
async function socksTarget(loc: string): Promise<{ host: string; port: number }> {
  if (!loc) return { host: POOL_HOST, port: POOL_PORT }
  const { byCity } = await getDirectory()
  const relays = byCity.get(loc)
  if (!relays || relays.length === 0) return { host: POOL_HOST, port: POOL_PORT }
  const relay = relays[Math.floor(Math.random() * relays.length)]
  return { host: await resolveRelay(relay.socks), port: relay.port }
}

/** A tiny async byte queue. get() resolves to the next chunk, or null once closed. */
class ByteQueue {
  private items: Uint8Array[] = []
  private waiters: ((value: Uint8Array | null) => void)[] = []
  private closed = false
  put(data: Uint8Array) {
    const waiter = this.waiters.shift()
    if (waiter) waiter(data)
    else this.items.push(data)
  }
  get(): Promise<Uint8Array | null> {
    const next = this.items.shift()
    if (next) return Promise.resolve(next)
    if (this.closed) return Promise.resolve(null)
    return new Promise((resolve) => this.waiters.push(resolve))
  }
  close() {
    this.closed = true
    while (this.waiters.length) this.waiters.shift()!(null)
  }
}

function ipv6ToBytes(ip: string): Buffer {
  const [head, tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  const parts = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right]
  const out = Buffer.alloc(16)
  parts.slice(0, 8).forEach((part, i) => out.writeUInt16BE(parseInt(part || '0', 16), i * 2))
  return out
}

/** A wisp TCPSocket whose streams egress via a Mullvad SOCKS5 relay at `loc`. */
function mullvadSocketClass(loc: string) {
  return class MullvadSocket {
    socket: net.Socket | null = null
    hostname: string
    port: number
    private queue = new ByteQueue()
    private paused = false
    constructor(hostname: string, port: number) {
      this.hostname = hostname
      this.port = port
    }

    async connect(_ipOverride: string | null = null): Promise<void> {
      // Dial with the hostname (socks5h) so the relay resolves it: Mullvad's SOCKS
      // refuses raw IP literals, and this keeps DNS off the VPS.
      const dest = this.hostname
      const target = await socksTarget(loc)
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect(target.port, target.host)
        this.socket = socket
        socket.setNoDelay(true)

        let phase: 'greeting' | 'reply' | 'open' = 'greeting'
        let buffer = Buffer.alloc(0)
        let settled = false
        const fail = (reason: string) => {
          if (settled) return
          settled = true
          socket.destroy()
          reject(new Error(reason))
        }
        socket.once('error', () => fail('mullvad socks: connection error'))
        socket.on('connect', () => socket.write(Buffer.from([0x05, 0x01, 0x00])))

        const sendConnectRequest = () => {
          const portBuf = Buffer.alloc(2)
          portBuf.writeUInt16BE(this.port)
          const version = net.isIP(dest)
          let addr: Buffer
          if (version === 4) addr = Buffer.concat([Buffer.from([0x01]), Buffer.from(dest.split('.').map(Number))])
          else if (version === 6) addr = Buffer.concat([Buffer.from([0x04]), ipv6ToBytes(dest)])
          else {
            const name = Buffer.from(dest)
            addr = Buffer.concat([Buffer.from([0x03, name.length]), name])
          }
          socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addr, portBuf]))
          phase = 'reply'
        }

        const onData = (chunk: Buffer) => {
          buffer = Buffer.concat([buffer, chunk])
          if (phase === 'greeting') {
            if (buffer.length < 2) return
            if (buffer[1] !== 0x00) return fail('mullvad socks: no-auth refused')
            buffer = buffer.subarray(2)
            sendConnectRequest()
          }
          if (phase === 'reply') {
            if (buffer.length < 4) return
            const rep = buffer[1]
            const atyp = buffer[3]
            const addrLen = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? 1 + (buffer[4] ?? 0) : 0
            const total = 4 + addrLen + 2
            if (buffer.length < total) return
            if (rep !== 0x00) return fail(`mullvad socks: connect rejected (${rep})`)
            const leftover = buffer.subarray(total)
            phase = 'open'
            socket.removeListener('data', onData)
            socket.on('data', (data: Buffer) => this.queue.put(data))
            socket.on('close', () => this.queue.close())
            if (leftover.length) this.queue.put(leftover)
            settled = true
            resolve()
          }
        }
        socket.on('data', onData)
      })
    }

    recv() {
      return this.queue.get()
    }
    send(data: Uint8Array) {
      return new Promise<void>((resolve) => this.socket!.write(data, () => resolve()))
    }
    close() {
      if (!this.socket) return
      this.socket.end()
      this.socket = null
    }
    pause() {
      this.socket?.pause()
      this.paused = true
    }
    resume() {
      if (this.paused) {
        this.socket?.resume()
        this.paused = false
      }
    }
  }
}

const LOC_RE = /^[a-z]{2,4}$/

type RouteRequest = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options?: { TCPSocket: unknown },
) => void

export function handleMullvadUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  // Location travels in the path (/mwisp/<loc>/) — the wisp client requires the
  // URL to end in "/", so a query string can't be used.
  if (!request.url?.startsWith('/mwisp/')) return false
  const loc = request.url.split('?')[0].split('/')[2] ?? ''
  const safe = LOC_RE.test(loc) ? loc : ''
  ;(wisp.routeRequest as RouteRequest)(request, socket, head, { TCPSocket: mullvadSocketClass(safe) })
  return true
}

export async function handleMullvadLocations(_request: IncomingMessage, response: ServerResponse) {
  response.setHeader('content-type', 'application/json')
  try {
    const { locations } = await getDirectory()
    response.end(JSON.stringify({ locations }))
  } catch (reason) {
    response.statusCode = 502
    response.end(JSON.stringify({ error: reason instanceof Error ? reason.message : 'failed to list locations' }))
  }
}
