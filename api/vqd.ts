import type { IncomingMessage, ServerResponse } from 'node:http'
import { BROWSER_JA3, BROWSER_UA, CHROME_H2, captureResponseCookies, ensureSession, getCookieString, getCycleTLS } from './cycleclient.ts'
import { getFeVersion } from './fe-version.ts'

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

export async function handleVqd(_req: IncomingMessage, res: ServerResponse) {
  try {
    await ensureSession()
    const feVersion = await getFeVersion()
    const client = await getCycleTLS()
    const r = await client.get('https://duckduckgo.com/duckchat/v1/status', {
      ja3: BROWSER_JA3,
      userAgent: BROWSER_UA,
      http2Fingerprint: CHROME_H2,
      headers: {
        'x-vqd-accept': '1',
        'Cache-Control': 'no-store',
        Accept: '*/*',
        Cookie: getCookieString(),
      },
    })
    captureResponseCookies(r.headers as Record<string, unknown>)
    if (r.status !== 200) return sendJson(res, 502, { error: `Status fetch failed: ${r.status}` })

    const rawChallenge = (r.headers['x-vqd-hash-1'] || r.headers['X-Vqd-Hash-1']) as string | string[] | undefined
    const challengeB64 = Array.isArray(rawChallenge) ? rawChallenge[0] : rawChallenge
    if (!challengeB64) return sendJson(res, 502, { error: 'No VQD hash in response' })

    sendJson(res, 200, { challengeB64, feVersion, ua: BROWSER_UA })
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to fetch VQD' })
  }
}
