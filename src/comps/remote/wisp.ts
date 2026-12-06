export type WispDescription = {
  url: string
  wsUrl?: string
  hashes: { algorithm: 'sha-256'; value: string }[]
  password: string
  ticket: string
  videoPort: number
  inputPort: number
}

type Callbacks = {
  onVideo: (data: Uint8Array) => void
  onInput: (data: Uint8Array) => void
  onOpen: () => void
  onError: (message: string) => void
}

const packet = (type: number, id: number, payload: Uint8Array = new Uint8Array()) => {
  const data = new Uint8Array(payload.length + 5)
  data[0] = type
  new DataView(data.buffer).setUint32(1, id, true)
  data.set(payload, 5)
  return data
}

const extension = (id: number, data: Uint8Array = new Uint8Array()) => {
  const result = new Uint8Array(data.length + 5)
  result[0] = id
  new DataView(result.buffer).setUint32(1, data.length, true)
  result.set(data, 5)
  return result
}

export class RemoteWisp {
  private wt?: WebTransport
  private socket?: WebSocket
  private writer?: WritableStreamDefaultWriter<Uint8Array>
  private datagramWriter?: WritableStreamDefaultWriter<Uint8Array>
  private closed = false
  private queue = Promise.resolve()
  private queuedBytes = 0
  private ready = false
  private opened = false
  private datagramPending = false
  transport = 'WebTransport'
  private ticket = new Uint8Array()
  private inputBuffer = new Uint8Array()
  private inputWindow = 0
  private inputs: Uint8Array[] = []
  private inputBytes = 0
  private registration?: ReturnType<typeof setInterval>
  private timeout?: ReturnType<typeof setTimeout>
  private description: WispDescription
  private callbacks: Callbacks
  private pingSequence = 0
  private pings = new Map<number, { started: number; timeout: ReturnType<typeof setTimeout> }>()
  onRoundTrip: ((milliseconds: number) => void) | undefined

  constructor(description: WispDescription, callbacks: Callbacks) {
    this.description = description
    this.callbacks = callbacks
  }

