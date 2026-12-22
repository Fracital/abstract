import { once } from 'node:events'
import { createReadStream, promises as fsp } from 'node:fs'
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { resolveSoundcloudAudio } from './music-soundcloud.ts'
import { resolveTidalMatch, tidalStreamTrack, type MusicSource } from './music-tidal.ts'

export interface ResolvedStream {
  url?: string
  file?: string
  mimeType: string
  source: string
  quality?: string
}

interface ResolveParams {
  id: string
  source?: MusicSource
  title?: string
  artist?: string
  isrc?: string
  duration?: number
  quality?: string
}

const STREAM_CACHE_TTL_MS = 10 * 60_000
const PROBE_TIMEOUT_MS = 4500
const CHUNK_BYTES = 512 * 1024
const CHUNK_TIMEOUT_MS = 15_000
const DRAIN_TIMEOUT_MS = 30_000
const TIDAL_ID_RE = /^\d{1,12}$/
const TIDAL_BACKOFF_MS = 5 * 60_000

const streamCache = new Map<string, { at: number; value: ResolvedStream }>()
const inFlight = new Map<string, Promise<ResolvedStream>>()
let tidalStreamBlockedUntil = 0

async function assertPlayable(url: string): Promise<void> {
  const res = await fetch(url, {
    headers: { Range: 'bytes=0-1' },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  })
  await res.body?.cancel().catch(() => {})
  if (!res.ok && res.status !== 206) throw new Error(`Upstream probe HTTP ${res.status}`)
}

async function tryTidalStream(p: ResolveParams): Promise<ResolvedStream | null> {
  if (Date.now() < tidalStreamBlockedUntil) return null
  try {
    let tidalId = (!p.source || p.source === 'tidal') && TIDAL_ID_RE.test(p.id) ? p.id : null
    if (!tidalId && p.artist && p.title) {
      const match = await resolveTidalMatch(p.artist, p.title, p.duration)
      tidalId = match?.id ?? null
    }
    if (!tidalId) return null
    const stream = await tidalStreamTrack(tidalId, p.quality)
    await assertPlayable(stream.url)
    return { url: stream.url, mimeType: stream.mimeType, source: 'tidal', quality: stream.quality }
  } catch {
    // Public HiFi mirrors fail en masse when accounts are suspended; back off briefly so playback stays fast.
    tidalStreamBlockedUntil = Date.now() + TIDAL_BACKOFF_MS
    return null
  }
}

