import { BROWSER_UA } from './cycleclient.ts'

let cachedFeVersion: string | null = null
let cachedAt = 0
const CACHE_TTL = 10 * 60 * 1000

export async function getFeVersion(): Promise<string> {
  if (cachedFeVersion && Date.now() - cachedAt < CACHE_TTL) {
    return cachedFeVersion
  }

  try {
    const res = await fetch('https://duckduckgo.com/', {
      headers: { Accept: 'text/html', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(8_000),
    })
    const html = await res.text()

    const versionMatch = html.match(/data-version-tag="([^"]+)"/)
    if (versionMatch) {
      cachedFeVersion = versionMatch[1]
      cachedAt = Date.now()
      return cachedFeVersion
    }

    const serpMatch = html.match(/serp_\d{8}_\d{6}_ET-[a-f0-9]+/)
    if (serpMatch) {
      cachedFeVersion = serpMatch[0]
      cachedAt = Date.now()
      return cachedFeVersion
    }
  } catch {}

  cachedFeVersion = 'serp_20261214_071747_ET-db567bd8705e154ae1cb4a5ae4a39c5d7d6cee5c'
  cachedAt = Date.now()
  return cachedFeVersion
}