  async connect() {
    if (this.description.wsUrl) {
      await this.connectWebSocket(this.description.wsUrl)
      return
    }
    this.ticket = Uint8Array.from(atob(this.description.ticket.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
    if (this.ticket.length !== 32 || !this.description.hashes?.length) throw new Error('Relay credentials are incomplete.')
    for (const port of [this.description.videoPort, this.description.inputPort]) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid relay destination port.')
    }
    const wt = new WebTransport(this.description.url, {
      protocols: ['wisp-v2'],
      serverCertificateHashes: this.description.hashes.map(hash => ({
        algorithm: hash.algorithm,
        value: Uint8Array.from(atob(hash.value), c => c.charCodeAt(0)),
      })),
    })
    this.wt = wt
    this.timeout = setTimeout(() => this.fail('Relay pairing timed out. Start the desktop app with -relay and check UDP connectivity.'), 15000)
    void wt.closed.then(() => this.fail('The relay connection closed.'), error => this.fail(String(error)))
    try {
      await wt.ready
      if (this.closed) return
      const stream = await wt.createBidirectionalStream()
      if (this.closed) return
      this.writer = stream.writable.getWriter()
      this.datagramWriter = wt.datagrams.writable.getWriter()
      void this.readStream(stream.readable)
      void this.readDatagrams(wt.datagrams.readable)
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Relay connection failed.')
    }
  }

  private async connectWebSocket(url: string) {
    const address = new URL(url)
    if (address.protocol !== 'wss:' || address.username || address.password || address.search || address.hash) {
      throw new Error('The relay requires an encrypted WebSocket URL.')
    }
    this.ticket = Uint8Array.from(atob(this.description.ticket.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
    if (this.ticket.length !== 32) throw new Error('Relay credentials are incomplete.')
    for (const port of [this.description.videoPort, this.description.inputPort]) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid relay destination port.')
    }
    const socket = new WebSocket(address.href, ['wisp-v2'])
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    this.transport = 'WebSocket'
    this.timeout = setTimeout(() => this.fail('Relay pairing timed out. Start the desktop app with -relay.'), 15000)
    socket.onerror = () => this.fail('The encrypted relay connection failed.')
    socket.onclose = () => this.fail('The relay connection closed.')
    try {
      await new Promise<void>((resolve, reject) => {
        if (socket.readyState === WebSocket.OPEN) { resolve(); return }
        socket.addEventListener('open', () => resolve(), { once: true })
        socket.addEventListener('error', () => reject(new Error('The encrypted relay connection failed.')), { once: true })
      })
      if (this.closed) return
      socket.onmessage = (event) => {
        if (!(event.data instanceof ArrayBuffer)) { this.fail('Invalid relay message.'); return }
        try { this.receive(new Uint8Array(event.data)) } catch (error) { this.fail(error instanceof Error ? error.message : 'Relay read failed.') }
      }
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Relay connection failed.')
    }
  }

  private sendPacket(data: Uint8Array) {
    if (this.socket) {
      if (this.socket.readyState === WebSocket.OPEN && !this.closed) this.socket.send(data as Uint8Array<ArrayBuffer>)
      return
    }
    if (!this.writer || this.closed) return
    const frame = new Uint8Array(data.length + 4)
    new DataView(frame.buffer).setUint32(0, data.length, true)
    frame.set(data, 4)
    if (this.queuedBytes + frame.length > 65536) { this.fail('Relay input stalled. Reconnect to avoid delayed input.'); return }
    this.queuedBytes += frame.length
    const writer = this.writer
    this.queue = this.queue.then(async () => {
      try { if (!this.closed) await writer.write(frame) }
      finally { this.queuedBytes -= frame.length }
    }).catch(() => this.fail('The relay stream closed.'))
  }

  private send(type: number, id: number, data?: Uint8Array) { this.sendPacket(packet(type, id, data)) }

  private open(id: number, udp: boolean) {
    const host = new TextEncoder().encode('127.0.0.1')
    const data = new Uint8Array(host.length + 3)
    data[0] = udp ? 2 : 1
    new DataView(data.buffer).setUint16(1, udp ? this.description.videoPort : this.description.inputPort, true)
    data.set(host, 3)
    this.send(1, id, data)
  }

  private handshake(payload: Uint8Array) {
    if (payload.length < 2 || payload[0] !== 2) throw new Error('Invalid Wisp version.')
    let passwordRequired = false
    for (let offset = 2; offset < payload.length;) {
      if (offset + 5 > payload.length) throw new Error('Invalid Wisp extension.')
      const id = payload[offset]
      const length = new DataView(payload.buffer, payload.byteOffset + offset + 1, 4).getUint32(0, true)
      if (offset + 5 + length > payload.length) throw new Error('Invalid Wisp extension.')
      if (id === 2 && length) passwordRequired = payload[offset + 5] !== 0
      offset += 5 + length
    }
    if (!passwordRequired) throw new Error('The relay did not require authentication.')
    const password = new TextEncoder().encode(this.description.password)
    const auth = new Uint8Array(3 + password.length)
    auth[0] = 2
    auth.set([114, 100], 1)
    auth.set(password, 3)
    const parts = [new Uint8Array([2, 1]), extension(1), extension(2, auth)]
    const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let offset = 0
    for (const part of parts) { data.set(part, offset); offset += part.length }
    this.send(5, 0, data)
  }

  private queueInput(data: Uint8Array) {
    if (this.inputBytes + data.length + 4 > 65536) { this.fail('Relay input stalled. Reconnect to avoid delayed input.'); return }
    const framed = new Uint8Array(4 + data.length)
    new DataView(framed.buffer).setUint32(0, data.length)
    framed.set(data, 4)
    this.inputs.push(framed)
    this.inputBytes += framed.length
    this.flushInput()
  }

  private flushInput() {
    while (this.inputWindow > 0 && this.inputs.length && !this.closed) {
      const data = this.inputs.shift()!
      this.inputBytes -= data.length
      this.inputWindow--
      this.send(2, 2, data)
    }
  }

  private receiveInput(payload: Uint8Array) {
    let buffer: Uint8Array
    if (this.inputBuffer.length === 0) {
      buffer = payload
    } else {
      buffer = new Uint8Array(this.inputBuffer.length + payload.length)
      buffer.set(this.inputBuffer)
      buffer.set(payload, this.inputBuffer.length)
    }
    let offset = 0
    while (buffer.length - offset >= 4) {
      const length = new DataView(buffer.buffer, buffer.byteOffset + offset, 4).getUint32(0)
      if (!length || length > 128) throw new Error('Invalid relay input record.')
      if (buffer.length - offset < length + 4) break
      const data = buffer.subarray(offset + 4, offset + length + 4)
      offset += length + 4
      if (!this.ready) {
        if (data.length !== 1 || data[0] !== 0) throw new Error('Invalid relay pairing response.')
        this.ready = true
        clearTimeout(this.timeout)
        this.callbacks.onOpen()
      } else if (data.length === 10 && data[0] === 6 && data[1] === 1) {
        const sequence = new DataView(data.buffer, data.byteOffset + 2, 4).getUint32(0)
        const pending = this.pings.get(sequence)
        if (pending) {
          this.pings.delete(sequence)
          clearTimeout(pending.timeout)
          this.onRoundTrip?.(performance.now() - pending.started)
        }
      } else this.callbacks.onInput(data.slice())
    }
    this.inputBuffer = offset < buffer.length ? buffer.slice(offset) : new Uint8Array()
  }

  private receive(data: Uint8Array) {
    if (this.closed) return
    if (data.length < 5) throw new Error('Invalid Wisp packet.')
    const type = data[0], id = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(1, true)
    const payload = data.subarray(5)
    if (type === 5 && id === 0) this.handshake(payload)
    else if (type === 3 && (id === 0 || id === 2)) {
      if (payload.length < 4) throw new Error('Invalid Wisp flow-control packet.')
      this.inputWindow = new DataView(payload.buffer, payload.byteOffset).getUint32(0, true)
      if (id === 0 && !this.opened) {
        this.opened = true
        this.open(1, true); this.open(2, false)
        this.queueInput(this.ticket)
        this.sendVideo(new Uint8Array())
        this.registration = setInterval(() => this.sendVideo(new Uint8Array()), 1000)
      }
      this.flushInput()
    } else if (type === 2 && id === 1) {
      if (!(payload.length === 1 && payload[0] === 0)) this.callbacks.onVideo(payload)
    } else if (type === 2 && id === 2) this.receiveInput(payload)
    else if (type === 4) this.fail(`Relay closed (reason ${payload[0] ?? 'unknown'}).`)
  }

  private async readStream(readable: ReadableStream<Uint8Array>) {
    const reader = readable.getReader()
    let buffer: Uint8Array = new Uint8Array()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) { this.fail('The relay stream ended.'); break }
        if (buffer.length === 0) {
          buffer = value
        } else {
          const combined = new Uint8Array(buffer.length + value.length)
          combined.set(buffer); combined.set(value, buffer.length); buffer = combined
        }
        let offset = 0
        while (buffer.length - offset >= 4) {
          const length = new DataView(buffer.buffer, buffer.byteOffset + offset, 4).getUint32(0, true)
          if (length < 5 || length > 65536) throw new Error('Invalid relay message length.')
          if (buffer.length - offset < length + 4) break
          this.receive(buffer.subarray(offset + 4, offset + length + 4))
          offset += length + 4
        }
        buffer = offset < buffer.length ? buffer.slice(offset) : new Uint8Array()
      }
    } catch (error) { this.fail(error instanceof Error ? error.message : 'Relay read failed.') }
    finally { reader.releaseLock() }
  }

  private async readDatagrams(readable: ReadableStream<Uint8Array>) {
    const reader = readable.getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) { this.fail('The relay datagram channel ended.'); break }
        this.receive(value)
      }
    } catch (error) { this.fail(error instanceof Error ? error.message : 'Relay datagram read failed.') }
    finally { reader.releaseLock() }
  }

  // The viewer sends registration and ping/control datagrams, not JPEG frames.
  // At most one write is pending; congested UDP probes are dropped, never queued.
  sendVideo(data: Uint8Array) {
    if (data.length > 1100) { this.fail('Oversized relay datagram.'); return }
    if (this.socket) {
      if (this.closed || this.socket.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 65536) return
      const frame = new Uint8Array(5 + this.ticket.length + data.length)
      frame[0] = 2
      new DataView(frame.buffer).setUint32(1, 1, true)
      frame.set(this.ticket, 5)
      frame.set(data, 5 + this.ticket.length)
      this.sendPacket(frame)
      return
    }
    if (!this.datagramWriter || this.closed || this.datagramPending) return
    const frame = new Uint8Array(5 + this.ticket.length + data.length)
    frame[0] = 2
    new DataView(frame.buffer).setUint32(1, 1, true)
    frame.set(this.ticket, 5)
    frame.set(data, 5 + this.ticket.length)
    this.datagramPending = true
    void this.datagramWriter.write(frame)
      .catch(() => this.fail('The relay datagram channel closed.'))
      .finally(() => { this.datagramPending = false })
  }

  ping() {
    if (!this.ready || this.closed || this.pings.size >= 4) return
    const sequence = ++this.pingSequence >>> 0
    const data = new Uint8Array(10)
    data[0] = 6
    const view = new DataView(data.buffer)
    view.setUint32(2, sequence)
    view.setUint32(6, Math.floor(performance.now() * 1000) >>> 0)
    const timeout = setTimeout(() => this.pings.delete(sequence), 5000)
    this.pings.set(sequence, { started: performance.now(), timeout })
    this.sendInput(data)
  }

  sendInput(data: Uint8Array) {
    if (!data.length || data.length > 128) { this.fail('Invalid relay input size.'); return }
    if (this.ready && !this.closed) this.queueInput(data)
  }

  private fail(message: string) {
    if (this.closed) return
    this.close()
    this.callbacks.onError(message)
  }

  close() {
    this.closed = true
    clearInterval(this.registration); clearTimeout(this.timeout)
    for (const pending of this.pings.values()) clearTimeout(pending.timeout)
    this.pings.clear()
    this.inputs = []; this.inputBytes = 0
    this.wt?.close(); this.wt = undefined
    if (this.socket) { this.socket.onmessage = null; this.socket.onclose = null; this.socket.onerror = null; this.socket.close(); this.socket = undefined }
  }
}
