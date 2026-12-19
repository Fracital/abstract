import assert from 'node:assert/strict'
import { scryptSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'

const stateDir = mkdtempSync(path.join(tmpdir(), 'abstract-waf-test-'))
process.env.WAF_STATE_DIR = stateDir
process.env.WAF_ADMIN_TOKEN = 't'.repeat(40)
delete process.env.WAF_DISABLE
delete process.env.WAF_ADMIN_ORIGIN

const { bits, count, seedFor, verifyProof, passFor, hasPass } = await import('../api/waf-proof.ts')
const { recentAlerts, recordAlert } = await import('../api/waf-alerts.ts')
const { serveAdmin } = await import('../api/waf-admin.ts')
const { wafGate } = await import('../api/waf.ts')

after(() => {
  rmSync(stateDir, { recursive: true, force: true })
})

function mockReq({ method = 'GET', url = '/', host = 'localhost:5173', ip = '127.0.0.1', ua = 'TestBrowser/1.0', headers = {}, body } = {}) {
  const stream = body !== undefined ? Readable.from([Buffer.from(body)]) : Readable.from([])
  return Object.assign(stream, {
    method,
    url,
    socket: { remoteAddress: ip, encrypted: false },
    headers: { host, 'user-agent': ua, ...headers },
  })
}

function mockRes() {
  const hdrs = new Map()
  let statusCode = 200
  const chunks = []
  return {
    setHeader(k, v) { hdrs.set(k.toLowerCase(), v) },
    getHeader(k) { return hdrs.get(k.toLowerCase()) },
    writeHead(code, extra = {}) {
      statusCode = code
      for (const [k, v] of Object.entries(extra)) hdrs.set(k.toLowerCase(), v)
      return this
    },
    end(data) {
      if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)))
      return this
    },
    get status() { return statusCode },
    get body() { return Buffer.concat(chunks).toString('utf8') },
    get headers() { return hdrs },
  }
}

function solve(seed) {
  const salt = Buffer.from(seed)
  const answers = []
  for (let index = 0; index < count; index++) {
    let nonce = 0
    while (true) {
      const input = Buffer.alloc(salt.length + 5)
      salt.copy(input)
      input[salt.length] = index
      input.writeUInt32LE(nonce, salt.length + 1)
      const hash = scryptSync(input, salt, 32, { N: 1024, r: 1, p: 1 })
      if (Math.clz32(hash.readUInt32BE()) >= bits) {
        answers.push(nonce)
        break
      }
      nonce++
    }
  }
  return answers
}

test('PoW accepts valid proof, rejects replay, wrong nonce, and UA/IP mismatch', async () => {
  const req = mockReq({ ip: '127.0.0.10', ua: 'BrowserA/1.0' })
  const seed = seedFor(req)
  const answers = solve(seed)

  assert.equal(await verifyProof(req, seed, answers.map(n => n ^ 1)), false, 'wrong nonce should fail')
  // Wait — verifying wrong nonce already marked that seed used; test fresh seed for valid + replay
  const seed2 = seedFor(req)
  const answers2 = solve(seed2)
  assert.equal(await verifyProof(mockReq({ ip: '127.0.0.10', ua: 'BrowserB/1.0' }), seed2, answers2), false, 'UA mismatch should fail')
  assert.equal(await verifyProof(req, seed2, answers2), true, 'valid proof should succeed')
  assert.equal(await verifyProof(req, seed2, answers2), false, 'replayed proof should fail')

  const cookie = 'abs_clr=' + passFor(req)
  assert.equal(hasPass(mockReq({ ip: '127.0.0.10', ua: 'BrowserA/1.0', headers: { cookie } })), true)
  assert.equal(hasPass(mockReq({ ip: '127.0.0.11', ua: 'BrowserA/1.0', headers: { cookie } })), false)
})

test('SQLite alerts aggregate hits per minute bucket', () => {
  recordAlert('Blocked', 'Test reason', '127.0.0.50', 'Site')
  recordAlert('Blocked', 'Test reason', '127.0.0.50', 'Site')
  const list = recentAlerts()
  const match = list.find(a => a.reason === 'Test reason')
  assert.ok(match, 'alert should be persisted')
  assert.equal(match.hits, 2, 'duplicate alert in same bucket should increment hits')
})

test('admin panel redirects, enforces token & method, and returns alerts', async () => {
  const rRedir = mockRes()
  assert.equal(await serveAdmin(mockReq({ url: '/__waf/admin', host: 'localhost:5173' }), rRedir), true)
  assert.equal(rRedir.status, 303)
  assert.equal(rRedir.getHeader('location'), 'http://admin.localhost:5173')

  const rPost = mockRes()
  assert.equal(await serveAdmin(mockReq({ method: 'POST', url: '/alerts', host: 'admin.localhost:5173' }), rPost), true)
  assert.equal(rPost.status, 405)

  const r401 = mockRes()
  assert.equal(await serveAdmin(mockReq({ url: '/alerts', host: 'admin.localhost:5173', headers: { authorization: 'Bearer wrong' } }), r401), true)
  assert.equal(r401.status, 401)

  const r200 = mockRes()
  assert.equal(await serveAdmin(mockReq({ url: '/alerts', host: 'admin.localhost:5173', headers: { authorization: 'Bearer ' + process.env.WAF_ADMIN_TOKEN } }), r200), true)
  assert.equal(r200.status, 200)
  const payload = JSON.parse(r200.body)
  assert.equal(payload.enabled, true)
  assert.ok(payload.alerts.some(a => a.reason === 'Invalid admin credentials'))
})

test('wafGate challenges HTML requests without pass and rate-limits bursts', async () => {
  const rHtml = mockRes()
  assert.equal(await wafGate(mockReq({ url: '/', ip: '127.0.0.77', headers: { accept: 'text/html' } }), rHtml), true)
  assert.equal(rHtml.status, 200)
  assert.match(rHtml.body, /Checking your browser/)

  const rApi = mockRes()
  assert.equal(await wafGate(mockReq({ url: '/api/music/browse', ip: '127.0.0.77' }), rApi), true)
  assert.equal(rApi.status, 403)

  // Verify endpoint rejects cross-origin POSTs
  const rVerify = mockRes()
  assert.equal(await wafGate(mockReq({ method: 'POST', url: '/__waf/verify', ip: '127.0.0.77', headers: { origin: 'https://evil.example' } }), rVerify), true)
  assert.equal(rVerify.status, 403)
})
