import crypto from 'node:crypto'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ClientTrack } from './music-tidal.ts'

const SC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
const SC_CLIENT_ID_RE = /client_id\s*[:=]\s*["']([A-Za-z0-9]{20,40})["']/
const TIMEOUT_MS = 6000
const CACHE_DIR = path.join(os.tmpdir(), 'abstract-music-sc-cache')
const MAX_CACHE_BYTES = 250 * 1024 * 1024

let cachedClientId: string | null = null
let clientIdExpiry = 0

async function extractClientId(): Promise<string> {
  const envId = process.env.SOUNDCLOUD_CLIENT_ID?.trim()
  if (envId) return envId

  const htmlRes = await fetch('https://soundcloud.com/', {
    headers: { 'User-Agent': SC_UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!htmlRes.ok) throw new Error(`SoundCloud home HTTP ${htmlRes.status}`)
  const html = await htmlRes.text()
  const assets = [...html.matchAll(/src="(https:\/\/a-v2\.(?:sndcdn|soundcloud)\.com\/assets\/[^"]+\.js)"/g)]
    .map((m) => m[1])
    .reverse()

  for (const jsUrl of assets.slice(0, 6)) {
    try {
      const jsRes = await fetch(jsUrl, {
        headers: { 'User-Agent': SC_UA },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!jsRes.ok) continue
      const match = (await jsRes.text()).match(SC_CLIENT_ID_RE)
      if (match?.[1]) return match[1]
    } catch {}
  }
  throw new Error('Could not extract SoundCloud client_id')
}

async function getClientId(): Promise<string> {
  if (cachedClientId && Date.now() < clientIdExpiry) return cachedClientId
  cachedClientId = await extractClientId()
  clientIdExpiry = Date.now() + 60 * 60_000
  return cachedClientId
}

interface SoundcloudTranscoding {
  url: string
  preset?: string
  format?: { protocol?: 'progressive' | 'hls'; mime_type?: string }
}

interface SoundcloudTrack {
  id: number
  title: string
  user?: { username?: string; avatar_url?: string }
  artwork_url?: string
  duration?: number
  full_duration?: number
  policy?: string
  genre?: string
  explicit?: boolean
  track_authorization?: string
  media?: { transcodings?: SoundcloudTranscoding[] }
}

function artworkUrl(url?: string): string {
  if (!url) return ''
  return url.replace(/-(t500x500|large|original)/, '-t500x500')
}

async function scFetchJson<T>(apiPath: string, params: Record<string, string | number> = {}): Promise<T> {
  const clientId = await getClientId()
  const u = new URL(apiPath, 'https://api-v2.soundcloud.com')
  u.searchParams.set('client_id', clientId)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v))

  const res = await fetch(u.toString(), {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'User-Agent': SC_UA,
      Accept: 'application/json',
      Origin: 'https://soundcloud.com',
      Referer: 'https://soundcloud.com/',
    },
  })
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) cachedClientId = null
    throw new Error(`SoundCloud HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

export async function soundcloudSearch(query: string, limit: number): Promise<ClientTrack[]> {
  const data = await scFetchJson<{ collection?: SoundcloudTrack[] }>('/search/tracks', {
    q: query,
    limit,
  })
  return (data.collection ?? [])
    .filter((t) => t?.id)
    .map((t) => ({
      id: String(t.id),
      title: t.title || 'Untitled',
      artist: t.user?.username || 'Unknown Artist',
      album: t.genre || 'SoundCloud',
      artwork: artworkUrl(t.artwork_url || t.user?.avatar_url),
      duration: Math.floor((t.duration || 0) / 1000),
      explicit: Boolean(t.explicit),
      source: 'soundcloud' as const,
    }))
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function isRemixOrEdit(title: string): boolean {
  return /\b(remix|edit|bootleg|flip|mashup|slowed|reverb|sped up|nightcore|cover|karaoke|instrumental|8d)\b/i.test(title)
}

function scoreCandidate(t: SoundcloudTrack, wantArtist: string, wantTitle: string, wantDuration?: number): number {
  const transcodings = t.media?.transcodings ?? []
  if (!transcodings.length) return -1000
  const durSec = Math.floor((t.duration || 0) / 1000)
  const fullSec = Math.floor((t.full_duration || t.duration || 0) / 1000)
  let score = 0

  // Strongly prefer full-length streams over 30s Go+ snips
  const isSnip = t.policy === 'SNIP' || (durSec <= 32 && fullSec > 45)
  if (!isSnip && durSec >= 45) score += 80
  else if (isSnip) score -= 60

  const candTitle = norm(t.title || '')
  const candArtist = norm(t.user?.username || '')
  const wt = norm(wantTitle)
  const wa = norm(wantArtist).split(/\s+/)[0] || ''

  if (candTitle === wt) score += 50
  else if (wt && (candTitle.includes(wt) || wt.includes(candTitle))) score += 30
  if (wa && (candArtist.includes(wa) || candTitle.includes(wa))) score += 25

  if (!isRemixOrEdit(wantTitle) && isRemixOrEdit(t.title || '')) score -= 35

  if (wantDuration && durSec > 0) {
    const diff = Math.abs(wantDuration - durSec)
    if (diff <= 5) score += 30
    else if (diff <= 15) score += 15
    else if (diff > 60) score -= 25
  }

  return score
}

async function pruneCache() {
  try {
    const names = await fsp.readdir(CACHE_DIR)
    const entries: { file: string; size: number; mtime: number }[] = []
    let total = 0
    for (const name of names) {
      if (name.includes('.tmp.')) continue
      const file = path.join(CACHE_DIR, name)
      const st = await fsp.stat(file).catch(() => null)
      if (!st?.isFile()) continue
      total += st.size
      entries.push({ file, size: st.size, mtime: st.mtimeMs })
    }
    if (total <= MAX_CACHE_BYTES) return
    entries.sort((a, b) => a.mtime - b.mtime)
    for (const e of entries) {
      if (total <= MAX_CACHE_BYTES * 0.75) break
      await fsp.rm(e.file, { force: true }).catch(() => {})
      total -= e.size
    }
  } catch {}
}

async function fetchSegmentBuffers(urls: string[], concurrency = 8): Promise<Buffer[]> {
  const results = new Array<Buffer>(urls.length)
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
    while (next < urls.length) {
      const idx = next++
      const res = await fetch(urls[idx], {
        headers: { 'User-Agent': SC_UA },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`Segment ${idx} HTTP ${res.status}`)
      results[idx] = Buffer.from(await res.arrayBuffer())
    }
  })
  await Promise.all(workers)
  return results
}

const pendingHls = new Map<string, Promise<{ file: string; mimeType: string }>>()

async function assembleHlsToFile(trackId: number, m3u8Url: string, mimeType: string): Promise<{ file: string; mimeType: string }> {
  const isMp4 = mimeType.includes('mp4')
  const ext = isMp4 ? '.m4a' : '.mp3'
  const outMime = isMp4 ? 'audio/mp4' : 'audio/mpeg'
  const finalPath = path.join(CACHE_DIR, `sc-${trackId}${ext}`)

  const cached = await fsp.stat(finalPath).then((s) => s.size > 0, () => false)
  if (cached) return { file: finalPath, mimeType: outMime }

  const key = `${trackId}${ext}`
  const existing = pendingHls.get(key)
  if (existing) return existing

  const job = (async () => {
    await fsp.mkdir(CACHE_DIR, { recursive: true })
    const m3u8Res = await fetch(m3u8Url, {
      headers: { 'User-Agent': SC_UA },
      signal: AbortSignal.timeout(10_000),
    })
    if (!m3u8Res.ok) throw new Error(`HLS playlist HTTP ${m3u8Res.status}`)
    const text = await m3u8Res.text()

    const urls: string[] = []
    const initMatch = text.match(/#EXT-X-MAP:URI="([^"]+)"/)
    if (initMatch?.[1]) urls.push(new URL(initMatch[1], m3u8Url).href)
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      urls.push(new URL(line, m3u8Url).href)
    }
    if (!urls.length) throw new Error('Empty HLS playlist')

    const parts = await fetchSegmentBuffers(urls, 8)
    const tmp = path.join(CACHE_DIR, `sc-${trackId}.${crypto.randomBytes(4).toString('hex')}.tmp${ext}`)
    await fsp.writeFile(tmp, Buffer.concat(parts))
    await fsp.rename(tmp, finalPath)
    void pruneCache()
    return { file: finalPath, mimeType: outMime }
  })()

  pendingHls.set(key, job)
  job.catch(() => {}).finally(() => pendingHls.delete(key))
  return job
}

export interface SoundcloudAudioResult {
  url?: string
  file?: string
  mimeType: string
  source: 'soundcloud'
}

/** Resolves full-length playable audio from SoundCloud (progressive or assembled fMP4/MP3 HLS). */
export async function resolveSoundcloudAudio(opts: {
  trackId?: string
  artist?: string
  title?: string
  duration?: number
}): Promise<SoundcloudAudioResult> {
  const clientId = await getClientId()
  let track: SoundcloudTrack | null = null

  if (opts.trackId && /^\d{1,15}$/.test(opts.trackId)) {
    track = await scFetchJson<SoundcloudTrack>(`/tracks/${opts.trackId}`).catch(() => null)
  }

  if (!track) {
    const query = [opts.artist, opts.title].filter(Boolean).join(' ').trim()
    if (!query) throw new Error('Missing artist/title for SoundCloud stream resolution')
    const data = await scFetchJson<{ collection?: SoundcloudTrack[] }>('/search/tracks', {
      q: query,
      limit: 12,
    })
    const candidates = data.collection ?? []
    if (!candidates.length) throw new Error('No SoundCloud tracks found')

    let best = candidates[0]
    let bestScore = -Infinity
    for (const cand of candidates) {
      const s = scoreCandidate(cand, opts.artist || '', opts.title || '', opts.duration)
      if (s > bestScore) {
        bestScore = s
        best = cand
      }
    }
    track = best
  }

  const transcodings = track.media?.transcodings ?? []
  const auth = track.track_authorization ? `&track_authorization=${encodeURIComponent(track.track_authorization)}` : ''
  const isSnip = track.policy === 'SNIP'

  // Pick best transcoding: prefer progressive MP3 if full-length, else AAC 160k/96k fMP4 HLS, else MP3 HLS
  const ordered = [
    ...(!isSnip ? transcodings.filter((t) => t.format?.protocol === 'progressive') : []),
    ...transcodings.filter((t) => t.format?.protocol === 'hls' && t.preset === 'aac_160k'),
    ...transcodings.filter((t) => t.format?.protocol === 'hls' && t.format?.mime_type?.includes('mp4') && t.preset !== 'aac_160k'),
    ...transcodings.filter((t) => t.format?.protocol === 'hls' && t.format?.mime_type?.includes('mpeg') && !t.format?.mime_type?.includes('mpegurl')),
    ...transcodings.filter((t) => t.format?.protocol === 'progressive'),
  ]

  for (const tc of ordered) {
    try {
      const sep = tc.url.includes('?') ? '&' : '?'
      const res = await fetch(`${tc.url}${sep}client_id=${clientId}${auth}`, {
        headers: { 'User-Agent': SC_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!res.ok) continue
      const { url } = (await res.json()) as { url?: string }
      if (!url) continue

      if (tc.format?.protocol === 'progressive') {
        return { url, mimeType: tc.format.mime_type || 'audio/mpeg', source: 'soundcloud' }
      }
      const assembled = await assembleHlsToFile(track.id, url, tc.format?.mime_type || 'audio/mp4')
      return { file: assembled.file, mimeType: assembled.mimeType, source: 'soundcloud' }
    } catch {
      continue
    }
  }

  throw new Error('No playable SoundCloud transcoding available')
}