async function tryDeezerPreview(artist?: string, title?: string): Promise<ResolvedStream | null> {
  const q = [artist, title].filter(Boolean).join(' ').trim()
  if (!q) return null
  try {
    const res = await fetch(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=3`, {
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return null
    const { data } = (await res.json()) as { data?: Array<{ preview?: string }> }
    const preview = data?.find((d) => d.preview)?.preview
    if (!preview) return null
    return { url: preview, mimeType: 'audio/mpeg', source: 'deezer-preview' }
  } catch {
    return null
  }
}

async function resolveUncached(p: ResolveParams): Promise<ResolvedStream> {
  // Tier 1: Tidal HiFi / configured stream mirrors (when healthy or self-hosted via TIDAL_STREAM_BASES)
  const tidal = await tryTidalStream(p)
  if (tidal) return tidal

  // Tier 2: SoundCloud full-length AAC-160k fMP4 / progressive MP3
  try {
    const sc = await resolveSoundcloudAudio({
      trackId: p.source === 'soundcloud' ? p.id : undefined,
      artist: p.artist,
      title: p.title,
      duration: p.duration,
    })
    if (sc.file || sc.url) return sc
  } catch {}

  // Tier 3: Deezer preview fallback so playback still works even for obscure tracks
  const preview = await tryDeezerPreview(p.artist, p.title)
  if (preview) return preview

  throw new Error('No playable audio stream found for this track')
}

export async function resolveMusicStream(params: ResolveParams): Promise<ResolvedStream> {
  const key = `${params.source ?? 'tidal'}:${params.id}:${params.quality ?? 'HIGH'}`
  const hit = streamCache.get(key)
  if (hit && Date.now() - hit.at < STREAM_CACHE_TTL_MS) {
    if (!hit.value.file || (await fsp.stat(hit.value.file).then((s) => s.size > 0, () => false))) {
      return hit.value
    }
    streamCache.delete(key)
  }

  let job = inFlight.get(key)
  if (!job) {
    job = resolveUncached(params)
    inFlight.set(key, job)
    job
      .then((value) => {
        if (streamCache.size > 200) streamCache.clear()
        streamCache.set(key, { at: Date.now(), value })
      })
      .catch(() => {})
      .finally(() => inFlight.delete(key))
  }
  return job
}

export function evictMusicStream(params: ResolveParams): void {
  streamCache.delete(`${params.source ?? 'tidal'}:${params.id}:${params.quality ?? 'HIGH'}`)
}

function parseRange(raw: string | undefined): { start: number; end: number | null } | 'unsupported' | null {
  if (!raw) return null
  const m = /^bytes=(\d+)-(\d*)$/.exec(raw.trim())
  if (!m) return 'unsupported'
  const start = Number(m[1])
  const end = m[2] ? Number(m[2]) : null
  if (!Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end < start))) return 'unsupported'
  return { start, end }
}

/** Serves a local cached audio file with full HTTP Range seeking support. */
export async function serveLocalAudioFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  mimeType: string,
): Promise<'complete' | 'client-gone' | 'upstream-error'> {
  const st = await fsp.stat(filePath).catch(() => null)
  if (!st?.isFile() || st.size <= 0) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Cached audio file unavailable.' }))
    }
    return 'upstream-error'
  }

  const size = st.size
  const parsed = parseRange(req.headers.range)
  const baseHeaders: OutgoingHttpHeaders = {
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  }

  if (parsed && parsed !== 'unsupported') {
    const start = parsed.start
    const end = parsed.end === null ? size - 1 : Math.min(parsed.end, size - 1)
    if (start >= size || end < start) {
      res.writeHead(416, { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` })
      res.end()
      return 'client-gone'
    }
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1,
    })
    if (req.method === 'HEAD') {
      res.end()
      return 'complete'
    }
    await pipeline(createReadStream(filePath, { start, end }), res).catch(() => {})
    return 'complete'
  }

  res.writeHead(200, { ...baseHeaders, 'Content-Length': size })
  if (req.method === 'HEAD') {
    res.end()
    return 'complete'
  }
  await pipeline(createReadStream(filePath), res).catch(() => {})
  return 'complete'
}

function parseContentRange(raw: string | null): { start: number; end: number; total: number | null } | null {
  if (!raw) return null
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(raw.trim())
  if (!m) return null
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? null : Number(m[3]) }
}

async function pumpBody(
  body: ReadableStream<Uint8Array>,
  res: ServerResponse,
  isClosed: () => boolean,
): Promise<boolean> {
  const reader = body.getReader()
  try {
    for (;;) {
      if (isClosed()) {
        await reader.cancel().catch(() => {})
        return false
      }
      const { done, value } = await reader.read()
      if (done) return true
      if (!value?.byteLength) continue
      let ok = false
      try {
        ok = res.write(value)
      } catch {
        await reader.cancel().catch(() => {})
        return false
      }
      if (ok) continue
      let timer: ReturnType<typeof setTimeout> | undefined
      const drained = await Promise.race([
        once(res, 'drain').then(() => true),
        once(res, 'close').then(() => false),
        new Promise<boolean>((r) => {
          timer = setTimeout(() => r(false), DRAIN_TIMEOUT_MS)
        }),
      ]).finally(() => clearTimeout(timer))
      if (!drained) {
        await reader.cancel().catch(() => {})
        return false
      }
    }
  } finally {
    reader.releaseLock()
  }
}

