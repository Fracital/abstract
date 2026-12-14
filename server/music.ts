import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'

import { deezerPreview, deezerSearch, downloadsEnabled, downloadTrack } from './deezer.ts'

const FORWARDED = ['range', 'accept', 'accept-encoding', 'if-none-match', 'if-modified-since', 'if-range', 'content-type']

export const DEFAULT_MUSIC_UPSTREAM = 'http://localhost:2010'
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
const AUDIUS_BASE = 'https://api.audius.co/v1'
const OPENVERSE_BASE = 'https://api.openverse.org/v1/audio/'
const RADIO_BASE = 'https://de1.api.radio-browser.info/json/stations'

export type MusicSource = 'deezer' | 'audius' | 'openverse' | 'archive' | 'radio'

type TrackItem = {
  id: number | string
  title: string
  artist: string
  album?: string
  artwork: string
  duration: number
  explicit?: boolean
  source: MusicSource
}

const searchCache = new Map<string, { at: number; items: TrackItem[] }>()
const streamCache = new Map<string, { at: number; url: string }>()
const browseCache = new Map<string, { at: number; data: { rows: Record<string, TrackItem[]>; albums: unknown[] } }>()
const CACHE_TTL_MS = 10 * 60 * 1000

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}

function parseSource(raw: string | null): MusicSource {
  const s = (raw ?? '').toLowerCase()
  if (s === 'deezer' || s === 'openverse' || s === 'archive' || s === 'radio' || s === 'audius') return s
  return 'audius'
}

function cacheStream(key: string, url: string) {
  if (streamCache.size > 1500) streamCache.delete(streamCache.keys().next().value!)
  streamCache.set(key, { at: Date.now(), url })
}

// --- Audius (1M+ full-length tracks, free, no API key) ---

type AudiusTrack = {
  id: string
  title?: string
  duration?: number
  user?: { name?: string }
  artwork?: { '480x480'?: string; '150x150'?: string; '1000x1000'?: string }
  genre?: string
}

function mapAudiusTrack(t: AudiusTrack): TrackItem {
  return {
    id: t.id,
    title: t.title || 'Untitled',
    artist: t.user?.name || 'Unknown Artist',
    album: t.genre || '',
    artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || t.artwork?.['1000x1000'] || '',
    duration: Number(t.duration) || 0,
    source: 'audius',
  }
}

