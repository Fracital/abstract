// Pure helpers for the chat profile card (opened from a message avatar or the member list).
// Kept free of React/DOM so they can be unit tested with node:test.

export type PresenceEntry = { activity: string; detail: string }

export type CardPresence =
  | { kind: 'music'; heading: string; title: string; artist: string }
  | { kind: 'status'; heading: string }

const STATUS_LABEL: Record<string, string> = {
  games: 'Playing games',
  ai: 'Using the AI',
  chat: 'In chat',
  browsing: 'Browsing the web',
}

/**
 * Describe what the server says this user is doing right now. Only the user's own reported
 * presence (relayed by the server) is used; nothing is guessed from the viewer's own state,
 * and offline users never show an activity, even if a stale entry is still cached.
 */
export function cardPresence(online: boolean, entry: PresenceEntry | undefined): CardPresence | null {
  if (!online || !entry) return null
  if (entry.activity === 'listening' || entry.activity === 'music') {
    const detail = entry.detail.trim()
    if (!detail) return { kind: 'status', heading: 'Listening to music' }
    // The reporter formats detail as "title — artist" (artist optional).
    const split = detail.lastIndexOf(' — ')
    const title = split > 0 ? detail.slice(0, split) : detail
    const artist = split > 0 ? detail.slice(split + 3) : ''
    return { kind: 'music', heading: 'Listening to music', title, artist }
  }
  const label = STATUS_LABEL[entry.activity]
  return label ? { kind: 'status', heading: label } : null
}
