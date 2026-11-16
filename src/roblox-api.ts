export type RobloxGame = {
  universeId: number
  placeId: number
  name: string
  playing: number
  icon: string | null
}

export type RobloxLiteProfile = {
  id: number
  name: string
  displayName: string
  verified: boolean
  avatar: string | null
  profileUrl: string
}

export type RobloxProfile = {
  id: number
  name: string
  displayName: string
  description: string
  created: string | null
  banned: boolean
  verified: boolean
  avatar: string | null
  profileUrl: string
}

async function call<T>(path: string): Promise<T> {
  const response = await fetch(`/api/roblox/${path}`, { headers: { accept: 'application/json' } })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `roblox answered ${response.status}`)
  return data as T
}

export const robloxApi = {
  games: (placeIds: (number | string)[]) => call<{ games: RobloxGame[] }>(`games?ids=${placeIds.join(',')}`),
  search: (query: string) => call<{ games: RobloxGame[] }>(`search?q=${encodeURIComponent(query)}`),
  user: (term: string) => call<{ profile: RobloxProfile }>(`user?q=${encodeURIComponent(term)}`),
  users: (terms: string) => call<{ profiles: RobloxLiteProfile[] }>(`users?q=${encodeURIComponent(terms)}`),
}
