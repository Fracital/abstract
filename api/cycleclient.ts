import type { CycleTLSClient } from 'cycletls'
import { existsSync } from 'node:fs'
import path from 'node:path'

export const BROWSER_JA3 =
  '771,4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53,0-23-65281-10-11-35-16-5-13-18-51-45-43-27-17513,29-23-24,0'

export const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const CHROME_H2 =
  '1:65536,3:1000,4:6291456,6:262144|15663105|0|m,a,s,p'

let clientPromise: Promise<CycleTLSClient> | null = null

function resolveCycleBinary(): string | undefined {
  const dir = path.join(process.cwd(), 'node_modules', 'cycletls', 'dist')
  const name =
    process.platform === 'darwin'
      ? process.arch === 'arm64' ? 'index-mac-arm64' : 'index-mac'
      : process.platform === 'linux'
        ? process.arch === 'arm64' ? 'index-arm64' : 'index'
        : process.platform === 'win32'
          ? 'index.exe'
          : 'index'
  const candidate = path.join(dir, name)
  return existsSync(candidate) ? candidate : undefined
}

export function getCycleTLS(): Promise<CycleTLSClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      const initCycleTLS = (await import('cycletls')).default
      const executablePath = resolveCycleBinary()
      return initCycleTLS({ autoExit: true, ...(executablePath ? { executablePath } : {}) })
    })()
  }
  return clientPromise
}

const sessionCookies: Record<string, string> = {}
let sessionReady = false

function parseCookieHeader(setCookie: string | string[] | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!setCookie) return cookies
  const values = Array.isArray(setCookie) ? setCookie : [setCookie]
  for (const val of values) {
    const parts = val.split(';')[0]
    const eq = parts.indexOf('=')
    if (eq > 0) cookies[parts.slice(0, eq).trim()] = parts.slice(eq + 1).trim()
  }
  return cookies
}

export function getCookieString(): string {
  return Object.entries(sessionCookies).map(([k, v]) => `${k}=${v}`).join('; ')
}

export function captureResponseCookies(headers: Record<string, unknown>) {
  const sc = (headers['Set-Cookie'] || headers['set-cookie']) as string | string[] | undefined
  Object.assign(sessionCookies, parseCookieHeader(sc))
}

export async function ensureSession(): Promise<void> {
  if (sessionReady) return
  const client = await getCycleTLS()
  const res = await client.get('https://duckduckgo.com/', {
    ja3: BROWSER_JA3,
    userAgent: BROWSER_UA,
    http2Fingerprint: CHROME_H2,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      'Upgrade-Insecure-Requests': '1',
    },
  })
  captureResponseCookies(res.headers as Record<string, unknown>)
  sessionReady = true
}
