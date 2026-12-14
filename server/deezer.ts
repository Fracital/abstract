import { statfs } from 'node:fs/promises'

const baseUrl = () => process.env.MUSIC_DEEZER_URL?.replace(/\/+$/, '')
export const downloadsEnabled = () => Boolean(baseUrl())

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
  artist: { name: string }
  album: { title: string; cover_medium: string }
  duration: number
  preview?: string
}

export async function deezerSearch(query: string, limit: number) {
  // The downloader's search response omits track lengths. Use catalog metadata for the list.
  const { data } = await json<{ data: Song[] }>(`https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=${limit}`)
  const full = downloadsEnabled()
  return data.filter(song => full || song.preview).map(song => ({
    source: 'deezer' as const,
    id: song.id,
    title: song.title,
    artist: song.artist.name,
    album: song.album.title,
    artwork: song.album.cover_medium,
    duration: full ? song.duration : 30,
    preview: song.preview,
  }))
}

export async function deezerPreview(id: string) {
  if (!/^\d{1,15}$/.test(id)) return null
  return (await json<{ preview?: string }>(`https://api.deezer.com/track/${id}`)).preview || null
}

type Task = { id: number; result: string; state: string; exception: string }
const pending = new Map<number, Promise<string>>()
const saved = new Map<number, string>()

// The downloader returns an HTML-escaped Python list containing one relative path.
function audioPath(result: string) {
  const decoded = result.replaceAll('&#39;', "'").replaceAll('&#34;', '"')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
  const file = /^\[(['"])songs\/([^/]+\.(?:mp3|flac))\1\]$/i.exec(decoded)?.[2]
  if (!file) throw new Error('No audio file returned')
  return `/downloads/songs/${encodeURIComponent(file.replace(/\\(['"\\])/g, '$1'))}?as_attachment=false`
}

async function prepare(id: number) {
  const downloader = baseUrl()
  if (!downloader) throw new Error('Downloader unavailable')
  const cached = saved.get(id)
  if (cached) {
    const check = await fetch(cached, { method: 'HEAD', signal: AbortSignal.timeout(5000) })
    if (check.ok) return cached
    saved.delete(id)
  }
  // Leave room for the app and chat database on the shared VPS volume.
  const disk = await statfs(process.cwd())
  if (disk.bavail * disk.bsize < 1024 ** 3) throw new Error('Insufficient space for new tracks')
  const { task_id } = await json<{ task_id: number }>(`${downloader}/download`, {
    type: 'track', music_id: id, add_to_playlist: false, create_zip: false,
  })
  if (!task_id) throw new Error('Download rejected')
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 600))
    const tasks = await json<Task[]>(`${downloader}/queue`)
    const task = tasks.find(item => item.id === task_id)
    if (!task) throw new Error('Download disappeared')
    if (task.exception && task.exception !== 'None') throw new Error('Download failed')
    if (task.state === 'mission accomplished') {
      const url = downloader + audioPath(task.result)
      if (saved.size >= 1000) saved.delete(saved.keys().next().value!)
      saved.set(id, url)
      return url
    }
  }
  throw new Error('Download timed out')
}

export function downloadTrack(id: number) {
  const existing = pending.get(id)
  if (existing) return existing
  if (pending.size >= 12) return Promise.reject(new Error('Playback queue busy'))
  const job = prepare(id).finally(() => pending.delete(id))
  pending.set(id, job)
  return job
}
