const DEEZER_API = 'https://api.deezer.com'

type Song = {
  id: number | string
  title: string
  artist?: { name?: string }
  album?: { title?: string; cover_medium?: string }
  duration?: number
  preview?: string
}

async function json<T>(path: string) {
  const response = await fetch(`${DEEZER_API}${path}`, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error('Deezer request failed')
  return response.json() as Promise<T>
}

function previewUrl(value?: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname.endsWith('.dzcdn.net')) return url.href
  } catch {}
  return null
}

export async function deezerSearch(query: string, limit: number) {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  const { data } = await json<{ data?: Song[] }>(`/search/track?${params}`)
  if (!data) throw new Error('Deezer search failed')

  return data.flatMap((song) => {
    const preview = previewUrl(song.preview)
    if (!preview) return []
    return [{
      source: 'deezer' as const,
      id: String(song.id),
      title: song.title || 'Untitled',
      artist: song.artist?.name || 'Unknown Artist',
      album: song.album?.title || 'Deezer',
      artwork: song.album?.cover_medium || '',
      duration: Math.min(song.duration || 30, 30),
      preview,
    }]
  })
}

export async function deezerPreview(id: string) {
  if (!/^\d{1,15}$/.test(id)) return null
  const track = await json<{ preview?: string }>(`/track/${id}`)
  return previewUrl(track.preview)
}