async function fetchChunk(url: string, range: string, outerSignal: AbortSignal): Promise<Response> {
  const ctrl = new AbortController()
  const onAbort = () => ctrl.abort()
  outerSignal.addEventListener('abort', onAbort, { once: true })
  if (outerSignal.aborted) ctrl.abort()
  const timer = setTimeout(() => ctrl.abort(), CHUNK_TIMEOUT_MS)
  try {
    return await fetch(url, { headers: { Range: range }, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
    outerSignal.removeEventListener('abort', onAbort)
  }
}

/** Streams an upstream audio URL in bounded range chunks with seeking & clean disconnect abort. */
export async function proxyUpstreamRanged(
  req: IncomingMessage,
  res: ServerResponse,
  upstreamUrl: string,
  fallbackContentType = 'audio/mp4',
): Promise<'complete' | 'client-gone' | 'upstream-error'> {
  const abort = new AbortController()
  let closed = false
  const markClosed = () => {
    closed = true
    abort.abort()
  }
  req.once('close', markClosed)
  res.once('close', markClosed)

  const wanted = parseRange(req.headers.range)
  const first =
    wanted === 'unsupported'
      ? { start: 0, end: null as number | null, passthrough: req.headers.range! }
      : { start: wanted?.start ?? 0, end: wanted?.end ?? null, passthrough: null as string | null }
  const rangeFor = (from: number, to: number | null) => `bytes=${from}-${to === null ? '' : to}`
  const chunkEnd = (from: number) =>
    first.end === null ? from + CHUNK_BYTES - 1 : Math.min(from + CHUNK_BYTES - 1, first.end)

  let head: Response
  try {
    head = await fetchChunk(upstreamUrl, first.passthrough ?? rangeFor(first.start, chunkEnd(first.start)), abort.signal)
  } catch {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: 'Audio stream upstream unreachable.' }))
    }
    return 'upstream-error'
  }

  if (head.status === 416) {
    await head.body?.cancel().catch(() => {})
    res.writeHead(416, { ...(head.headers.get('content-range') ? { 'Content-Range': head.headers.get('content-range')! } : {}) })
    res.end()
    return 'upstream-error'
  }
  if (!head.ok || !head.body) {
    await head.body?.cancel().catch(() => {})
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: `Audio stream returned HTTP ${head.status}.` }))
    }
    return 'upstream-error'
  }

  const rawType = head.headers.get('content-type')
  const mediaType = rawType?.split(';')[0]?.trim().toLowerCase()
  const contentType =
    (mediaType && mediaType !== 'application/octet-stream' ? rawType : null) ||
    fallbackContentType ||
    'audio/mp4'

  const baseHeaders: OutgoingHttpHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': head.headers.get('accept-ranges') || 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  }

  const cr = head.status === 206 ? parseContentRange(head.headers.get('content-range')) : null
  if (head.status !== 206 || !cr || first.passthrough !== null) {
    const h: OutgoingHttpHeaders = { ...baseHeaders }
    if (head.status === 206 && head.headers.get('content-range')) h['Content-Range'] = head.headers.get('content-range')!
    if (head.headers.get('content-length')) h['Content-Length'] = head.headers.get('content-length')!
    res.writeHead(head.status, h)
    if (req.method === 'HEAD') {
      await head.body.cancel().catch(() => {})
      res.end()
      return 'complete'
    }
    const ok = await pumpBody(head.body, res, () => closed)
    if (ok) res.end()
    else res.destroy()
    return ok ? 'complete' : 'client-gone'
  }

  const total = cr.total
  const lastByte =
    first.end !== null
      ? total !== null ? Math.min(first.end, total - 1) : first.end
      : total !== null ? total - 1 : null

  const h: OutgoingHttpHeaders = { ...baseHeaders }
  if (wanted === null) {
    if (total !== null) h['Content-Length'] = String(total)
    res.writeHead(200, h)
  } else {
    h['Content-Range'] = `bytes ${first.start}-${lastByte ?? ''}/${total ?? '*'}`
    if (lastByte !== null) h['Content-Length'] = String(lastByte - first.start + 1)
    res.writeHead(206, h)
  }

  if (req.method === 'HEAD') {
    await head.body.cancel().catch(() => {})
    res.end()
    return 'complete'
  }

  let current: Response | null = head
  let expected: { start: number; end: number; total: number | null } | null = cr
  let pos = first.start
  try {
    for (;;) {
      if (!current?.body || !expected) break
      const delivered = await pumpBody(current.body, res, () => closed)
      current = null
      if (!delivered) {
        res.destroy()
        return 'client-gone'
      }
      pos = expected.end + 1
      if ((lastByte !== null && pos > lastByte) || (expected.total !== null && pos >= expected.total)) {
        res.end()
        return 'complete'
      }
      if (closed) {
        res.destroy()
        return 'client-gone'
      }
      const nextEnd = lastByte === null ? pos + CHUNK_BYTES - 1 : Math.min(pos + CHUNK_BYTES - 1, lastByte)
      current = await fetchChunk(upstreamUrl, rangeFor(pos, nextEnd), abort.signal).catch(() => null)
      if (!current) break
      if (current.status === 416 && lastByte === null) {
        await current.body?.cancel().catch(() => {})
        res.end()
        return 'complete'
      }
      expected = current.status === 206 ? parseContentRange(current.headers.get('content-range')) : null
      if (!current.ok || !current.body || !expected || expected.start !== pos) {
        await current.body?.cancel().catch(() => {})
        break
      }
    }
  } finally {
    if (current?.body) await current.body.cancel().catch(() => {})
  }

  res.destroy()
  return 'upstream-error'
}
