export type RobloxExperience = { id: string; title: string; genre: string }

export const ROBLOX_FEATURED: readonly RobloxExperience[] = [
  { id: '6516141723', title: 'DOORS', genre: 'Horror' },
  { id: '189707', title: 'Natural Disaster Survival', genre: 'Survival' },
  { id: '192800', title: 'Work at a Pizza Place', genre: 'Simulation' },
  { id: '69184822', title: 'Theme Park Tycoon 2', genre: 'Building' },
  { id: '286090429', title: 'Arsenal', genre: 'Action' },
  { id: '1962086868', title: 'Tower of Hell', genre: 'Obstacle course' },
]

const PLACE_ID = /^[1-9]\d{0,18}$/

export function readRobloxPlaceId(input: string): string | null {
  const text = input.trim()
  if (PLACE_ID.test(text)) return text
  try {
    const url = new URL(/^https:\/\//i.test(text) ? text : `https://${text}`)
    if (!['www.roblox.com', 'roblox.com'].includes(url.hostname) || url.username || url.password || url.port) return null
    const id = /^\/games\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]
    return id && PLACE_ID.test(id) ? id : null
  } catch {
    return null
  }
}

export function validatedWebbloxUrl(value?: string): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null
    if (url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/blox/')) return null
    return url
  } catch {
    return null
  }
}

export function robloxPlayUrl(id: string, launcher: URL | null): string {
  if (!PLACE_ID.test(id)) throw new Error('Invalid Roblox place ID')
  if (!launcher) return `https://www.roblox.com/games/${id}`
  const url = new URL(launcher.href)
  url.searchParams.set('placeId', id)
  return url.href
}
