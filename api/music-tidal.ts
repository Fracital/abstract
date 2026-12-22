import { readFileSync } from 'node:fs'

export type MusicSource = 'tidal' | 'monochrome' | 'soundcloud' | 'deezer'

export interface ClientTrack {
  id: string
  title: string
  artist: string
  artistId?: number
  album: string
  albumId?: number
  artwork: string
  duration: number
  explicit?: boolean
  isrc?: string
  source: MusicSource
}

interface TidalArtist {
  id: number
  name: string
}

interface TidalAlbum {
  id: number
  title: string
  cover?: string | null
}

interface TidalTrack {
  id: number | string
  title: string
  version?: string | null
  duration?: number
  explicit?: boolean
  isrc?: string
  artist?: TidalArtist
  artists?: TidalArtist[]
  album?: TidalAlbum
}

interface RawTidalTrackPayload {
  assetPresentation?: string
  audioQuality?: string
  manifestMimeType?: string
  manifest?: string
}

const sourcesJson = JSON.parse(
  readFileSync(new URL('./music-sources.json', import.meta.url), 'utf8'),
) as { tidalStreamBases?: string[]; musicApiBases?: string[] }

const CLIENT_ID = process.env.TIDAL_CLIENT_ID || 'txNoH4kkV41MfH25'
const CLIENT_SECRET = process.env.TIDAL_CLIENT_SECRET || 'dQjy0MinCEvxi1O4UmxvxWnDjt4cgHBPw8ll6nYBk98='
const COUNTRY = process.env.TIDAL_COUNTRY || 'US'
const TIDAL_PROXY = (process.env.TIDAL_PROXY || 'https://api.tidal.com').replace(/\/+$/, '')
const TIMEOUT_MS = Number(process.env.TIDAL_TIMEOUT_MS) || 8000
const STREAM_TIMEOUT_MS = Number(process.env.TIDAL_STREAM_TIMEOUT_MS) || 6000
const ALLOWED_QUALITIES = new Set(['LOW', 'HIGH', 'LOSSLESS', 'HI_RES_LOSSLESS'])

/** Editorial Tidal playlists used by cherri-v3 for Music browse genres. */
export const BROWSE_PLAYLISTS: Record<string, string> = {
  hits: 'edf3b7d2-cb42-41d7-93c0-afa2a395521b',
  pop: '36ea71a8-445e-41a4-82ab-6628c581535d',
  hiphop: '406948b1-a8d4-493d-9672-90df47580540',
  indie: '13f9d6c8-58e6-4869-8d9b-000d0ff95f0b',
  rock: '94fe2b9b-096d-4b39-8129-d5b8e774e9b3',
  rnb: '3dd419f2-ab69-4c94-b418-9e8f7595c684',
  latin: 'e4d5a592-5957-421c-8106-a28616a5feff',
  electronic: '4261748a-4287-4758-aaab-6d5be3e99e52',
  kpop: 'ef02ddf5-f1c3-46cb-8110-8cdc797fce82',
  chill: 'f2e0f969-2e48-49bc-b03f-9354ad50fe14',
}

function envBases(name: string, fallback: string[]): string[] {
  const raw = process.env[name]
  const list = raw ? raw.split(',') : fallback
  return [...new Set(list.map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean))]
}

export function musicApiBases(): string[] {
  return envBases('MUSIC_API_BASES', sourcesJson.musicApiBases ?? [])
}

export function tidalStreamBases(): string[] {
  const primary = envBases('TIDAL_STREAM_BASES', sourcesJson.tidalStreamBases ?? [])
  return [...new Set([...primary, ...musicApiBases()])]
}

export function tidalCoverUrl(cover: string | null | undefined, size = 640): string {
  if (!cover) return ''
  return `https://resources.tidal.com/images/${cover.replace(/-/g, '/')}/${size}x${size}.jpg`
}

