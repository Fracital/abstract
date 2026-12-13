export type MusicSource = 'deezer' | 'audius' | 'openverse' | 'archive' | 'radio'

export const MUSIC_SOURCES: { key: MusicSource; label: string; note: string }[] = [
  { key: 'deezer', label: 'deezer', note: 'songs & artists' },
  { key: 'audius', label: 'audius', note: '1M+ full songs' },
  { key: 'openverse', label: 'openverse', note: 'CC full songs' },
  { key: 'archive', label: 'archive.org', note: 'millions of audio' },
  { key: 'radio', label: 'radio', note: '40k+ live stations' },
]

export type MusicTrack = {
  id: number | string
  title: string
  artist: string
  artistId?: number
  album?: string
  albumId?: number
  artwork: string
  duration: number
  explicit?: boolean
  source?: MusicSource | 'tidal' | 'ytm'
}

export type MusicAlbum = {
  id: number
  title: string
  cover: string
  artist: { id: number; name: string }
  releaseDate?: string
  numberOfTracks?: number
  type?: string
}

export type MusicArtist = { id: number; name: string; picture: string }

export type Browse = { rows: Record<string, MusicTrack[]>; albums: MusicAlbum[] }
export type SearchResults = { items: MusicTrack[]; albums: MusicAlbum[]; artists: MusicArtist[] }
export type AlbumPage = { album: MusicAlbum; tracks: MusicTrack[] }
export type ArtistPage = { artist: MusicArtist; albums: MusicAlbum[]; eps: MusicAlbum[]; tracks: MusicTrack[] }

export const GENRES: { key: string; name: string }[] = [
  { key: 'hits', name: 'top hits' },
  { key: 'pop', name: 'pop' },
  { key: 'hiphop', name: 'hip-hop' },
  { key: 'rnb', name: 'r&b' },
  { key: 'indie', name: 'indie' },
  { key: 'rock', name: 'rock' },
  { key: 'electronic', name: 'electronic' },
  { key: 'latin', name: 'latin' },
  { key: 'kpop', name: 'k-pop' },
  { key: 'chill', name: 'chill' },
]

async function call<T>(path: string): Promise<T> {
  const response = await fetch(`/api/music/${path}`)
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `the music server answered ${response.status}`)
  return data as T
}

export const musicApi = {
  browse: (source: MusicSource = 'audius') => call<Browse>(`browse?source=${encodeURIComponent(source)}`),
  search: (query: string, source: MusicSource = 'audius') =>
    call<SearchResults>(`search?q=${encodeURIComponent(query)}&source=${encodeURIComponent(source)}&limit=30`),
  album: (id: number) => call<AlbumPage>(`album/${id}`),
  similarAlbums: (id: number) => call<{ albums: MusicAlbum[] }>(`album/${id}/similar`),
  artist: (id: number) => call<ArtistPage>(`artist/${id}`),
  similarArtists: (id: number) => call<{ artists: MusicArtist[] }>(`artist/${id}/similar`),
  lookupAlbum: (artist: string, title: string) =>
    call<{ id: number }>(`lookup/album?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`),
  lookupArtist: (name: string) => call<{ id: number }>(`lookup/artist?name=${encodeURIComponent(name)}`),
}

export const artUrl = (url: string | undefined) => (url ? `/api/music/art?u=${encodeURIComponent(url)}` : '')

export const streamUrl = (track: MusicTrack) =>
  `/api/music/stream?${new URLSearchParams({
    id: String(track.id),
    ...(track.source === 'deezer' ? { playback: 'v2' } : {}),
    source: track.source ?? 'audius',
    title: track.title,
    artist: track.artist,
    duration: String(Math.round(track.duration || 0)),
  })}`

export const trackKey = (track: MusicTrack) => `${track.source ?? 'audius'}:${track.id}`

export const clock = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}
