import type { IncomingMessage, ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { deezerSearch } from './deezer.ts'
import { musicLibraryStatus, serveLibraryTrack } from './music-library.ts'

type Track = Awaited<ReturnType<typeof deezerSearch>>[number]
type BrowseRows = { tracks: Track[]; featured: Track[] }

const TTL = 10 * 60 * 1000
const searchCache = new Map<string, { at: number; items: Track[] }>()
const browseCache = new Map<string, { at: number; rows: BrowseRows }>()
const FEATURED_ARTISTS = ['SZA', 'Daft Punk', 'Radiohead', 'Bad Bunny']
const GENRES = new Map([
  ['pop', 'pop'],
  ['hiphop', 'hip hop rap'],
  ['indie', 'indie'],
  ['rock', 'rock'],
  ['rnb', 'rnb soul'],
  ['latin', 'latin'],
  ['electronic', 'electronic house'],
  ['kpop', 'kpop'],
  ['chill', 'lofi chill'],
])

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function search(query: string, limit: number): Promise<Track[]> {
  if (!query) return []
  const key = `${query.toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.items

  const items = await deezerSearch(query, limit)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function browse(genre: string): Promise<BrowseRows> {
  const query = GENRES.get(genre)
  const key = query ? genre : 'hits'
  const hit = browseCache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.rows

  let rows: BrowseRows
  if (query) {
    const tracks = await search(query, 30)
    rows = { tracks, featured: tracks.slice(0, 10) }
  } else {
    const picks = await Promise.allSettled(FEATURED_ARTISTS.map((artist) => search(`artist:"${artist}"`, 10)))
    const catalogs = picks.flatMap((pick) => pick.status === 'fulfilled' ? [pick.value] : [])
    if (!catalogs.length) throw new Error('Deezer browse failed')
    rows = {
      tracks: catalogs.flat(),
      featured: catalogs.flatMap((catalog) => catalog.slice(0, 3)),
    }
  }
  browseCache.set(key, { at: Date.now(), rows })
  return rows
}

function artworkUrl(raw: string, base?: URL): URL | null {
  try {
    const url = new URL(raw, base)
    if (url.protocol === 'https:' && url.hostname === 'cdn-images.dzcdn.net' && !url.username && !url.password) return url
  } catch {}
  return null
}

function pipeArtwork(url: URL, req: IncomingMessage, res: ServerResponse, redirects = 0) {
  const out = httpsRequest(url, {
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    signal: AbortSignal.timeout(10_000),
  }, (upstream) => {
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
      ...(upstream.headers['content-length'] && { 'Content-Length': upstream.headers['content-length'] }),
    })
    upstream.pipe(res)
  })
  out.on('error', () => {
    if (res.headersSent) res.destroy()
    else sendJson(res, 502, { error: 'Artwork unavailable' })
  })
  res.once('close', () => out.destroy())
  out.end()
}

export async function handleMusic(req: IncomingMessage, res: ServerResponse) {
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
  const source = searchParams.get('source')?.toLowerCase()
  if (source && source !== 'deezer') return sendJson(res, 400, { error: 'Deezer is the supported music source' })

  if (pathname === '/api/music/library') {
    const status = await musicLibraryStatus()
    return sendJson(res, 200, { configured: status !== 'unconfigured', status })
  }

  if (pathname === '/api/music/art') {
    const url = artworkUrl(searchParams.get('u') ?? '')
    if (!url) return sendJson(res, 400, { error: 'Invalid Deezer artwork URL' })
    pipeArtwork(url, req, res)
    return
  }

  if (pathname === '/api/music/browse') {
    try {
      const rows = await browse((searchParams.get('genre') ?? 'hits').toLowerCase())
      return sendJson(res, 200, { rows })
    } catch {
      return sendJson(res, 502, { error: 'Deezer browse failed' })
    }
  }

  if (pathname === '/api/music/search') {
    try {
      const items = await search((searchParams.get('q') ?? '').trim(), 28)
      return sendJson(res, 200, { items })
    } catch {
      return sendJson(res, 502, { error: 'Deezer search failed' })
    }
  }

  if (pathname === '/api/music/stream') {
    const id = searchParams.get('id') ?? ''
    if (!id) return sendJson(res, 400, { error: 'Missing track ID' })
    return serveLibraryTrack(id, req, res)
  }

  sendJson(res, 404, { error: 'Unknown music endpoint' })
}
