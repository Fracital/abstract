import type { IncomingMessage, ServerResponse } from 'node:http'

// Read-only proxy for Roblox's PUBLIC JSON APIs (game and profile info). These are open,
// unauthenticated endpoints, but they are CORS-locked and spread across subdomains, so the
// browser can't call them directly. Nothing here touches anyone's Roblox login or password.

export type RobloxApiConfig = { getUserId: (request: IncomingMessage) => number | null }

const TIMEOUT = 12_000
const CACHE_MS = 60_000

const get = async (url: string) => {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) })
  if (!response.ok) throw new Error(`roblox answered ${response.status}`)
  return response.json() as Promise<Record<string, unknown>>
}

const post = async (url: string, body: unknown) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (!response.ok) throw new Error(`roblox answered ${response.status}`)
  return response.json() as Promise<Record<string, unknown>>
}

const cache = new Map<string, { at: number; value: unknown }>()
const cached = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T
  const value = await load()
  cache.set(key, { at: Date.now(), value })
  return value
}

// placeId -> universeId never changes, so keep it for the process lifetime.
const universeOf = new Map<string, number>()
async function resolveUniverse(placeId: string): Promise<number | null> {
  const known = universeOf.get(placeId)
  if (known !== undefined) return known
  try {
    const data = await get(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`)
    const id = Number(data.universeId)
    if (Number.isFinite(id)) {
      universeOf.set(placeId, id)
      return id
    }
  } catch {}
  return null
}

type GameRow = { universe: unknown; id?: number }
type IconRow = { targetId: unknown; imageUrl?: unknown; state?: unknown }

async function detailsFor(universeIds: number[]) {
  if (universeIds.length === 0) return { games: [] as Record<string, unknown>[], icons: new Map<number, string>() }
  const ids = universeIds.join(',')
  const [games, icons] = await Promise.all([
    get(`https://games.roblox.com/v1/games?universeIds=${ids}`).then((data) => (Array.isArray(data.data) ? data.data : [])),
    get(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${ids}&size=256x256&format=Png&returnPolicy=PlaceHolder`)
      .then((data) => (Array.isArray(data.data) ? (data.data as IconRow[]) : []))
      .catch(() => [] as IconRow[]),
  ])
  const iconFor = new Map<number, string>()
  for (const row of icons) if (row.state === 'Completed' && typeof row.imageUrl === 'string') iconFor.set(Number(row.targetId), row.imageUrl)
  return { games: games as Record<string, unknown>[], icons: iconFor }
}

const toGame = (game: Record<string, unknown>, icon: string | undefined) => ({
  universeId: Number(game.id),
  placeId: Number(game.rootPlaceId),
  name: typeof game.name === 'string' ? game.name : 'Roblox game',
  playing: Number(game.playing) || 0,
  icon: icon ?? null,
})

const games = async (placeIds: string[]) => {
  const valid = placeIds.filter((id) => /^\d{1,15}$/.test(id)).slice(0, 30)
  const universes = (await Promise.all(valid.map(resolveUniverse))).filter((id): id is number => id !== null)
  const { games: detail, icons } = await detailsFor(universes)
  const byUniverse = new Map(detail.map((game) => [Number((game as GameRow).id), game]))
  // keep the caller's order
  return universes.flatMap((universe) => {
    const game = byUniverse.get(universe)
    return game ? [toGame(game, icons.get(universe))] : []
  })
}

const search = async (query: string) => {
  const url = `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(query)}&pageToken=&sessionId=abstract`
  const data = await get(url)
  const groups = Array.isArray(data.searchResults) ? (data.searchResults as { contentGroupType?: string; contents?: unknown[] }[]) : []
  const found = groups
    .filter((group) => group.contentGroupType === 'Game')
    .flatMap((group) => (Array.isArray(group.contents) ? group.contents : []))
    .slice(0, 24) as Record<string, unknown>[]
  const universes = found.map((game) => Number(game.universeId)).filter((id) => Number.isFinite(id))
  const { icons } = await detailsFor(universes)
  return found.flatMap((game) => {
    const universeId = Number(game.universeId)
    const placeId = Number(game.rootPlaceId)
    if (!Number.isFinite(universeId) || !Number.isFinite(placeId)) return []
    return [
      {
        universeId,
        placeId,
        name: typeof game.name === 'string' ? game.name : 'Roblox game',
        playing: Number(game.playerCount) || 0,
        icon: icons.get(universeId) ?? null,
      },
    ]
  })
}

type LiteProfile = { id: number; name: string; displayName: string; verified: boolean; avatar: string | null; profileUrl: string }

async function profiles(terms: string[]): Promise<LiteProfile[]> {
  const wanted = [...new Set(terms.map((term) => term.trim()).filter(Boolean))].slice(0, 12)
  const names = wanted.filter((term) => !/^\d{1,15}$/.test(term))
  const ids = wanted.filter((term) => /^\d{1,15}$/.test(term)).map(Number)

  const byId = new Map<number, { name: string; displayName: string; verified: boolean }>()

  if (names.length) {
    const found = await post('https://users.roblox.com/v1/usernames/users', { usernames: names, excludeBannedUsers: false })
    for (const row of Array.isArray(found.data) ? (found.data as Record<string, unknown>[]) : []) {
      const id = Number(row.id)
      if (!Number.isFinite(id) || typeof row.name !== 'string') continue
      byId.set(id, {
        name: row.name,
        displayName: typeof row.displayName === 'string' ? row.displayName : row.name,
        verified: row.hasVerifiedBadge === true,
      })
    }
  }

  for (const id of ids) {
    try {
      const detail = await get(`https://users.roblox.com/v1/users/${id}`)
      if (typeof detail.name === 'string') {
        byId.set(id, {
          name: detail.name,
          displayName: typeof detail.displayName === 'string' ? detail.displayName : detail.name,
          verified: detail.hasVerifiedBadge === true,
        })
      }
    } catch {}
  }

  const all = [...byId.keys()]
  if (all.length === 0) return []
  const avatars = await get(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${all.join(',')}&size=150x150&format=Png`)
    .then((data) => (Array.isArray(data.data) ? (data.data as IconRow[]) : []))
    .catch(() => [] as IconRow[])
  const avatarFor = new Map<number, string>()
  for (const row of avatars) if (row.state === 'Completed' && typeof row.imageUrl === 'string') avatarFor.set(Number(row.targetId), row.imageUrl)

  return all.map((id) => {
    const info = byId.get(id)!
    return {
      id,
      name: info.name,
      displayName: info.displayName,
      verified: info.verified,
      avatar: avatarFor.get(id) ?? null,
      profileUrl: `https://www.roblox.com/users/${id}/profile`,
    }
  })
}

