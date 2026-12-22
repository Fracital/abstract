import { useSyncExternalStore } from 'react'

type MusicSource = 'tidal' | 'monochrome' | 'soundcloud' | 'deezer' | 'audius' | 'openverse' | 'archive' | 'radio'

export interface MusicTrack {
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

export interface MusicPlaylist {
  id: string
  name: string
  tracks: MusicTrack[]
  createdAt: number
}

export const MUSIC_GENRES = [
  { key: 'hits', label: 'Top hits' },
  { key: 'pop', label: 'Pop' },
  { key: 'hiphop', label: 'Hip-hop' },
  { key: 'indie', label: 'Indie' },
  { key: 'rock', label: 'Rock' },
  { key: 'rnb', label: 'R&B' },
  { key: 'latin', label: 'Latin' },
  { key: 'electronic', label: 'Electronic' },
  { key: 'kpop', label: 'K-pop' },
  { key: 'chill', label: 'Chill' },
] as const

export type MusicGenreKey = (typeof MUSIC_GENRES)[number]['key']

export const trackKey = (t: MusicTrack) => `${t.source}:${t.id}`
export const isPlayableTrack = (track?: MusicTrack) => Boolean(track?.id)
export const artUrl = (u?: string) => (u ? `/api/music/art?u=${encodeURIComponent(u)}` : '')
const streamUrl = (t: MusicTrack) => {
  const params = new URLSearchParams({
    id: String(t.id),
    source: t.source,
    title: t.title,
    artist: t.artist,
  })
  if (t.isrc) params.set('isrc', t.isrc)
  if (t.duration) params.set('duration', String(t.duration))
  return `/api/music/stream?${params.toString()}`
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00'
  const s = Math.floor(sec)
  const m = Math.floor(s / 60)
  const rem = String(s % 60).padStart(2, '0')
  return `${m}:${rem}`
}

export async function fetchMusicBrowse(
  genre: MusicGenreKey = 'hits',
): Promise<{ tracks: MusicTrack[]; featured: MusicTrack[] }> {
  const res = await fetch(`/api/music/browse?genre=${encodeURIComponent(genre)}`)
  if (!res.ok) throw new Error(`Music browse failed (${res.status})`)
  const data = (await res.json()) as {
    rows?: { tracks?: MusicTrack[]; featured?: MusicTrack[] }
  }
  return {
    tracks: data.rows?.tracks ?? [],
    featured: data.rows?.featured ?? [],
  }
}

export async function fetchMusicSearch(query: string): Promise<MusicTrack[]> {
  const res = await fetch(`/api/music/search?q=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error(`Music search failed (${res.status})`)
  const data = (await res.json()) as { items?: MusicTrack[] }
  return data.items ?? []
}

export type MusicLibraryStatus = 'ready' | 'unconfigured' | 'unavailable'

export async function fetchMusicLibrary(): Promise<MusicLibraryStatus> {
  const res = await fetch('/api/music/library')
  if (!res.ok) throw new Error('Music library status unavailable')
  const { status, configured } = (await res.json()) as { status?: MusicLibraryStatus; configured: boolean }
  return status ?? (configured ? 'ready' : 'unconfigured')
}

async function streamError(url: string) {
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(4000) })
    if (res.ok) {
      await res.body?.cancel()
      return 'This audio file could not be played in the browser.'
    }
    const { error } = (await res.json()) as { error?: string }
    if (error) return error
  } catch {}
  return 'The audio stream could not be reached.'
}

export type RepeatMode = 'off' | 'all' | 'one'

export interface PlayerState {
  queue: MusicTrack[]
  index: number
  playing: boolean
  loading: boolean
  playbackError: string
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: RepeatMode
  liked: MusicTrack[]
  recent: MusicTrack[]
  playlists: MusicPlaylist[]
}

const LIKED_KEY = 'abstract-v4:music:liked'
const RECENT_KEY = 'abstract-v4:music:recent'
const PLAYLISTS_KEY = 'abstract-v4:music:playlists'

function readJsonArray<T>(key: string): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function savePlaylists(next: MusicPlaylist[]) {
  try {
    localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(next))
  } catch {}
}

let state: PlayerState = {
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  playbackError: '',
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  muted: false,
  shuffle: false,
  repeat: 'off',
  liked: readJsonArray<MusicTrack>(LIKED_KEY),
  recent: readJsonArray<MusicTrack>(RECENT_KEY),
  playlists: readJsonArray<MusicPlaylist>(PLAYLISTS_KEY),
}

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const patch = (next: Partial<PlayerState>) => {
  state = { ...state, ...next }
  emit()
}

let audio: HTMLAudioElement | null = null

function getAudio(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio()
    audio.preload = 'auto'
    audio.volume = state.volume
    audio.addEventListener('loadstart', () => patch({ loading: true }))
    audio.addEventListener('canplay', () => patch({ loading: false }))
    audio.addEventListener('play', () => patch({ playing: true, loading: false, playbackError: '' }))
    audio.addEventListener('pause', () => patch({ playing: false }))
    audio.addEventListener('timeupdate', () =>
      patch({ currentTime: audio!.currentTime || 0, duration: audio!.duration || state.duration }),
    )
    audio.addEventListener('loadedmetadata', () =>
      patch({ duration: Number.isFinite(audio!.duration) ? audio!.duration : 0 }),
    )
    const player = audio
    player.addEventListener('error', () => {
      const url = player.src
      patch({ playing: false, loading: false, playbackError: 'Could not play this track.' })
      if (!url) return
      void streamError(url).then((error) => {
        if (player.src === url && player.error) patch({ playbackError: error })
      })
    })
    audio.addEventListener('ended', () => {
      if (state.repeat === 'one') {
        audio!.currentTime = 0
        void audio!.play().catch(() => {})
      } else {
        musicActions.next(true)
      }
    })
  }
  return audio
}

function loadCurrentTrack(autoPlay = true) {
  const track = state.queue[state.index]
  if (!track) return
  const el = getAudio()
  el.src = streamUrl(track)
  el.volume = state.muted ? 0 : state.volume

  const nextRecent = [track, ...state.recent.filter((t) => trackKey(t) !== trackKey(track))].slice(0, 30)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(nextRecent))
  } catch {}

  patch({
    currentTime: 0,
    duration: track.duration || 0,
    loading: true,
    playbackError: '',
    recent: nextRecent,
  })
  if (autoPlay) {
    void el.play().catch(() => patch({ playing: false, loading: false }))
  }
}

export const musicActions = {
  playList(tracks: MusicTrack[], startIndex = 0) {
    if (!tracks.length) return
    const selection = Math.max(0, Math.min(startIndex, tracks.length - 1))
    if (!isPlayableTrack(tracks[selection])) return
    const queue = tracks.filter(isPlayableTrack)
    const index = tracks.slice(0, selection).filter(isPlayableTrack).length
    patch({ queue, index })
    loadCurrentTrack(true)
  },
  toggle() {
    if (state.index < 0 || !state.queue[state.index]) return
    const el = getAudio()
    if (el.paused) void el.play().catch(() => {})
    else el.pause()
  },
  next(fromEnded = false) {
    const len = state.queue.length
    if (!len) return
    if (state.shuffle && len > 1) {
      let idx = Math.floor(Math.random() * len)
      if (idx === state.index) idx = (idx + 1) % len
      patch({ index: idx })
      loadCurrentTrack(true)
      return
    }
    const nextIdx = state.index + 1
    if (nextIdx < len) {
      patch({ index: nextIdx })
      loadCurrentTrack(true)
    } else if (state.repeat === 'all' || !fromEnded) {
      patch({ index: 0 })
      loadCurrentTrack(true)
    } else {
      patch({ playing: false })
    }
  },
  prev() {
    if (!state.queue.length) return
    const el = getAudio()
    if (el.currentTime > 3) {
      el.currentTime = 0
      return
    }
    const prevIdx = state.index > 0 ? state.index - 1 : state.queue.length - 1
    patch({ index: prevIdx })
    loadCurrentTrack(true)
  },
  seek(sec: number) {
    const el = getAudio()
    if (!Number.isFinite(sec)) return
    el.currentTime = Math.max(0, sec)
    patch({ currentTime: el.currentTime })
  },
  setVolume(vol: number) {
    const v = Math.max(0, Math.min(1, vol))
    const el = getAudio()
    el.volume = v
    patch({ volume: v, muted: v === 0 })
  },
  toggleMute() {
    const nextMuted = !state.muted
    const el = getAudio()
    el.volume = nextMuted ? 0 : state.volume
    patch({ muted: nextMuted })
  },
  toggleShuffle() {
    patch({ shuffle: !state.shuffle })
  },
  cycleRepeat() {
    const order: RepeatMode[] = ['off', 'all', 'one']
    const next = order[(order.indexOf(state.repeat) + 1) % order.length]
    patch({ repeat: next })
  },
  toggleLike(track: MusicTrack) {
    const key = trackKey(track)
    const exists = state.liked.some((t) => trackKey(t) === key)
    const nextLiked = exists ? state.liked.filter((t) => trackKey(t) !== key) : [track, ...state.liked]
    try {
      localStorage.setItem(LIKED_KEY, JSON.stringify(nextLiked))
    } catch {}
    patch({ liked: nextLiked })
  },
  addToQueue(track: MusicTrack) {
    if (!isPlayableTrack(track)) return
    if (!state.queue.length) {
      this.playList([track], 0)
      return
    }
    patch({ queue: [...state.queue, track] })
  },
  removeFromQueue(idx: number) {
    if (idx < 0 || idx >= state.queue.length) return
    const nextQueue = state.queue.filter((_, i) => i !== idx)
    let nextIndex = state.index
    if (idx < state.index) nextIndex -= 1
    else if (idx === state.index) {
      if (!nextQueue.length) {
        getAudio().pause()
        patch({ queue: [], index: -1, playing: false })
        return
      }
      nextIndex = Math.min(nextIndex, nextQueue.length - 1)
      patch({ queue: nextQueue, index: nextIndex })
      loadCurrentTrack(state.playing)
      return
    }
    patch({ queue: nextQueue, index: nextIndex })
  },
  createPlaylist(rawName: string): MusicPlaylist | null {
    const name = rawName.trim()
    if (!name) return null
    const pl: MusicPlaylist = {
      id: crypto.randomUUID(),
      name,
      tracks: [],
      createdAt: Date.now(),
    }
    const next = [pl, ...state.playlists]
    savePlaylists(next)
    patch({ playlists: next })
    return pl
  },
  deletePlaylist(id: string) {
    const next = state.playlists.filter((p) => p.id !== id)
    savePlaylists(next)
    patch({ playlists: next })
  },
  addTrackToPlaylist(playlistId: string, track: MusicTrack) {
    const k = trackKey(track)
    const next = state.playlists.map((p) => {
      if (p.id !== playlistId) return p
      if (p.tracks.some((t) => trackKey(t) === k)) return p
      return { ...p, tracks: [...p.tracks, track] }
    })
    savePlaylists(next)
    patch({ playlists: next })
  },
  removeTrackFromPlaylist(playlistId: string, key: string) {
    const next = state.playlists.map((p) =>
      p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => trackKey(t) !== key) } : p,
    )
    savePlaylists(next)
    patch({ playlists: next })
  },
}

export const getCurrentTrack = (s: PlayerState = state): MusicTrack | null => s.queue[s.index] ?? null

export function useMusicStore(): PlayerState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}
