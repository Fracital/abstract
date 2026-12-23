import type { IncomingMessage, ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { deezerSearch } from './deezer.ts'
import { musicLibraryStatus, serveLibraryTrack } from './music-library.ts'
import { soundcloudSearch } from './music-soundcloud.ts'
import { evictMusicStream, proxyUpstreamRanged, resolveMusicStream, serveLocalAudioFile } from './music-stream.ts'
import {
  BROWSE_PLAYLISTS,
  tidalPlaylistTracks,
  tidalRecommendations,
  tidalSearchTracks,
  type ClientTrack,
  type MusicSource,
} from './music-tidal.ts'

type BrowseRows = { tracks: ClientTrack[]; featured: ClientTrack[] }

const TTL = 15 * 60_000
const searchCache = new Map<string, { at: number; items: ClientTrack[] }>()
const browseCache = new Map<string, { at: number; rows: BrowseRows }>()

const GENRE_QUERIES: Record<string, string> = {
  hits: 'top hits',
  pop: 'pop',
  hiphop: 'hip hop rap',
  indie: 'indie',
  rock: 'rock',
  rnb: 'rnb soul',
  latin: 'latin',
  electronic: 'electronic house',
  kpop: 'kpop',
  chill: 'lofi chill',
}

const ALLOWED_ART_HOSTS = new Set([
  'resources.tidal.com',
  'cdn-images.dzcdn.net',
  'i.ytimg.com',
  'static.qobuz.com',
  'i1.sndcdn.com',
  'i2.sndcdn.com',
  'i3.sndcdn.com',
  'i4.sndcdn.com',
])

const ALLOWED_ART_SUFFIXES = [
  '.tidal.com',
  '.sndcdn.com',
  '.googleusercontent.com',
  '.scdn.co',
]

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function searchTracks(query: string, limit: number, preferredSource?: string): Promise<ClientTrack[]> {
  if (!query) return []
  const key = `${preferredSource || 'auto'}:${query.toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items

  const order: MusicSource[] =
    preferredSource === 'soundcloud'
      ? ['soundcloud', 'tidal', 'deezer']
      : preferredSource === 'deezer'
        ? ['deezer', 'tidal', 'soundcloud']
        : ['tidal', 'soundcloud', 'deezer']

  let items: ClientTrack[] = []
  for (const src of order) {
    try {
      if (src === 'tidal') items = await tidalSearchTracks(query, limit)
      else if (src === 'soundcloud') items = await soundcloudSearch(query, limit)
      else items = await deezerSearch(query, limit)
      if (items.length > 0) break
    } catch {
      continue
    }
  }
  if (!items.length) throw new Error('All music search sources failed')

  if (searchCache.size > 200) searchCache.clear()
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function browse(genre: string): Promise<BrowseRows> {
  const key = genre in BROWSE_PLAYLISTS ? genre : 'hits'
  const hit = browseCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.rows

  let tracks: ClientTrack[] = []
  try {
    tracks = await tidalPlaylistTracks(BROWSE_PLAYLISTS[key], 30)
  } catch {
    // Fall back to search if Tidal editorial playlist fails.
  }
  if (!tracks.length) {
    tracks = await searchTracks(GENRE_QUERIES[key] || 'top hits', 30)
  }

  const rows: BrowseRows = { tracks, featured: tracks.slice(0, 12) }
  browseCache.set(key, { at: Date.now(), rows })
  return rows
}

function artworkUrl(raw: string, base?: URL): URL | null {
  try {
    const url = new URL(raw, base)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    const host = url.hostname.toLowerCase()
    if (ALLOWED_ART_HOSTS.has(host) || ALLOWED_ART_SUFFIXES.some((s) => host.endsWith(s))) {
      return url
    }
  } catch {}
  return null
}

function pipeArtwork(url: URL, req: IncomingMessage, res: ServerResponse, redirects = 0) {
  const out = httpsRequest(
    url,
    {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      signal: AbortSignal.timeout(10_000),
    },
    (upstream) => {
      const status = upstream.statusCode ?? 502
      if (status >= 300 && status < 400 && upstream.headers.location) {
        upstream.resume()
        const next = artworkUrl(upstream.headers.location, url)
        if (!next || redirects >= 5) return sendJson(res, 502, { error: 'Artwork redirect failed' })
        pipeArtwork(next, req, res, redirects + 1)
        return
      }

      const type = upstream.headers['content-type']
      if (status !== 200 || !type?.startsWith('image/')) {
        upstream.resume()
        return sendJson(res, 502, { error: 'Artwork unavailable' })
      }

      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*',
        ...(upstream.headers['content-length'] && { 'Content-Length': upstream.headers['content-length'] }),
      })
      upstream.pipe(res)
    },
  )
  out.on('error', () => {
    if (res.headersSent) res.destroy()
    else sendJson(res, 502, { error: 'Artwork unavailable' })
  })
  res.once('close', () => out.destroy())
  out.end()
}

function parseSourceParam(raw: string | null): MusicSource | undefined {
  const s = raw?.toLowerCase()
  if (s === 'tidal' || s === 'monochrome' || s === 'soundcloud' || s === 'deezer') return s
  return undefined
}

export async function handleMusic(req: IncomingMessage, res: ServerResponse) {
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')

  if (pathname === '/api/music/library' || pathname === '/api/music/source') {
    const local = await musicLibraryStatus()
    return sendJson(res, 200, {
      configured: true,
      status: 'ready',
      source: 'tidal',
      localLibrary: local,
    })
  }

  if (pathname === '/api/music/art') {
    const url = artworkUrl(searchParams.get('u') ?? '')
    if (!url) return sendJson(res, 400, { error: 'Invalid artwork URL' })
    pipeArtwork(url, req, res)
    return
  }

  if (pathname === '/api/music/browse') {
    try {
      const rows = await browse((searchParams.get('genre') ?? 'hits').toLowerCase())
      return sendJson(res, 200, { rows })
    } catch {
      return sendJson(res, 502, { error: 'Music browse failed' })
    }
  }

  if (pathname === '/api/music/search') {
    try {
      const q = (searchParams.get('q') ?? '').trim()
      const limit = Math.min(50, Math.max(1, Number(searchParams.get('limit')) || 28))
      const items = await searchTracks(q, limit, searchParams.get('source') ?? undefined)
      return sendJson(res, 200, { items })
    } catch {
      return sendJson(res, 502, { error: 'Music search failed' })
    }
  }

  if (pathname === '/api/music/recommendations') {
    const id = searchParams.get('id') ?? ''
    if (!id) return sendJson(res, 400, { error: 'Missing track ID' })
    try {
      const items = await tidalRecommendations(id)
      return sendJson(res, 200, { items })
    } catch {
      return sendJson(res, 502, { error: 'Recommendations unavailable' })
    }
  }

  if (pathname === '/api/music/track') {
    const id = searchParams.get('id') ?? ''
    if (!id) return sendJson(res, 400, { error: 'Missing track ID' })
    try {
      const resolved = await resolveMusicStream({
        id,
        source: parseSourceParam(searchParams.get('source')),
        title: searchParams.get('title') ?? undefined,
        artist: searchParams.get('artist') ?? undefined,
        isrc: searchParams.get('isrc') ?? undefined,
        duration: Number(searchParams.get('duration')) || undefined,
        quality: searchParams.get('quality') ?? undefined,
      })
      return sendJson(res, 200, {
        url: resolved.url ?? `/api/music/stream?${searchParams.toString()}`,
        mimeType: resolved.mimeType,
        source: resolved.source,
        quality: resolved.quality,
      })
    } catch (err) {
      return sendJson(res, 502, {
        error: 'Could not resolve audio stream',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }

  if (pathname === '/api/music/stream') {
    const id = searchParams.get('id') ?? ''
    if (!id) return sendJson(res, 400, { error: 'Missing track ID' })

    const params = {
      id,
      source: parseSourceParam(searchParams.get('source')),
      title: searchParams.get('title') ?? undefined,
      artist: searchParams.get('artist') ?? undefined,
      isrc: searchParams.get('isrc') ?? undefined,
      duration: Number(searchParams.get('duration')) || undefined,
      quality: searchParams.get('quality') ?? undefined,
    }

    try {
      const resolved = await resolveMusicStream(params)
      if (resolved.file) {
        const outcome = await serveLocalAudioFile(req, res, resolved.file, resolved.mimeType)
        if (outcome === 'upstream-error') evictMusicStream(params)
        return
      }
      if (!resolved.url) throw new Error('Resolved stream missing URL')
      const outcome = await proxyUpstreamRanged(req, res, resolved.url, resolved.mimeType)
      if (outcome === 'upstream-error') evictMusicStream(params)
      return
    } catch (err) {
      if ((await musicLibraryStatus()) === 'ready' && /^\d{1,15}$/.test(id)) {
        return serveLibraryTrack(id, req, res)
      }
      return sendJson(res, 502, {
        error: 'Audio stream unavailable',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }

  if (pathname === '/api/music/lyrics') {
    const title = (searchParams.get('title') ?? '').trim()
    const artist = (searchParams.get('artist') ?? '').trim()
    if (!title) return sendJson(res, 400, { error: 'Missing track title' })
    try {
      const qs = new URLSearchParams({ track_name: title, ...(artist ? { artist_name: artist } : {}) })
      let r = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, {
        headers: { 'user-agent': 'AbstractV4/4.0 (https://github.com/Fracital/abstract)' },
        signal: AbortSignal.timeout(5000),
      })
      let data: { syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean } | null = null
      if (r.ok) {
        data = (await r.json()) as typeof data
      } else {
        const searchQs = new URLSearchParams({ q: `${title} ${artist}`.trim() })
        r = await fetch(`https://lrclib.net/api/search?${searchQs.toString()}`, {
          headers: { 'user-agent': 'AbstractV4/4.0 (https://github.com/Fracital/abstract)' },
          signal: AbortSignal.timeout(5000),
        })
        if (r.ok) {
          const arr = (await r.json()) as Array<{ syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean }>
          data = arr.find((x) => x.syncedLyrics || x.plainLyrics) ?? arr[0] ?? null
        }
      }
      return sendJson(res, 200, {
        synced: data?.syncedLyrics ?? null,
        plain: data?.plainLyrics ?? null,
        instrumental: Boolean(data?.instrumental),
      })
    } catch {
      return sendJson(res, 200, { synced: null, plain: null, instrumental: false })
    }
  }

  sendJson(res, 404, { error: 'Unknown music endpoint' })
}