async function searchAudius(query: string, limit = 30): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `audius:${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const url = `${AUDIUS_BASE}/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}`
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return []
  const data = (await res.json()) as { data?: AudiusTrack[] }
  const items = (data.data ?? []).filter((t) => t.id).map(mapAudiusTrack)
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function trendingAudius(genre?: string, limit = 16): Promise<TrackItem[]> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (genre) params.set('genre', genre)
  const res = await fetch(`${AUDIUS_BASE}/tracks/trending?${params}`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return []
  const data = (await res.json()) as { data?: AudiusTrack[] }
  return (data.data ?? []).filter((t) => t.id).map(mapAudiusTrack)
}

function resolveAudiusStream(id: string): string {
  return `${AUDIUS_BASE}/tracks/${encodeURIComponent(id)}/stream`
}

// --- Openverse Audio (millions of CC full-length songs, free, no API key) ---

type OpenverseTrack = {
  id: string
  title?: string
  creator?: string
  url?: string
  thumbnail?: string
  duration?: number
  audio_set?: { title?: string }
}

async function searchOpenverse(query: string, limit = 30): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `openverse:${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const params = new URLSearchParams({
    q: query.trim(),
    category: 'music',
    page_size: String(Math.min(20, limit)),
  })
  const res = await fetch(`${OPENVERSE_BASE}?${params}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as { results?: OpenverseTrack[] }
  const items: TrackItem[] = (data.results ?? [])
    .filter((t) => t.id && t.url)
    .map((t) => {
      cacheStream(`openverse:${t.id}`, t.url!)
      return {
        id: t.id,
        title: t.title || 'Untitled',
        artist: t.creator || 'Openverse Artist',
        album: t.audio_set?.title || 'Openverse',
        artwork: t.thumbnail || '',
        duration: t.duration ? Math.round(t.duration / 1000) : 0,
        source: 'openverse',
      }
    })
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function resolveOpenverseStream(id: string): Promise<string | null> {
  const cacheKey = `openverse:${id}`
  const hit = streamCache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.url

  const res = await fetch(`${OPENVERSE_BASE}${encodeURIComponent(id)}/`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as { url?: string }
  if (!data.url) return null
  cacheStream(cacheKey, data.url)
  return data.url
}

// --- Internet Archive (millions of full-length audio recordings, free, no API key) ---

async function searchArchive(query: string, limit = 30): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `archive:${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const q = `mediatype:audio AND (${query.trim()})`
  const params = new URLSearchParams({
    q,
    rows: String(limit),
    output: 'json',
  })
  params.append('fl[]', 'identifier')
  params.append('fl[]', 'title')
  params.append('fl[]', 'creator')
  const res = await fetch(`https://archive.org/advancedsearch.php?${params}`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as {
    response?: { docs?: { identifier?: string; title?: string | string[]; creator?: string | string[] }[] }
  }
  const items: TrackItem[] = (data.response?.docs ?? [])
    .filter((d) => d.identifier)
    .map((d) => {
      const id = d.identifier!
      const title = Array.isArray(d.title) ? d.title[0] : d.title
      const creator = Array.isArray(d.creator) ? d.creator[0] : d.creator
      return {
        id,
        title: title || id,
        artist: creator || 'Internet Archive',
        album: 'Internet Archive',
        artwork: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        duration: 0,
        source: 'archive',
      }
    })
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function resolveArchiveStream(id: string): Promise<string | null> {
  const cacheKey = `archive:${id}`
  const hit = streamCache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.url

  const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as { files?: { name?: string; format?: string }[] }
  const files = data.files ?? []
  const preferred =
    files.find((f) => f.name && /\.mp3$/i.test(f.name) && /vbr mp3/i.test(f.format ?? '')) ??
    files.find((f) => f.name && /\.mp3$/i.test(f.name)) ??
    files.find((f) => f.name && /\.(ogg|m4a|flac|wav)$/i.test(f.name))
  if (!preferred?.name) return null
  const url = `https://archive.org/download/${encodeURIComponent(id)}/${preferred.name
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
  cacheStream(cacheKey, url)
  return url
}

// --- Radio Browser (40k+ live 24/7 radio streams, free, no API key) ---

type RadioStation = {
  stationuuid?: string
  name?: string
  country?: string
  tags?: string
  favicon?: string
  url_resolved?: string
  url?: string
}

async function searchRadio(query: string, limit = 30): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `radio:${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const params = new URLSearchParams({
    name: query.trim(),
    limit: String(limit),
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
  })
  const res = await fetch(`${RADIO_BASE}/search?${params}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as RadioStation[]
  const items: TrackItem[] = (data ?? [])
    .filter((s) => s.stationuuid && (s.url_resolved || s.url))
    .map((s) => {
      const stream = s.url_resolved || s.url!
      cacheStream(`radio:${s.stationuuid}`, stream)
      return {
        id: s.stationuuid!,
        title: (s.name || 'Live Radio').trim(),
        artist: s.country || s.tags?.split(',')[0] || 'Live Radio',
        album: 'Live Radio',
        artwork: s.favicon || '',
        duration: 0,
        source: 'radio',
      }
    })
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function resolveRadioStream(id: string): Promise<string | null> {
  const cacheKey = `radio:${id}`
  const hit = streamCache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.url

  const res = await fetch(`${RADIO_BASE}/byuuid/${encodeURIComponent(id)}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as RadioStation[]
  const stream = data[0]?.url_resolved || data[0]?.url
  if (!stream) return null
  cacheStream(cacheKey, stream)
  return stream
}

// --- Unified search, browse, and stream ---

async function searchDeezer(query: string, limit: number) {
  const songs = await deezerSearch(query, limit)
  for (const song of songs) {
    if (song.preview) cacheStream(`deezer:${song.id}`, song.preview)
  }
  return songs
}

async function searchSource(source: MusicSource, query: string, limit: number): Promise<TrackItem[]> {
  switch (source) {
    case 'deezer':
      return searchDeezer(query, limit)
    case 'audius':
      return searchAudius(query, limit)
    case 'openverse':
      return searchOpenverse(query, limit)
    case 'archive':
      return searchArchive(query, limit)
    case 'radio':
      return searchRadio(query, limit)
  }
}

async function browseSource(source: MusicSource): Promise<{ rows: Record<string, TrackItem[]>; albums: unknown[] }> {
  const hit = browseCache.get(source)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data

  const rows: Record<string, TrackItem[]> = {}
  if (source === 'deezer') {
    const artists = ['SZA', 'Daft Punk', 'Radiohead', 'Bad Bunny']
    const picks = await Promise.all(artists.map(artist =>
      searchDeezer(`artist:"${artist}"`, 10).catch(() => []),
    ))
    artists.forEach((artist, i) => { rows[artist] = picks[i] })
    if (!picks.some(tracks => tracks.length)) throw new Error('No previews')
  } else if (source === 'audius') {
    const [hits, pop, hiphop, electronic, rock, rnb] = await Promise.all([
      trendingAudius(undefined, 12).catch(() => []),
      trendingAudius('Pop', 12).catch(() => []),
      trendingAudius('Hip-Hop/Rap', 12).catch(() => []),
      trendingAudius('Electronic', 12).catch(() => []),
      trendingAudius('Rock', 12).catch(() => []),
      trendingAudius('R&B/Soul', 12).catch(() => []),
    ])
    rows.hits = hits
    rows.pop = pop
    rows.hiphop = hiphop
    rows.electronic = electronic
    rows.rock = rock
    rows.rnb = rnb
  } else if (source === 'openverse') {
    const [hits, pop, hiphop, electronic, rock, chill] = await Promise.all([
      searchOpenverse('pop', 12).catch(() => []),
      searchOpenverse('pop', 12).catch(() => []),
      searchOpenverse('hip hop', 12).catch(() => []),
      searchOpenverse('electronic', 12).catch(() => []),
      searchOpenverse('rock', 12).catch(() => []),
      searchOpenverse('lofi', 12).catch(() => []),
    ])
    rows.hits = hits
    rows.pop = pop
    rows.hiphop = hiphop
    rows.electronic = electronic
    rows.rock = rock
    rows.chill = chill
  } else if (source === 'archive') {
    const [hits, pop, rock, electronic, chill] = await Promise.all([
      searchArchive('music', 12).catch(() => []),
      searchArchive('pop music', 12).catch(() => []),
      searchArchive('rock', 12).catch(() => []),
      searchArchive('electronic', 12).catch(() => []),
      searchArchive('ambient', 12).catch(() => []),
    ])
    rows.hits = hits
    rows.pop = pop
    rows.rock = rock
    rows.electronic = electronic
    rows.chill = chill
  } else {
    const [hits, pop, hiphop, electronic, rock, chill] = await Promise.all([
      searchRadio('hits', 12).catch(() => []),
      searchRadio('pop', 12).catch(() => []),
      searchRadio('hip hop', 12).catch(() => []),
      searchRadio('electronic', 12).catch(() => []),
      searchRadio('rock', 12).catch(() => []),
      searchRadio('lofi', 12).catch(() => []),
    ])
    rows.hits = hits
    rows.pop = pop
    rows.hiphop = hiphop
    rows.electronic = electronic
    rows.rock = rock
    rows.chill = chill
  }

  const data = { rows, albums: [] }
  browseCache.set(source, { at: Date.now(), data })
  return data
}

function isAllowedArtHost(hostname: string): boolean {
  const h = hostname.toLowerCase()
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h === '::1' ||
    h === '0.0.0.0' ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return false
  }
  return h.includes('.')
}

function pipeRemoteAudio(audioUrl: string, request: IncomingMessage, response: ServerResponse, redirects = 0) {
  if (redirects > 5) {
    if (!response.headersSent) sendJson(response, 502, { error: 'too many redirects' })
    return
  }
  const target = new URL(audioUrl)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = { 'user-agent': BROWSER_UA }
  for (const name of ['range', 'if-range']) {
    const val = request.headers[name]
    if (typeof val === 'string') headers[name] = val
  }
  const outgoing = send(target, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers }, (incoming) => {
    if (incoming.statusCode && incoming.statusCode >= 300 && incoming.statusCode < 400 && incoming.headers.location) {
      incoming.resume()
      pipeRemoteAudio(new URL(incoming.headers.location, target).toString(), request, response, redirects + 1)
      return
    }
    const outHeaders: Record<string, string | string[]> = {}
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = incoming.headers[key]
      if (v) outHeaders[key] = v
    }
    outHeaders['cache-control'] = 'private, no-store'
    response.writeHead(incoming.statusCode ?? 200, outHeaders)
    incoming.pipe(response)
  })
  outgoing.on('error', () => {
    if (response.headersSent) return void response.destroy()
    sendJson(response, 502, { error: 'upstream audio stream failed' })
  })
  response.on('close', () => outgoing.destroy())
  outgoing.end()
}

export function proxyMusic(upstream: string, request: IncomingMessage, response: ServerResponse, isAdmin: () => boolean) {
  const parsed = new URL(request.url ?? '/', 'http://localhost')

  if (parsed.pathname === '/api/music/deezer') {
    const enabled = downloadsEnabled() && isAdmin()
    if (request.method === 'GET') return sendJson(response, 200, { enabled })
    if (!enabled || request.method !== 'POST' || request.headers['x-music-action'] !== 'download') {
      return sendJson(response, 403, { error: 'downloads unavailable' })
    }
    const id = parsed.searchParams.get('id') ?? ''
    if (!/^[1-9]\d{0,14}$/.test(id)) return sendJson(response, 400, { error: 'invalid track' })
    void downloadTrack(Number(id)).then(
      () => sendJson(response, 200, { saved: true }),
      () => sendJson(response, 502, { error: 'download failed' }),
    )
    return
  }

  if (parsed.pathname === '/api/music/art') {
    const rawUrl = parsed.searchParams.get('u') ?? ''
    try {
      const imgUrl = new URL(rawUrl)
      if ((imgUrl.protocol === 'https:' || imgUrl.protocol === 'http:') && isAllowedArtHost(imgUrl.hostname)) {
        pipeRemoteAudio(imgUrl.toString(), request, response)
        return
      }
    } catch {}
    sendJson(response, 400, { error: 'invalid artwork url' })
    return
  }

  if (parsed.pathname === '/api/music/browse') {
    const source = parseSource(parsed.searchParams.get('source'))
    void (async () => {
      try {
        const data = await browseSource(source)
        sendJson(response, 200, data)
      } catch {
        sendJson(response, 502, { error: `${source} browse failed` })
      }
    })()
    return
  }

  if (parsed.pathname === '/api/music/search') {
    const q = (parsed.searchParams.get('q') ?? '').trim()
    const source = parseSource(parsed.searchParams.get('source'))
    const limit = Math.min(50, Math.max(1, Number(parsed.searchParams.get('limit')) || 30))
    void (async () => {
      try {
        const items = await searchSource(source, q, limit)
        sendJson(response, 200, { items, albums: [], artists: [] })
      } catch {
        sendJson(response, 502, { error: `${source} search failed` })
      }
    })()
    return
  }

  if (parsed.pathname === '/api/music/stream') {
    const source = parseSource(parsed.searchParams.get('source'))
    const id = parsed.searchParams.get('id') ?? ''
    const title = parsed.searchParams.get('title') ?? ''
    const artist = parsed.searchParams.get('artist') ?? ''
    void (async () => {
      try {
        let audioUrl: string | null = null
        if (source === 'deezer' && downloadsEnabled()) {
          if (request.method !== 'GET' && request.method !== 'HEAD') return sendJson(response, 405, { error: 'invalid method' })
          if (!/^[1-9]\d{0,14}$/.test(id)) return sendJson(response, 400, { error: 'invalid track' })
          if (request.headers['sec-fetch-site'] === 'cross-site') return sendJson(response, 403, { error: 'invalid origin' })
          audioUrl = await downloadTrack(Number(id))
          if (response.destroyed) return
        } else if (source === 'deezer') {
          const cached = streamCache.get(`deezer:${id}`)
          audioUrl = cached && Date.now() - cached.at < CACHE_TTL_MS ? cached.url : await deezerPreview(id)
        } else if (source === 'audius' && id) {
          audioUrl = resolveAudiusStream(id)
        } else if (source === 'openverse' && id) {
          audioUrl = await resolveOpenverseStream(id)
        } else if (source === 'archive' && id) {
          audioUrl = await resolveArchiveStream(id)
        } else if (source === 'radio' && id) {
          audioUrl = await resolveRadioStream(id)
        } else if (title || artist) {
          const items = await searchAudius(`${title} ${artist}`.trim(), 1)
          if (items[0]) audioUrl = resolveAudiusStream(String(items[0].id))
        }
        if (!audioUrl) return sendJson(response, 404, { error: `track not available on ${source}` })
        pipeRemoteAudio(audioUrl, request, response)
      } catch {
        sendJson(response, 502, { error: `${source} stream failed` })
      }
    })()
    return
  }

  const target = new URL(request.url ?? '/', upstream)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = {}
  for (const name of FORWARDED) {
    const value = request.headers[name]
    if (typeof value === 'string') headers[name] = value
  }
  const outgoing = send(target, { method: request.method, headers }, (incoming) => {
    response.writeHead(incoming.statusCode ?? 502, incoming.headers)
    incoming.pipe(response)
  })
  outgoing.on('error', () => {
    if (response.headersSent) return void response.destroy()
    sendJson(response, 502, { error: "the music server isn't reachable" })
  })
  response.on('close', () => outgoing.destroy())
  request.pipe(outgoing)
}
