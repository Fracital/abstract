import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { deezerPreview, deezerSearch } from './deezer.ts'

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
const AUDIUS_BASE = 'https://api.audius.co/v1'
const OPENVERSE_BASE = 'https://api.openverse.org/v1/audio/'
const RADIO_BASE = 'https://de1.api.radio-browser.info/json/stations'

export type MusicSource = 'deezer' | 'audius' | 'openverse' | 'archive' | 'radio'

export type TrackItem = {
  id: string
  title: string
  artist: string
  album: string
  artwork: string
  duration: number
  source: MusicSource
}

const searchCache = new Map<string, { at: number; items: TrackItem[] }>()
const streamCache = new Map<string, { at: number; url: string }>()
const browseCache = new Map<string, { at: number; rows: Record<string, TrackItem[]> }>()
const TTL = 10 * 60 * 1000

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function parseSource(raw: string | null): MusicSource {
  const s = (raw ?? '').toLowerCase()
  if (s === 'audius' || s === 'openverse' || s === 'archive' || s === 'radio') return s
  return 'deezer'
}

function cacheStream(key: string, url: string) {
  if (streamCache.size > 1500) streamCache.delete(streamCache.keys().next().value!)
  streamCache.set(key, { at: Date.now(), url })
}

async function searchDeezer(query: string, limit: number): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `deezer:${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items

  const songs = await deezerSearch(query, limit)
  const items = songs.map(({ preview, ...track }) => {
    cacheStream(`deezer:${track.id}`, preview)
    return track
  })
  searchCache.set(key, { at: Date.now(), items })
  return items
}

type AudiusTrack = {
  id: string
  title?: string
  duration?: number
  user?: { name?: string }
  artwork?: { '480x480'?: string; '150x150'?: string; '1000x1000'?: string }
  genre?: string
}

function mapAudius(t: AudiusTrack): TrackItem {
  return {
    id: String(t.id),
    title: t.title || 'Untitled',
    artist: t.user?.name || 'Unknown Artist',
    album: t.genre || 'Audius',
    artwork: t.artwork?.['480x480'] || t.artwork?.['150x150'] || t.artwork?.['1000x1000'] || '',
    duration: Number(t.duration) || 0,
    source: 'audius',
  }
}

async function searchAudius(q: string, limit = 24): Promise<TrackItem[]> {
  if (!q.trim()) return []
  const key = `audius:${q.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items
  const res = await fetch(`${AUDIUS_BASE}/tracks/search?query=${encodeURIComponent(q)}&limit=${limit}`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as { data?: AudiusTrack[] }
  const items = (data.data ?? []).filter((t) => t.id).map(mapAudius)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function trendingAudius(genre?: string, limit = 16): Promise<TrackItem[]> {
  const p = new URLSearchParams({ limit: String(limit) })
  if (genre) p.set('genre', genre)
  const res = await fetch(`${AUDIUS_BASE}/tracks/trending?${p}`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return []
  const data = (await res.json()) as { data?: AudiusTrack[] }
  return (data.data ?? []).filter((t) => t.id).map(mapAudius)
}

async function searchOpenverse(q: string, limit = 20): Promise<TrackItem[]> {
  if (!q.trim()) return []
  const key = `openverse:${q.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items
  const p = new URLSearchParams({ q: q.trim(), category: 'music', page_size: String(Math.min(20, limit)) })
  const res = await fetch(`${OPENVERSE_BASE}?${p}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as {
    results?: { id: string; title?: string; creator?: string; url?: string; thumbnail?: string; duration?: number }[]
  }
  const items: TrackItem[] = (data.results ?? [])
    .filter((t) => t.id && t.url)
    .map((t) => {
      cacheStream(`openverse:${t.id}`, t.url!)
      return {
        id: t.id,
        title: t.title || 'Untitled',
        artist: t.creator || 'Openverse Artist',
        album: 'Openverse',
        artwork: t.thumbnail || '',
        duration: t.duration ? Math.round(t.duration / 1000) : 0,
        source: 'openverse',
      }
    })
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function searchArchive(q: string, limit = 24): Promise<TrackItem[]> {
  if (!q.trim()) return []
  const key = `archive:${q.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items
  const p = new URLSearchParams({ q: `mediatype:audio AND (${q.trim()})`, rows: String(limit), output: 'json' })
  p.append('fl[]', 'identifier')
  p.append('fl[]', 'title')
  p.append('fl[]', 'creator')
  const res = await fetch(`https://archive.org/advancedsearch.php?${p}`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return []
  const data = (await res.json()) as {
    response?: { docs?: { identifier?: string; title?: string | string[]; creator?: string | string[] }[] }
  }
  const items: TrackItem[] = (data.response?.docs ?? [])
    .filter((d) => d.identifier)
    .map((d) => {
      const id = d.identifier!
      return {
        id,
        title: (Array.isArray(d.title) ? d.title[0] : d.title) || id,
        artist: (Array.isArray(d.creator) ? d.creator[0] : d.creator) || 'Internet Archive',
        album: 'Archive.org',
        artwork: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        duration: 0,
        source: 'archive',
      }
    })
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function searchRadio(q: string, limit = 24): Promise<TrackItem[]> {
  if (!q.trim()) return []
  const key = `radio:${q.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items
  const p = new URLSearchParams({
    name: q.trim(),
    limit: String(limit),
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
  })
  const res = await fetch(`${RADIO_BASE}/search?${p}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as {
    stationuuid?: string
    name?: string
    country?: string
    tags?: string
    favicon?: string
    url_resolved?: string
    url?: string
  }[]
  const items: TrackItem[] = (data ?? [])
    .filter((s) => s.stationuuid && (s.url_resolved || s.url))
    .map((s) => {
      cacheStream(`radio:${s.stationuuid}`, (s.url_resolved || s.url)!)
      return {
        id: s.stationuuid!,
        title: (s.name || 'Live Radio').trim(),
        artist: s.country || s.tags?.split(',')[0] || 'Live Station',
        album: 'Live Radio',
        artwork: s.favicon || '',
        duration: 0,
        source: 'radio',
      }
    })
  searchCache.set(key, { at: Date.now(), items })
  return items
}

const searchBySource = {
  deezer: { search: searchDeezer, limit: 28 },
  audius: { search: searchAudius, limit: 28 },
  openverse: { search: searchOpenverse, limit: 20 },
  archive: { search: searchArchive, limit: 24 },
  radio: { search: searchRadio, limit: 24 },
}

async function resolveStream(source: MusicSource, id: string): Promise<string | null> {
  if (source === 'audius') return `${AUDIUS_BASE}/tracks/${encodeURIComponent(id)}/stream`
  const hit = streamCache.get(`${source}:${id}`)
  if (hit && Date.now() - hit.at < TTL) return hit.url

  if (source === 'deezer') {
    const preview = await deezerPreview(id)
    if (preview) cacheStream(`deezer:${id}`, preview)
    return preview
  }

  if (source === 'openverse') {
    const r = await fetch(`${OPENVERSE_BASE}${encodeURIComponent(id)}/`, {
      headers: { 'user-agent': BROWSER_UA },
      signal: AbortSignal.timeout(10_000),
    })
    if (!r.ok) return null
    const d = (await r.json()) as { url?: string }
    if (d.url) cacheStream(`openverse:${id}`, d.url)
    return d.url ?? null
  }
  if (source === 'archive') {
    const r = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!r.ok) return null
    const d = (await r.json()) as { files?: { name?: string; format?: string }[] }
    const f =
      d.files?.find((x) => x.name && /\.mp3$/i.test(x.name) && /vbr mp3/i.test(x.format ?? '')) ??
      d.files?.find((x) => x.name && /\.mp3$/i.test(x.name)) ??
      d.files?.find((x) => x.name && /\.(ogg|m4a|flac|wav)$/i.test(x.name))
    if (!f?.name) return null
    const url = `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`
    cacheStream(`archive:${id}`, url)
    return url
  }
  const r = await fetch(`${RADIO_BASE}/byuuid/${encodeURIComponent(id)}`, {
    headers: { 'user-agent': BROWSER_UA },
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.ok) return null
  const d = (await r.json()) as { url_resolved?: string; url?: string }[]
  const u = d[0]?.url_resolved || d[0]?.url || null
  if (u) cacheStream(`radio:${id}`, u)
  return u
}

function isSafeRemoteHost(hostname: string): boolean {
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

function pipeRemote(urlStr: string, req: IncomingMessage, res: ServerResponse, redirects = 0) {
  if (redirects > 5) return sendJson(res, 502, { error: 'too many redirects' })
  const target = new URL(urlStr)
  if (!isSafeRemoteHost(target.hostname)) return sendJson(res, 400, { error: 'blocked host' })
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = { 'user-agent': BROWSER_UA }
  for (const h of ['range', 'if-range']) {
    const v = req.headers[h]
    if (typeof v === 'string') headers[h] = v
  }
  const out = send(target, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers }, (inc) => {
    if (inc.statusCode && inc.statusCode >= 300 && inc.statusCode < 400 && inc.headers.location) {
      inc.resume()
      pipeRemote(new URL(inc.headers.location, target).toString(), req, res, redirects + 1)
      return
    }
    const outHeaders: Record<string, string | string[]> = { 'cache-control': 'public, max-age=3600' }
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      if (inc.headers[k]) outHeaders[k] = inc.headers[k]!
    }
    res.writeHead(inc.statusCode ?? 200, outHeaders)
    inc.pipe(res)
  })
  out.on('error', () => {
    if (res.headersSent) res.destroy()
    else sendJson(res, 502, { error: 'upstream stream failed' })
  })
  res.on('close', () => out.destroy())
  out.end()
}

export async function handleMusic(req: IncomingMessage, res: ServerResponse) {
  const parsed = new URL(req.url ?? '/', 'http://localhost')

  if (parsed.pathname === '/api/music/art') {
    const raw = parsed.searchParams.get('u') ?? ''
    try {
      const u = new URL(raw)
      if ((u.protocol === 'https:' || u.protocol === 'http:') && isSafeRemoteHost(u.hostname)) {
        pipeRemote(u.toString(), req, res)
        return
      }
    } catch {}
    return sendJson(res, 400, { error: 'invalid artwork url' })
  }

const GENRE_QUERIES: Record<string, { audius?: string; query: string }> = {
  hits: { query: 'top hits 2026' },
  pop: { audius: 'Pop', query: 'pop' },
  hiphop: { audius: 'Hip-Hop/Rap', query: 'hip hop rap' },
  indie: { audius: 'Alternative', query: 'indie' },
  rock: { audius: 'Rock', query: 'rock' },
  rnb: { audius: 'R&B/Soul', query: 'rnb soul' },
  latin: { audius: 'Latin', query: 'latin' },
  electronic: { audius: 'Electronic', query: 'electronic house' },
  kpop: { query: 'kpop' },
  chill: { audius: 'Lo-Fi', query: 'lofi chill' },
}

  if (parsed.pathname === '/api/music/browse') {
    const source = parseSource(parsed.searchParams.get('source'))
    const genre = (parsed.searchParams.get('genre') ?? 'hits').toLowerCase()
    const cacheKey = `${source}:${genre}`
    const hit = browseCache.get(cacheKey)
    if (hit && Date.now() - hit.at < TTL) return sendJson(res, 200, { rows: hit.rows })

    const spec = GENRE_QUERIES[genre] ?? GENRE_QUERIES.hits
    let tracks: TrackItem[] = []
    let featured: TrackItem[] = []

    if (source === 'audius') {
      const [mainList, topTrending] = await Promise.all([
        genre === 'hits'
          ? trendingAudius(undefined, 30).catch(() => [])
          : spec.audius
            ? trendingAudius(spec.audius, 30).catch(() => [])
            : searchAudius(spec.query, 30).catch(() => []),
        genre === 'hits'
          ? Promise.resolve([] as TrackItem[])
          : (browseCache.get('audius:hits')?.rows.featured
              ? Promise.resolve(browseCache.get('audius:hits')!.rows.featured)
              : trendingAudius(undefined, 12).catch(() => [])),
      ])
      tracks = mainList
      featured = genre === 'hits' ? mainList.slice(0, 12) : topTrending
    } else if (source === 'deezer' && genre === 'hits') {
      const artists = ['SZA', 'Daft Punk', 'Radiohead', 'Bad Bunny']
      const picks = await Promise.allSettled(artists.map((artist) => searchDeezer(`artist:"${artist}"`, 10)))
      const catalogs = picks.flatMap((pick) => pick.status === 'fulfilled' ? [pick.value] : [])
      if (!catalogs.length) return sendJson(res, 502, { error: 'Deezer browse failed' })
      tracks = catalogs.flat()
      featured = catalogs.flatMap((catalog) => catalog.slice(0, 3))
    } else {
      try {
        tracks = await searchBySource[source].search(spec.query, 30)
      } catch {
        if (source === 'deezer') return sendJson(res, 502, { error: 'Deezer browse failed' })
      }
      featured = tracks.slice(0, 10)
    }

    const rows = { tracks, featured }
    browseCache.set(cacheKey, { at: Date.now(), rows })
    return sendJson(res, 200, { rows })
  }

  if (parsed.pathname === '/api/music/search') {
    const q = (parsed.searchParams.get('q') ?? '').trim()
    const source = parseSource(parsed.searchParams.get('source'))
    const { search, limit } = searchBySource[source]
    try {
      return sendJson(res, 200, { items: await search(q, limit) })
    } catch {
      return sendJson(res, 502, { error: `${source} search failed` })
    }
  }

  if (parsed.pathname === '/api/music/stream') {
    const source = parseSource(parsed.searchParams.get('source'))
    const id = parsed.searchParams.get('id') ?? ''
    if (!id) return sendJson(res, 400, { error: 'missing track id' })
    const audioUrl = await resolveStream(source, id).catch(() => undefined)
    if (audioUrl === undefined) return sendJson(res, 502, { error: `${source} stream failed` })
    if (!audioUrl) return sendJson(res, 404, { error: 'stream unavailable' })
    pipeRemote(audioUrl, req, res)
    return
  }

  sendJson(res, 404, { error: 'unknown music endpoint' })
}
