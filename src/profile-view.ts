// Pure helpers for the profile card. Kept free of React/DOM so they can be unit tested with node:test.

export type BioPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string }

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi
const TRAILING = /[.,;:!?)\]}'"]+$/

/** Split a bio into plain text and http(s) links. Only real URLs the user typed become links. */
export function bioParts(bio: string): BioPart[] {
  const parts: BioPart[] = []
  let last = 0
  for (const match of bio.matchAll(URL_RE)) {
    let raw = match[0]
    const trail = raw.match(TRAILING)?.[0] ?? ''
    raw = raw.slice(0, raw.length - trail.length)
    const start = match.index ?? 0
    let href: string | null = null
    try {
      const url = new URL(raw)
      if (url.protocol === 'http:' || url.protocol === 'https:') href = url.href
    } catch {}
    if (!href) continue
    if (start > last) parts.push({ kind: 'text', text: bio.slice(last, start) })
    parts.push({ kind: 'link', text: raw, href })
    last = start + raw.length
  }
  if (last < bio.length) parts.push({ kind: 'text', text: bio.slice(last) })
  return parts
}

type TrackLike = { title: string; artist: string; artwork: string; album?: string }
type PlayerLike = { queue: TrackLike[]; index: number; playing: boolean; time: number; duration: number }

export type NowPlaying = { title: string; artist: string; artwork: string; time: number; duration: number }

/** Real in-app playback only: returns null unless a track is actually playing right now. */
export function nowPlaying(state: PlayerLike): NowPlaying | null {
  const track = state.queue[state.index]
  if (!state.playing || !track || !track.title) return null
  const duration = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : 0
  const time = Number.isFinite(state.time) ? Math.max(0, Math.min(state.time, duration || state.time)) : 0
  return { title: track.title, artist: track.artist, artwork: track.artwork, time, duration }
}

export function clock(seconds: number) {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
