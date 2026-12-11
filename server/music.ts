import { createDecipheriv } from 'node:crypto'
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'

const FORWARDED = ['range', 'accept', 'accept-encoding', 'if-none-match', 'if-modified-since', 'if-range', 'content-type']

export const DEFAULT_MUSIC_UPSTREAM = 'http://localhost:2010'
const JAMENDO_CLIENT_ID = process.env.JAMENDO_CLIENT_ID || '56d30c95'

type TrackItem = {
  id: string | number
  title: string
  artist: string
  album?: string
  artwork: string
  duration: number
  explicit?: boolean
  source: 'tidal' | 'ytm' | 'jiosaavn' | 'deezer' | 'jamendo'
}

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}

function decodeHtml(str: string): string {
  return str
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&#039;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
}

function decryptJioSaavnUrl(encrypted: string): string {
  try {
    const decipher = createDecipheriv('des-ecb', Buffer.from('38346591', 'utf8'), null)
    decipher.setAutoPadding(true)
    const decrypted = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8')
    return decrypted.replace('_96.mp4', '_320.mp4').replace(/^http:\/\//, 'https://')
  } catch {
    return ''
  }
}

async function searchJioSaavn(query: string, limit = 30): Promise<TrackItem[]> {
  const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&q=${encodeURIComponent(query)}&n=${limit}`
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) return []
  const data = (await res.json()) as { results?: Record<string, unknown>[] }
  const items: TrackItem[] = []
  for (const row of data.results ?? []) {
    const id = String(row.id ?? '')
    const more = (row.more_info ?? {}) as Record<string, unknown>
    const artistMap = (more.artistMap ?? {}) as { primary_artists?: { name?: string }[] }
    const artist =
      artistMap.primary_artists?.map((a) => a.name).filter(Boolean).join(', ') ||
      String(row.subtitle ?? '').split(' - ')[0] ||
      'Unknown Artist'
    if (!id) continue
    items.push({
      id,
      title: decodeHtml(String(row.title ?? 'Untitled')),
      artist: decodeHtml(artist),
      album: decodeHtml(String(more.album ?? '')),
      artwork: String(row.image ?? '').replace('150x150', '500x500'),
      duration: Number(more.duration ?? 0) || 0,
      explicit: String(row.explicit_content ?? '0') === '1',
      source: 'jiosaavn',
    })
  }
  return items
}

async function resolveJioSaavnStream(id: string): Promise<string | null> {
  const url = `https://www.jiosaavn.com/api.php?__call=song.getDetails&_format=json&_marker=0&api_version=4&ctx=web6dot0&pids=${encodeURIComponent(id)}`
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as { songs?: { more_info?: { encrypted_media_url?: string } }[] }
  const enc = data.songs?.[0]?.more_info?.encrypted_media_url
  if (!enc) return null
  return decryptJioSaavnUrl(enc) || null
}

async function searchDeezer(query: string, limit = 30): Promise<TrackItem[]> {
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
  return (data.data ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist?.name ?? 'Unknown Artist',
    album: t.album?.title ?? '',
    artwork: t.album?.cover_big || t.album?.cover_medium || '',
    duration: t.duration || 0,
    explicit: Boolean(t.explicit_lyrics),
    source: 'deezer',
  }))
}

async function resolveDeezerStream(id: string): Promise<string | null> {
  const res = await fetch(`https://api.deezer.com/track/${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) return null
  const data = (await res.json()) as { preview?: string }
  return data.preview || null
}

async function searchJamendo(query: string, limit = 30): Promise<TrackItem[]> {
  const url = `https://api.jamendo.com/v3.0/tracks/?client_id=${encodeURIComponent(JAMENDO_CLIENT_ID)}&format=json&limit=${limit}&search=${encodeURIComponent(query)}&audioformat=mp32`
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) return []
  const data = (await res.json()) as {
    results?: { id: string; name: string; artist_name: string; album_name?: string; album_image?: string; image?: string; duration: number }[]
  }
  return (data.results ?? []).map((t) => ({
    id: t.id,
    title: t.name,
    artist: t.artist_name || 'Unknown Artist',
    album: t.album_name || '',
    artwork: t.album_image || t.image || '',
    duration: Number(t.duration) || 0,
    source: 'jamendo',
  }))
}

async function resolveJamendoStream(id: string): Promise<string | null> {
  const url = `https://api.jamendo.com/v3.0/tracks/?client_id=${encodeURIComponent(JAMENDO_CLIENT_ID)}&format=json&id=${encodeURIComponent(id)}&audioformat=mp32`
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) return null
  const data = (await res.json()) as { results?: { audio?: string }[] }
  return data.results?.[0]?.audio || null
}