async function userProfile(term: string) {
  let id: number | null = /^\d{1,15}$/.test(term) ? Number(term) : null
  if (id === null) {
    const found = await post('https://users.roblox.com/v1/usernames/users', { usernames: [term], excludeBannedUsers: false })
    const first = Array.isArray(found.data) ? (found.data[0] as { id?: unknown }) : null
    id = first && Number.isFinite(Number(first.id)) ? Number(first.id) : null
  }
  if (id === null) return null
  const [detail, avatars] = await Promise.all([
    get(`https://users.roblox.com/v1/users/${id}`),
    get(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png`)
      .then((data) => (Array.isArray(data.data) ? data.data : []))
      .catch(() => []),
  ])
  if (typeof detail.name !== 'string') return null
  const avatar = (avatars[0] as IconRow | undefined)?.imageUrl
  return {
    id,
    name: detail.name,
    displayName: typeof detail.displayName === 'string' ? detail.displayName : detail.name,
    description: typeof detail.description === 'string' ? detail.description.slice(0, 1000) : '',
    created: typeof detail.created === 'string' ? detail.created : null,
    banned: detail.isBanned === true,
    verified: detail.hasVerifiedBadge === true,
    avatar: typeof avatar === 'string' ? avatar : null,
    profileUrl: `https://www.roblox.com/users/${id}/profile`,
  }
}

export async function handleRobloxApi(request: IncomingMessage, response: ServerResponse, config: RobloxApiConfig) {
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    response.end(JSON.stringify(body))
  }
  if (request.method !== 'GET') return send(405, { error: 'method not allowed' })
  if (config.getUserId(request) === null) return send(401, { error: 'sign in first' })

  const url = new URL(request.url ?? '/', 'http://localhost')
  const action = url.pathname.replace(/^\/api\/roblox\/?/, '')
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 100)

  try {
    if (action === 'games') {
      const ids = (url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
      return send(200, { games: await cached(`games:${ids.join(',')}`, () => games(ids)) })
    }
    if (action === 'search') {
      if (query.length < 2) return send(200, { games: [] })
      return send(200, { games: await cached(`search:${query.toLowerCase()}`, () => search(query)) })
    }
    if (action === 'user') {
      if (!query) return send(400, { error: 'enter a username or user id' })
      const profile = await cached(`user:${query.toLowerCase()}`, () => userProfile(query))
      return profile ? send(200, { profile }) : send(404, { error: 'no roblox user by that name' })
    }
    if (action === 'users') {
      const terms = query.split(/[\s,]+/).filter(Boolean)
      if (terms.length === 0) return send(400, { error: 'enter one or more usernames or ids' })
      const list = await cached(`users:${terms.map((term) => term.toLowerCase()).sort().join(',')}`, () => profiles(terms))
      return list.length ? send(200, { profiles: list }) : send(404, { error: 'no roblox users by those names' })
    }
    return send(404, { error: 'unknown roblox route' })
  } catch (reason) {
    send(502, { error: reason instanceof Error ? reason.message : 'roblox request failed' })
  }
}
