const downloader = process.env.MUSIC_DEEZER_URL?.replace(/\/+$/, '')
export const downloadsEnabled = Boolean(downloader)

async function json<T>(url: string, body?: object) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Deezer request failed')
  return response.json() as Promise<T>
}

type Song = {
  id: number | string
  title: string
  artist: string | { name: string }
  album: string | { title: string; cover_medium: string }
  img_url?: string
  preview_url?: string
  preview?: string
}

export async function deezerSearch(query: string, limit: number) {
  const songs: Song[] = downloader
    ? await json<Song[]>(`${downloader}/search`, { type: 'track', query })
    : (await json<{ data: Song[] }>(`https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=${limit}`)).data
  return songs.filter(song => song.preview_url || song.preview).slice(0, limit).map(song => ({
    source: 'deezer' as const,
    id: song.id,
    title: song.title,
    artist: typeof song.artist === 'string' ? song.artist : song.artist.name,
    album: typeof song.album === 'string' ? song.album : song.album.title,
    artwork: typeof song.album === 'string' ? song.img_url ?? '' : song.album.cover_medium,
    duration: 30,
    preview: song.preview_url || song.preview,
  }))
}

export async function deezerPreview(id: string) {
  if (!/^\d{1,15}$/.test(id)) return null
  return (await json<{ preview?: string }>(`https://api.deezer.com/track/${id}`)).preview || null
}

export async function downloadTrack(id: number) {
  const result = await json<{ task_id: number }>(`${downloader}/download`, {
    type: 'track', music_id: id, add_to_playlist: false, create_zip: false,
  })
  if (!result.task_id) throw new Error('Download rejected')
}
