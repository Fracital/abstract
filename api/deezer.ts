const DEEZER_API = 'https://api.deezer.com'

type Song = {
  id: number | string
  title: string
  artist?: { name?: string }
  album?: { title?: string; cover_medium?: string }
  duration?: number
}

export async function deezerSearch(query: string, limit: number) {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  const response = await fetch(`${DEEZER_API}/search/track?${params}`, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error('Deezer search failed')
  const { data } = (await response.json()) as { data?: Song[] }
  if (!data) throw new Error('Deezer search failed')

  return data.filter((song) => song.id).map((song) => ({
    source: 'deezer' as const,
    id: String(song.id),
    title: song.title || 'Untitled',
    artist: song.artist?.name || 'Unknown Artist',
    album: song.album?.title || 'Deezer',
    artwork: song.album?.cover_medium || '',
    duration: song.duration || 0,
  }))
}