export function toClientTrack(t: TidalTrack): ClientTrack {
  const primaryArtist = t.artists?.[0] ?? t.artist
  const artist =
    (t.artists?.length ? t.artists.map((a) => a.name).join(', ') : t.artist?.name) || 'Unknown Artist'
  return {
    id: String(t.id),
    title: (t.title || 'Untitled') + (t.version ? ` (${t.version})` : ''),
    artist,
    artistId: primaryArtist?.id,
    album: t.album?.title || 'Tidal',
    albumId: t.album?.id,
    artwork: tidalCoverUrl(t.album?.cover),
    duration: t.duration || 0,
    explicit: t.explicit,
    isrc: t.isrc,
    source: 'tidal',
  }
}

let cachedToken: { value: string; exp: number } | null = null
let tokenJob: Promise<string> | null = null

function getToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.exp) return Promise.resolve(cachedToken.value)
  tokenJob ??= (async () => {
    const res = await fetch('https://auth.tidal.com/v1/oauth2/token', {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64'),
      },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        grant_type: 'client_credentials',
      }),
    })
    if (!res.ok) throw new Error(`Tidal token failed: ${res.status}`)
    const data = (await res.json()) as { access_token: string; expires_in?: number }
    cachedToken = {
      value: data.access_token,
      exp: Date.now() + (data.expires_in ?? 3600) * 1000 - 60_000,
    }
    return cachedToken.value
  })().finally(() => {
    tokenJob = null
  })
  return tokenJob
}

export async function tidalApi<T>(
  apiPath: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  const token = await getToken()
  const u = new URL(`${TIDAL_PROXY}${apiPath}`)
  u.searchParams.set('countryCode', COUNTRY)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) u.searchParams.set(k, String(v))
  }
  const res = await fetch(u.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`Tidal ${apiPath} -> ${res.status}`)
  }
  return (await res.json()) as T
}

/** Races HiFi-compatible mirrors in parallel; the first valid answer wins and others abort. */
export async function raceMirrors<T>(
  apiPath: string,
  params: Record<string, string | number | undefined>,
  bases: string[],
  validate?: (value: T) => boolean,
): Promise<T> {
  if (!bases.length) throw new Error('No music API mirrors configured')
  const controllers: AbortController[] = []
  const ask = async (base: string): Promise<T> => {
    const u = new URL(apiPath, `${base}/`)
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) u.searchParams.set(k, String(v))
    }
    const ctrl = new AbortController()
    controllers.push(ctrl)
    const timer = setTimeout(() => ctrl.abort(), STREAM_TIMEOUT_MS)
    try {
      const res = await fetch(u.toString(), {
        signal: ctrl.signal,
        headers: {
          Accept: 'application/json, */*',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`HTTP ${res.status}`)
      }
      const data = (await res.json()) as T
      if (validate && !validate(data)) throw new Error('Invalid response payload')
      return data
    } finally {
      clearTimeout(timer)
    }
  }

  try {
    return await Promise.any(bases.map(ask))
  } finally {
    for (const c of controllers) c.abort()
  }
}

export class TidalDashManifestError extends Error {
  constructor() {
    super('Tidal returned a DASH manifest')
    this.name = 'TidalDashManifestError'
  }
}

