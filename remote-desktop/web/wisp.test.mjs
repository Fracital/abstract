import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RemoteWisp } from '../../src/comps/remote/wisp.ts'

const packet = (type, id, payload) => {
  const out = new Uint8Array(5 + payload.length)
  out[0] = type
  new DataView(out.buffer).setUint32(1, id, true)
  out.set(payload, 5)
  return out
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('pair readiness, short UDP pings, input framing, and bounded datagram writes', async t => {
  let control, datagrams, finish
  const writes = [], udpWrites = []
  let releaseUDP
  class Transport {
    ready = Promise.resolve()
    closed = new Promise(resolve => { finish = resolve })
    datagrams = {
      readable: new ReadableStream({ start(c) { datagrams = c } }),
      writable: new WritableStream({ write(data) {
        udpWrites.push(data)
        return new Promise(resolve => { releaseUDP = resolve })
      } }),
    }
    async createBidirectionalStream() {
      return {
        readable: new ReadableStream({ start(c) { control = c } }),
        writable: new WritableStream({ write(data) { writes.push(data) } }),
      }
    }
    close() { control.close(); datagrams.close(); releaseUDP?.(); finish() }
  }
  t.mock.method(globalThis, 'setInterval', () => 0)
  const original = globalThis.WebTransport
  globalThis.WebTransport = Transport
  t.after(() => { globalThis.WebTransport = original })
  const ticket = new Uint8Array(32).fill(7)
  const errors = [], videos = []
  let opens = 0
  const client = new RemoteWisp({ url: 'https://localhost/', hashes: [{ algorithm: 'sha-256', value: Buffer.alloc(32).toString('base64') }], password: 'test', ticket: Buffer.from(ticket).toString('base64url'), videoPort: 6081, inputPort: 6082 }, {
    onOpen() { opens++ }, onError(e) { errors.push(e) }, onInput() {}, onVideo(d) { videos.push(d) },
  })
  t.after(() => client.close())
  await client.connect()
  const send = data => {
    const framed = new Uint8Array(4 + data.length)
    new DataView(framed.buffer).setUint32(0, data.length, true)
    framed.set(data, 4)
    control.enqueue(framed)
  }
  send(packet(5, 0, new Uint8Array([2, 0, 2, 1, 0, 0, 0, 1])))
  send(packet(3, 0, new Uint8Array([1, 0, 0, 0])))
  await tick()
  assert.equal(opens, 0, 'Wisp handshake is not desktop pairing')
  assert.equal(udpWrites.length, 1)
  assert.deepEqual(udpWrites[0].subarray(5), ticket)
  const auth = writes.find(w => w[4] === 2)
  assert.equal(new DataView(auth.buffer).getUint32(9), 32)
  assert.deepEqual(auth.subarray(13), ticket)
  // Split the broker's five-byte ready record across separate Wisp DATA packets.
  send(packet(2, 2, new Uint8Array([0, 0])))
  send(packet(2, 2, new Uint8Array([0, 1, 0])))
  await tick()
  assert.equal(opens, 1)
  releaseUDP(); await tick()
  const ping = new Uint8Array([255, 0, 12, 34])
  client.sendVideo(ping)
  client.sendVideo(ping)
  await tick()
  assert.equal(udpWrites.length, 2, 'no unbounded queue of stale probes')
  assert.deepEqual(udpWrites[1].subarray(5, 37), ticket)
  assert.deepEqual(udpWrites[1].subarray(37), ping)
  datagrams.enqueue(packet(2, 1, ping))
  const event = new Uint8Array([1, 0, 42, 0, 0])
  client.sendInput(event)
  await tick()
  assert.equal(writes.at(-1), auth, 'ticket consumed the one-packet input window')
  send(packet(3, 2, new Uint8Array([1, 0, 0, 0])))
  await tick()
  const input = writes.at(-1)
  assert.equal(new DataView(input.buffer).getUint32(9), event.length)
  assert.deepEqual(input.subarray(13), event)
  assert.deepEqual(videos, [ping])
  assert.deepEqual(errors, [])
})

test('host ping reports only a measured relay round trip', async t => {
  const original = globalThis.WebSocket
  let socket
  class Socket {
    static OPEN = 1
    readyState = 0
    bufferedAmount = 0
    constructor() { socket = this }
    addEventListener(kind, fn) { this[kind] = fn }
    send(data) {
      const packet = new Uint8Array(data)
      if (packet[0] === 2 && packet[1] === 2 && packet[5] === 0 && packet[9] === 6) {
        const length = new DataView(packet.buffer, packet.byteOffset + 5).getUint32(0)
        const pong = packet.slice(0, 9 + length)
        pong[10] = 1
        setImmediate(() => this.onmessage({ data: pong.buffer }))
      }
    }
    close() { this.readyState = 3 }
    emit(data) { this.onmessage({ data: data.buffer }) }
  }
  globalThis.WebSocket = Socket
  t.mock.method(globalThis, 'setInterval', () => 0)
  t.after(() => { globalThis.WebSocket = original })
  const ticket = Buffer.alloc(32)
  const client = new RemoteWisp({ url: 'https://localhost/', wsUrl: 'wss://localhost/rd-wisp/staging', password: 'test', ticket: ticket.toString('base64url'), videoPort: 6081, inputPort: 6082 }, {
    onOpen() {}, onError(message) { assert.fail(message) }, onInput() {}, onVideo() {},
  })
  t.after(() => client.close())
  const connecting = client.connect()
  socket.readyState = Socket.OPEN
  socket.open()
  await connecting
  socket.emit(packet(5, 0, new Uint8Array([2, 0, 2, 1, 0, 0, 0, 1])))
  socket.emit(packet(3, 0, new Uint8Array([1, 0, 0, 0])))
  socket.emit(packet(3, 2, new Uint8Array([1, 0, 0, 0])))
  await tick()
  socket.emit(packet(2, 2, new Uint8Array([0, 0, 0, 1, 0])))
  const samples = []
  client.onRoundTrip = value => samples.push(value)
  await tick()
  client.ping()
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(samples.length, 1)
  assert.ok(samples[0] >= 0 && samples[0] < 5000)
})

test('encrypted WebSocket relay preserves pairing, datagrams, and input framing', async t => {
  const original = globalThis.WebSocket
  let socket
  class Socket {
    static OPEN = 1
    readyState = 0
    binaryType = ''
    bufferedAmount = 0
    listeners = new Map()
    writes = []
    constructor(url, protocols) {
      assert.equal(String(url), 'wss://localhost/rd-wisp/staging')
      assert.deepEqual(protocols, ['wisp-v2'])
      socket = this
    }
    addEventListener(kind, fn) { this.listeners.set(kind, fn) }
    send(data) { this.writes.push(new Uint8Array(data).slice()) }
    close() { this.readyState = 3 }
    emit(data) { this.onmessage({ data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }) }
  }
  globalThis.WebSocket = Socket
  t.mock.method(globalThis, 'setInterval', () => 0)
  t.after(() => { globalThis.WebSocket = original })
  const ticket = new Uint8Array(32).fill(7)
  const videos = []
  let opens = 0
  const errors = []
  const client = new RemoteWisp({ url: 'https://localhost/', wsUrl: 'wss://localhost/rd-wisp/staging', password: 'test', ticket: Buffer.from(ticket).toString('base64url'), videoPort: 6081, inputPort: 6082 }, {
    onOpen() { opens++ }, onError(e) { errors.push(e) }, onInput() {}, onVideo(d) { videos.push(d) },
  })
  t.after(() => client.close())
  const connecting = client.connect()
  socket.readyState = Socket.OPEN
  socket.listeners.get('open')()
  await connecting
  socket.emit(packet(5, 0, new Uint8Array([2, 0, 2, 1, 0, 0, 0, 1])))
  socket.emit(packet(3, 0, new Uint8Array([1, 0, 0, 0])))
  socket.emit(packet(3, 1, new Uint8Array([1, 0, 0, 0])))
  await tick()
  await tick()
  const auth = socket.writes.find(w => w[0] === 2 && new DataView(w.buffer, w.byteOffset, w.byteLength).getUint32(1, true) === 2)
  assert.ok(auth)
  assert.deepEqual(auth.subarray(9), ticket)
  const registration = () => socket.writes.find(w => w.length === 37 && w[0] === 2 && new DataView(w.buffer, w.byteOffset, w.byteLength).getUint32(1, true) === 1)
  for (let i = 0; i < 10 && !registration(); i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(registration())
  assert.deepEqual(registration().subarray(5), ticket)
  socket.emit(packet(2, 2, new Uint8Array([0, 0, 0, 1, 0])))
  assert.equal(opens, 1)
  const ping = new Uint8Array([255, 0, 12, 34])
  client.sendVideo(ping)
  const udp = socket.writes.at(-1)
  assert.deepEqual(udp.subarray(5, 37), ticket)
  assert.deepEqual(udp.subarray(37), ping)
  socket.emit(packet(2, 1, ping))
  const event = new Uint8Array([1, 0, 42, 0, 0])
  client.sendInput(event)
  socket.emit(packet(3, 2, new Uint8Array([1, 0, 0, 0])))
  const input = socket.writes.at(-1)
  assert.equal(new DataView(input.buffer).getUint32(5), event.length)
  assert.deepEqual(input.subarray(9), event)
  assert.deepEqual(videos, [ping])
  assert.deepEqual(errors, [])
})
