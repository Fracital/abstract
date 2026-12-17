import type { ServerResponse } from 'node:http'
import { ROBLOX_FEATURED, validatedWebbloxUrl } from '../src/lib/roblox.ts'

const ICONS_URL = new URL('https://thumbnails.roblox.com/v1/places/gameicons')
const PLACE_IDS = new Set(ROBLOX_FEATURED.map(({ id }) => id))
ICONS_URL.search = new URLSearchParams({
  placeIds: [...PLACE_IDS].join(','),
  returnPolicy: 'PlaceHolder',
  size: '256x256',
  format: 'Png',
  isCircular: 'false',
}).toString()

type Covers = Record<string, string>
let coverCache: { data: Covers; expires: number } | undefined
let coverRequest: Promise<Covers> | undefined

function sendJson(res: ServerResponse, payload: unknown, cacheControl = 'no-store') {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl })
  res.end(JSON.stringify(payload))
}

function approvedImage(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname.endsWith('.rbxcdn.com') ? url.href : null
  } catch {
    return null
  }
}

async function readCovers(): Promise<Covers> {
  if (coverCache && coverCache.expires > Date.now()) return coverCache.data
  coverRequest ??= (async () => {
    try {
      const response = await fetch(ICONS_URL, { signal: AbortSignal.timeout(3500), redirect: 'error' })
      if (!response.ok) throw new Error('Roblox covers are unavailable.')
      const payload = await response.json() as { data?: unknown }
      const covers: Covers = {}
      for (const cover of Array.isArray(payload.data) ? payload.data : []) {
        const id = String(cover?.targetId)
        const image = approvedImage(cover?.imageUrl)
        if (PLACE_IDS.has(id) && image && cover?.state === 'Completed') covers[id] = image
      }
      coverCache = { data: covers, expires: Date.now() + (Object.keys(covers).length ? 3_600_000 : 60_000) }
      return covers
    } catch {
      const data = coverCache?.data ?? {}
      coverCache = { data, expires: Date.now() + 60_000 }
      return data
    } finally {
      coverRequest = undefined
    }
  })()
  return coverRequest
}

export function sendRobloxLauncher(res: ServerResponse) {
  const launcherUrl = validatedWebbloxUrl(process.env.WEBBLOX_URL)?.href ?? null
  sendJson(res, { launcherUrl })
}

export async function sendRobloxCovers(res: ServerResponse) {
  sendJson(res, { covers: await readCovers() }, 'public, max-age=60')
}