export function decodeTidalManifest(raw: unknown): { url: string; mimeType: string } {
  const root = raw as { data?: RawTidalTrackPayload } & RawTidalTrackPayload
  const data = root?.data ?? root
  if (!data || typeof data !== 'object') throw new Error('Empty Tidal track response')
  if (data.assetPresentation && data.assetPresentation !== 'FULL') {
    throw new Error(`Tidal track is ${data.assetPresentation}, not FULL`)
  }
  if (typeof data.manifest !== 'string' || !data.manifest.trim()) {
    throw new Error('Tidal track response missing manifest')
  }
  const decoded = Buffer.from(data.manifest, 'base64').toString('utf8').trim()
  if (data.manifestMimeType === 'application/dash+xml' || decoded.startsWith('<')) {
    throw new TidalDashManifestError()
  }
  const parsed = JSON.parse(decoded) as { mimeType?: string; encryptionType?: string; urls?: unknown }
  if (parsed.encryptionType && parsed.encryptionType !== 'NONE') {
    throw new Error(`Unsupported Tidal encryption: ${parsed.encryptionType}`)
  }
  const urls = Array.isArray(parsed.urls) ? parsed.urls : []
  const url = urls.find((u): u is string => typeof u === 'string' && /^https:\/\//i.test(u))
  if (!url) throw new Error('Tidal manifest contains no HTTPS audio URL')
  return {
    url,
    mimeType: typeof parsed.mimeType === 'string' && parsed.mimeType ? parsed.mimeType : 'audio/mp4',
  }
}

export async function tidalStreamTrack(
  id: string | number,
  quality?: string,
): Promise<{ url: string; mimeType: string; quality: string }> {
  const upper = quality?.toUpperCase()
  const requested = upper && ALLOWED_QUALITIES.has(upper) ? upper : 'HIGH'
  const bases = tidalStreamBases()
  const ask = async (q: string) => {
    const raw = await raceMirrors<{ data?: RawTidalTrackPayload } & RawTidalTrackPayload>(
      '/track/',
      { id: String(id), quality: q },
      bases,
      (payload) => {
        try {
          decodeTidalManifest(payload)
          return true
        } catch (err) {
          return err instanceof TidalDashManifestError
        }
      },
    )
    const decoded = decodeTidalManifest(raw)
    const actualQuality = (raw?.data ?? raw)?.audioQuality || q
    return { url: decoded.url, mimeType: decoded.mimeType, quality: actualQuality }
  }
  try {
    return await ask(requested)
  } catch (err) {
    if (err instanceof TidalDashManifestError && requested !== 'HIGH') {
      return await ask('HIGH')
    }
    throw err
  }
}

export async function tidalSearchTracks(query: string, limit: number): Promise<ClientTrack[]> {
  try {
    const res = await tidalApi<{ items?: TidalTrack[] }>('/v1/search/tracks', { query, limit })
    const items = res.items ?? []
    if (items.length) return items.filter((t) => t?.id).map(toClientTrack)
  } catch {
    // Fall back to HiFi mirrors when api.tidal.com is unreachable.
  }
  const raw = await raceMirrors<{ data?: { items?: TidalTrack[] }; items?: TidalTrack[] }>(
    '/search/',
    { s: query, limit },
    musicApiBases(),
    (d) => Array.isArray(d?.data?.items ?? d?.items),
  )
  const items = raw?.data?.items ?? raw?.items ?? []
  return items.filter((t) => t?.id).map(toClientTrack)
}

export async function tidalPlaylistTracks(uuid: string, limit: number): Promise<ClientTrack[]> {
  const res = await tidalApi<{ items?: TidalTrack[] }>(`/v1/playlists/${uuid}/tracks`, { limit })
  return (res.items ?? []).filter((t) => t?.id).map(toClientTrack)
}

export async function tidalRecommendations(id: string | number): Promise<ClientTrack[]> {
  const raw = await raceMirrors<{
    data?: { items?: { track?: TidalTrack }[] }
    items?: { track?: TidalTrack }[]
  }>('/recommendations/', { id: String(id) }, tidalStreamBases())
  const items = raw?.data?.items ?? raw?.items ?? []
  return items
    .map((entry) => entry?.track)
    .filter((t): t is TidalTrack => Boolean(t && t.id))
    .map(toClientTrack)
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Resolves a track from another source (e.g. SoundCloud/Deezer) onto Tidal by artist + title. */
export async function resolveTidalMatch(
  artist: string,
  title: string,
  duration?: number,
): Promise<ClientTrack | null> {
  const hits = await tidalSearchTracks(`${artist} ${title}`, 8)
  if (!hits.length) return null
  const wantTitle = norm(title)
  const wantArtist = norm(artist)
  let best = hits[0]
  let bestScore = -1
  for (const hit of hits) {
    let score = 0
    if (norm(hit.title) === wantTitle) score += 50
    else if (norm(hit.title).includes(wantTitle) || wantTitle.includes(norm(hit.title))) score += 25
    if (norm(hit.artist).includes(wantArtist) || wantArtist.includes(norm(hit.artist))) score += 35
    if (duration && hit.duration) {
      const diff = Math.abs(duration - hit.duration)
      if (diff <= 4) score += 20
      else if (diff <= 10) score += 10
    }
    if (score > bestScore) {
      bestScore = score
      best = hit
    }
  }
  return best
}
