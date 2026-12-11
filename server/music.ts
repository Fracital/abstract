import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'

const FORWARDED = ['range', 'accept', 'accept-encoding', 'if-none-match', 'if-modified-since', 'if-range', 'content-type']

export const DEFAULT_MUSIC_UPSTREAM = 'http://localhost:2010'
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'

type TrackItem = {
  id: number
  title: string
  artist: string
  album?: string
  artwork: string
  duration: number
  explicit?: boolean
  source: 'deezer'
}

const searchCache = new Map<string, { at: number; items: TrackItem[] }>()
const streamCache = new Map<string, { at: number; url: string }>()
const CACHE_TTL_MS = 10 * 60 * 1000

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}

async function searchDeezer(query: string, limit = 30): Promise<TrackItem[]> {
  if (!query.trim()) return []
  const key = `${query.trim().toLowerCase()}:${limit}`
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) return []
  const data = (await res.json()) as {
    data?: {
      id: number
      title: string
      duration: number
      explicit_lyrics?: boolean
      artist?: { name?: string }
      album?: { title?: string; cover_big?: string; cover_medium?: string }
    }[]
  }
  const items: TrackItem[] = (data.data ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist?.name ?? 'Unknown Artist',
    album: t.album?.title ?? '',
    artwork: t.album?.cover_big || t.album?.cover_medium || '',
    duration: t.duration || 0,
    explicit: Boolean(t.explicit_lyrics),
    source: 'deezer',
  }))
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!)
  searchCache.set(key, { at: Date.now(), items })
  return items
}

async function resolveDeezerStream(id: string): Promise<string | null> {
  const hit = streamCache.get(id)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.url

  const res = await fetch(`https://api.deezer.com/track/${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as { preview?: string }
  if (!data.preview) return null
  if (streamCache.size > 1000) streamCache.delete(streamCache.keys().next().value!)
  streamCache.set(id, { at: Date.now(), url: data.preview })
  return data.preview
}

function pipeRemoteAudio(audioUrl: string, request: IncomingMessage, response: ServerResponse) {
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
      pipeRemoteAudio(new URL(incoming.headers.location, target).toString(), request, response)
      return
    }
    const outHeaders: Record<string, string | string[]> = {}
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = incoming.headers[key]
      if (v) outHeaders[key] = v
    }
    outHeaders['cache-control'] = 'public, max-age=3600'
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

export function proxyMusic(upstream: string, request: IncomingMessage, response: ServerResponse) {
  const parsed = new URL(request.url ?? '/', 'http://localhost')

  if (parsed.pathname === '/api/music/art') {
    const rawUrl = parsed.searchParams.get('u') ?? ''
    try {
      const imgUrl = new URL(rawUrl)
      if ((imgUrl.protocol === 'https:' || imgUrl.protocol === 'http:') && imgUrl.hostname.toLowerCase().endsWith('dzcdn.net')) {
        pipeRemoteAudio(imgUrl.toString(), request, response)
        return
      }
    } catch {}
  }

  if (parsed.pathname === '/api/music/search') {
    const q = (parsed.searchParams.get('q') ?? '').trim()
    const limit = Math.min(50, Math.max(1, Number(parsed.searchParams.get('limit')) || 30))
    void (async () => {
      try {
        const items = await searchDeezer(q, limit)
        sendJson(response, 200, { items, albums: [], artists: [] })
      } catch {
        sendJson(response, 502, { error: 'deezer search failed' })
      }
    })()
    return
  }

  if (parsed.pathname === '/api/music/stream') {
    const source = (parsed.searchParams.get('source') ?? '').toLowerCase()
    const id = parsed.searchParams.get('id') ?? ''
    const title = parsed.searchParams.get('title') ?? ''
    const artist = parsed.searchParams.get('artist') ?? ''
    void (async () => {
      try {
        let audioUrl: string | null = null
        if (source === 'deezer' && id) {
          audioUrl = await resolveDeezerStream(id)
        } else if (title || artist) {
          const items = await searchDeezer(`${title} ${artist}`.trim(), 1)
          if (items[0]) audioUrl = await resolveDeezerStream(String(items[0].id))
        }
        if (!audioUrl) return sendJson(response, 404, { error: 'track not available on deezer' })
        pipeRemoteAudio(audioUrl, request, response)
      } catch {
        sendJson(response, 502, { error: 'deezer stream failed' })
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
