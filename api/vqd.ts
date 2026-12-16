import type { IncomingMessage, ServerResponse } from 'node:http'
import { BROWSER_UA, captureResponseCookies, ensureSession, getCookieString, getCycleTLS } from './cycleclient.ts'
import { getFeVersion } from './fe-version.ts'

export async function handleVqd(_req: IncomingMessage, res: ServerResponse) {
  try {
    await ensureSession()
    const feVersion = await getFeVersion()
    const client = await getCycleTLS()
    const cookie = getCookieString()

    const upstream = await client.get('https://duckduckgo.com/duckchat/v1/status', {
      headers: {
        'x-vqd-accept': '1',
        'Cache-Control': 'no-store',
        Accept: '*/*',
        ...(cookie ? { Cookie: cookie } : {}),
      },
    })

    captureResponseCookies(upstream.headers)

    if (upstream.status !== 200) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: `Status fetch failed: ${upstream.status}` }))
      return
    }

    const rawChallenge = upstream.headers['x-vqd-hash-1'] || upstream.headers['X-Vqd-Hash-1']
    const challengeB64 = Array.isArray(rawChallenge) ? rawChallenge[0] : rawChallenge

    if (!challengeB64) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: 'No VQD hash in response', keys: Object.keys(upstream.headers).join(',') }))
      return
    }

    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ challengeB64, feVersion, ua: BROWSER_UA }))
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to fetch VQD' }))
  }
}
