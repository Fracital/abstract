import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { handleDynamo } from '../api/dynamo.ts'
import { handleMusic } from '../api/music.ts'
import { decodeTidalManifest, TidalDashManifestError, tidalCoverUrl } from '../api/music-tidal.ts'

function mockReqRes(url, method = 'GET') {
  const req = Object.assign(new EventEmitter(), {
    url,
    method,
    headers: { host: 'localhost:8080' },
  })
  const chunks = []
  let statusCode = 200
  let headers = {}
  let resolveDone
  const done = new Promise((r) => (resolveDone = r))
  const res = Object.assign(new EventEmitter(), {
    headersSent: false,
    get statusCode() {
      return statusCode
    },
    set statusCode(code) {
      statusCode = code
    },
    setHeader(k, v) {
      headers[k.toLowerCase()] = v
    },
    writeHead(code, h = {}) {
      statusCode = code
      this.headersSent = true
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v
      return this
    },
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      return true
    },
    end(chunk) {
      if (chunk) this.write(chunk)
      resolveDone()
      return this
    },
  })
  return {
    req,
    res,
    done,
    result: () => ({
      status: statusCode,
      headers,
      body: Buffer.concat(chunks).toString('utf8'),
    }),
  }
}

test('handleDynamo serves /dynamo/host.mjs and /dynamo/sw.js and ignores unrelated paths', async () => {
  const unrelated = mockReqRes('/api/music/library')
  assert.equal(handleDynamo(unrelated.req, unrelated.res), false)

  const server = createServer((req, res) => {
    if (!handleDynamo(req, res)) {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const hostRes = await fetch(`http://127.0.0.1:${port}/dynamo/host.mjs`)
    assert.equal(hostRes.status, 200)
    const hostBody = await hostRes.text()
    assert.match(hostBody, /class Dynamo|Dynamo/)

    const swRes = await fetch(`http://127.0.0.1:${port}/dynamo/sw.js`)
    assert.equal(swRes.status, 200)
    assert.ok(swRes.headers.get('service-worker-allowed'))
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('decodeTidalManifest decodes full HTTPS audio manifests and rejects previews, DRM, and DASH', () => {
  const manifest = Buffer.from(
    JSON.stringify({
      mimeType: 'audio/mp4',
      encryptionType: 'NONE',
      urls: ['https://audio.tidal.com/track.m4a'],
    }),
  ).toString('base64')

  const ok = decodeTidalManifest({
    data: { assetPresentation: 'FULL', manifestMimeType: 'application/vnd.tidal.bts', manifest },
  })
  assert.equal(ok.url, 'https://audio.tidal.com/track.m4a')
  assert.equal(ok.mimeType, 'audio/mp4')

  assert.throws(
    () =>
      decodeTidalManifest({
        data: { assetPresentation: 'PREVIEW', manifest },
      }),
    /not FULL/,
  )

  const dash = Buffer.from('<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"></MPD>').toString('base64')
  assert.throws(
    () =>
      decodeTidalManifest({
        data: { assetPresentation: 'FULL', manifestMimeType: 'application/dash+xml', manifest: dash },
      }),
    TidalDashManifestError,
  )

  const encrypted = Buffer.from(
    JSON.stringify({ encryptionType: 'OLD_AES', urls: ['https://audio.tidal.com/x.m4a'] }),
  ).toString('base64')
  assert.throws(
    () => decodeTidalManifest({ data: { assetPresentation: 'FULL', manifest: encrypted } }),
    /Unsupported Tidal encryption/,
  )

  assert.equal(
    tidalCoverUrl('1234-5678-abcd'),
    'https://resources.tidal.com/images/1234/5678/abcd/640x640.jpg',
  )
})

test('handleMusic reports ready status and blocks non-allowlisted artwork URLs', async () => {
  const lib = mockReqRes('/api/music/library')
  await handleMusic(lib.req, lib.res)
  const libOut = lib.result()
  assert.equal(libOut.status, 200)
  const json = JSON.parse(libOut.body)
  assert.equal(json.configured, true)
  assert.equal(json.status, 'ready')
  assert.equal(json.source, 'tidal')

  const badArt = mockReqRes('/api/music/art?u=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'))
  await handleMusic(badArt.req, badArt.res)
  assert.equal(badArt.result().status, 400)

  const evilArt = mockReqRes('/api/music/art?u=' + encodeURIComponent('https://eviltidal.com/cover.jpg'))
  await handleMusic(evilArt.req, evilArt.res)
  assert.equal(evilArt.result().status, 400)
})
