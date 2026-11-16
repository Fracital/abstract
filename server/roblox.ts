import type { IncomingMessage, ServerResponse } from 'node:http'
import { createMintHandler, toNodeListener } from './refract/refract-roblox-mint.js'

export type RobloxConfig = {
  partnerKey?: string
  origins: string[]
  getUserId: (request: IncomingMessage) => number | null
}

export const BLOX_PAGE = '/blox/blox.html'
export const BLOX_HEADERS = { 'Document-Isolation-Policy': 'isolate-and-require-corp' }

const LAUNCHES_PER_HOUR = 30

// http on loopback is allowed for local testing (the mint doc permits it). A token minted for a
// loopback origin only works from that same machine, so this doesn't widen access to the live sites.
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(body))
}

export function createRobloxMint(config: RobloxConfig) {
  const allowed = new Set(config.origins)
  const mint = config.partnerKey
    ? toNodeListener(
        createMintHandler({
          key: config.partnerKey,
          origins: (origin) => allowed.has(origin) || LOOPBACK.test(origin),
        }),
      )
    : null
  const launches = new Map<number, number[]>()

  return async (request: IncomingMessage, response: ServerResponse) => {
    if (!mint) return json(response, 503, { error: 'roblox is not set up on this server' })
    const userId = config.getUserId(request)
    if (userId === null) return json(response, 401, { error: 'sign in to play roblox' })
    const now = Date.now()
    const recent = (launches.get(userId) ?? []).filter((at) => now - at < 3_600_000)
    if (recent.length >= LAUNCHES_PER_HOUR) return json(response, 429, { error: 'too many games started this hour, try again later' })
    recent.push(now)
    launches.set(userId, recent)
    await mint(request, response)
  }
}