function pipeRemoteAudio(audioUrl: string, request: IncomingMessage, response: ServerResponse) {
  const target = new URL(audioUrl)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = {
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
  }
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

async function fallbackStreamByQuery(title: string, artist: string, request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const q = `${title} ${artist}`.trim()
  if (!q) return false
  try {
    const jio = await searchJioSaavn(q, 3)
    if (jio[0]) {
      const url = await resolveJioSaavnStream(String(jio[0].id))
      if (url) {
        pipeRemoteAudio(url, request, response)
        return true
      }
    }
  } catch {}
  try {
    const dz = await searchDeezer(q, 3)
    if (dz[0]) {
      const url = await resolveDeezerStream(String(dz[0].id))
      if (url) {
        pipeRemoteAudio(url, request, response)
        return true
      }
    }
  } catch {}
  return false
}

export function proxyMusic(upstream: string, request: IncomingMessage, response: ServerResponse) {
  const parsed = new URL(request.url ?? '/', 'http://localhost')

  // Proxy album art for Deezer / JioSaavn / Jamendo directly (x8rr-music only allowlists Tidal/YTM hosts)
  if (parsed.pathname === '/api/music/art') {
    const rawUrl = parsed.searchParams.get('u') ?? ''
    try {
      const imgUrl = new URL(rawUrl)
      const h = imgUrl.hostname.toLowerCase()
      if (
        (imgUrl.protocol === 'https:' || imgUrl.protocol === 'http:') &&
        (h.endsWith('dzcdn.net') || h.endsWith('saavncdn.com') || h.endsWith('jamendo.com'))
      ) {
        pipeRemoteAudio(imgUrl.toString(), request, response)
        return
      }
    } catch {}
  }

  // Multi-provider search
  if (parsed.pathname === '/api/music/search') {
    const provider = (parsed.searchParams.get('provider') ?? 'auto').toLowerCase()
    const q = (parsed.searchParams.get('q') ?? '').trim()
    const limit = Math.min(50, Math.max(1, Number(parsed.searchParams.get('limit')) || 30))
    if (provider === 'jiosaavn' || provider === 'deezer' || provider === 'jamendo') {
      void (async () => {
        try {
          const items =
            provider === 'jiosaavn'
              ? await searchJioSaavn(q, limit)
              : provider === 'deezer'
                ? await searchDeezer(q, limit)
                : await searchJamendo(q, limit)
          sendJson(response, 200, { items, albums: [], artists: [] })
        } catch {
          sendJson(response, 502, { error: `${provider} search failed` })
        }
      })()
      return
    }
  }

  // Multi-provider direct stream
  if (parsed.pathname === '/api/music/stream') {
    const source = (parsed.searchParams.get('source') ?? '').toLowerCase()
    const id = parsed.searchParams.get('id') ?? ''
    if (source === 'jiosaavn' || source === 'deezer' || source === 'jamendo') {
      void (async () => {
        try {
          const audioUrl =
            source === 'jiosaavn'
              ? await resolveJioSaavnStream(id)
              : source === 'deezer'
                ? await resolveDeezerStream(id)
                : await resolveJamendoStream(id)
          if (!audioUrl) return sendJson(response, 404, { error: `track not available on ${source}` })
          pipeRemoteAudio(audioUrl, request, response)
        } catch {
          sendJson(response, 502, { error: `${source} stream failed` })
        }
      })()
      return
    }
  }

  // Default: proxy to x8rr-music upstream (with automatic API fallback if stream returns 502)
  const target = new URL(request.url ?? '/', upstream)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = {}
  for (const name of FORWARDED) {
    const value = request.headers[name]
    if (typeof value === 'string') headers[name] = value
  }

  const outgoing = send(target, { method: request.method, headers }, (incoming) => {
    const status = incoming.statusCode ?? 502
    if (parsed.pathname === '/api/music/stream' && status >= 500) {
      incoming.resume()
      const title = parsed.searchParams.get('title') ?? ''
      const artist = parsed.searchParams.get('artist') ?? ''
      void fallbackStreamByQuery(title, artist, request, response).then((ok) => {
        if (!ok && !response.headersSent) {
          sendJson(response, 502, { error: 'track unavailable on all sources' })
        }
      })
      return
    }
    response.writeHead(status, incoming.headers)
    incoming.pipe(response)
  })

  outgoing.on('error', () => {
    if (response.headersSent) return void response.destroy()
    response.writeHead(502, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: "the music server isn't reachable" }))
  })
  response.on('close', () => outgoing.destroy())
  request.pipe(outgoing)
}
