#!/usr/bin/env node
/**
 * Low-end Chromebook benchmark suite for Abstract v4.
 * Measures:
 *  1. Frontend initial JS/CSS payload (raw, gzip, brotli) & estimated Celeron N4020 parse time
 *  2. Backend HTTP throughput (req/s), p50/p95/p99 latency, and transfer size
 *  3. Server RSS memory footprint (MB)
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { brotliCompressSync, gzipSync } from 'node:zlib'

const ROOT = process.cwd()
const DIST = path.join(ROOT, 'dist')
const PORT = Number(process.env.BENCH_PORT) || 4199
const TARGET = process.argv[2] || 'node' // 'node' | 'rust'

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`
}

function measureBundle() {
  const assetsDir = path.join(DIST, 'assets')
  const files = readdirSync(assetsDir)
  let totalJs = 0
  let totalJsGz = 0
  let totalJsBr = 0
  let entryJs = 0
  let entryJsBr = 0
  let totalCss = 0
  let totalCssBr = 0
  let entryFile = ''

  for (const name of files) {
    const full = path.join(assetsDir, name)
    if (!statSync(full).isFile()) continue
    const buf = readFileSync(full)
    const gz = gzipSync(buf, { level: 6 }).length
    const br = brotliCompressSync(buf).length
    if (name.endsWith('.js')) {
      totalJs += buf.length
      totalJsGz += gz
      totalJsBr += br
      if (name.startsWith('index-')) {
        entryJs = buf.length
        entryJsBr = br
        entryFile = `/assets/${name}`
      }
    } else if (name.endsWith('.css')) {
      totalCss += buf.length
      totalCssBr += br
    }
  }

  // Low-end Chromebook (Celeron N4020 / MT8183) V8 parse+compile ~1.2 MB/s (~0.83 ms/KB)
  const estParseMs = Math.round((entryJs / 1024) * 0.83)
  return {
    entryFile,
    entryJs,
    entryJsBr,
    totalJs,
    totalJsGz,
    totalJsBr,
    totalCss,
    totalCssBr,
    chunkCount: files.filter((f) => f.endsWith('.js')).length,
    estParseMs,
  }
}

async function waitForServer(url, timeoutMs = 10_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(500) })
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`)
}

function getRssMb(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8')
    const m = status.match(/VmRSS:\s+(\d+)\s+kB/)
    return m ? Number((Number(m[1]) / 1024).toFixed(1)) : 0
  } catch {
    return 0
  }
}

async function benchEndpoint(baseUrl, pathname, { requests = 200, concurrency = 16 } = {}) {
  const url = `${baseUrl}${pathname}`
  const latencies = []
  let wireBytes = 0
  let encoding = 'none'
  let cacheControl = 'none'
  let errors = 0

  // Warmup
  for (let i = 0; i < 10; i++) {
    const r = await fetch(url, { headers: { 'Accept-Encoding': 'br, gzip' } })
    await r.arrayBuffer()
  }

  const start = performance.now()
  let done = 0
  const worker = async () => {
    while (done < requests) {
      done++
      const t0 = performance.now()
      try {
        const res = await fetch(url, { headers: { 'Accept-Encoding': 'br, gzip' } })
        const buf = await res.arrayBuffer()
        latencies.push(performance.now() - t0)
        if (!res.ok) errors++
        if (wireBytes === 0) {
          wireBytes = Number(res.headers.get('content-length')) || buf.byteLength
          encoding = res.headers.get('content-encoding') || 'identity'
          cacheControl = res.headers.get('cache-control') || 'none'
        }
      } catch {
        errors++
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  const elapsedSec = (performance.now() - start) / 1000
  latencies.sort((a, b) => a - b)
  const pct = (p) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0

  return {
    pathname,
    rps: Math.round(requests / elapsedSec),
    p50: Number(pct(0.5).toFixed(2)),
    p95: Number(pct(0.95).toFixed(2)),
    p99: Number(pct(0.99).toFixed(2)),
    wireBytes,
    encoding,
    cacheControl,
    errors,
  }
}

async function main() {
  const bundle = measureBundle()
  const cmd =
    TARGET === 'rust'
      ? [path.join(ROOT, 'backend', 'target', 'release', 'abstract-server'), []]
      : ['node', ['--experimental-strip-types', 'api/server.ts']]

  const child = spawn(cmd[0], cmd[1], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), WAF_DISABLE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  try {
    const baseUrl = `http://127.0.0.1:${PORT}`
    await waitForServer(`${baseUrl}/api/music/library`)

    const rssIdle = getRssMb(child.pid)
    const results = [
      await benchEndpoint(baseUrl, '/'),
      await benchEndpoint(baseUrl, bundle.entryFile),
      await benchEndpoint(baseUrl, '/api/music/library'),
      await benchEndpoint(baseUrl, '/dynamo/host.mjs'),
    ]
    const rssLoaded = getRssMb(child.pid)

    console.log(`\n=== Abstract Benchmark (${TARGET.toUpperCase()}) ===`)
    console.log(
      `Bundle: entry=${formatKb(bundle.entryJs)} (${formatKb(bundle.entryJsBr)} br), ` +
        `totalJS=${formatKb(bundle.totalJs)} (${bundle.chunkCount} chunks), ` +
        `CSS=${formatKb(bundle.totalCss)} (${formatKb(bundle.totalCssBr)} br), ` +
        `est. Chromebook parse=${bundle.estParseMs}ms`,
    )
    console.log(`Server RSS: idle=${rssIdle} MB, after load=${rssLoaded} MB`)
    console.table(
      results.map((r) => ({
        Endpoint: r.pathname,
        'Req/s': r.rps,
        'p50 (ms)': r.p50,
        'p95 (ms)': r.p95,
        'p99 (ms)': r.p99,
        Encoding: r.encoding,
        'Cache-Control': r.cacheControl,
        Errors: r.errors,
      })),
    )
  } finally {
    child.kill('SIGTERM')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
