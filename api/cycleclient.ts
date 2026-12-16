import type { CycleTLSClient } from 'cycletls'
import { existsSync } from 'node:fs'
import path from 'node:path'

export const BROWSER_JA3 =
  '771,4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53,0-23-65281-10-11-35-16-5-13-18-51-45-43-27-17513,29-23-24,0'

export const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const CHROME_H2 = '1:65536,3:1000,4:6291456,6:262144|15663105|0|m,a,s,p'

export interface HttpResponseLike {
  status: number
  headers: Record<string, string | string[]>
  data: unknown
  text: () => Promise<string>
}

export interface TransportClient {
  get: (url: string, opts: { headers?: Record<string, string>; timeout?: number }) => Promise<HttpResponseLike>
  post: (
    url: string,
    opts: { body?: string; headers?: Record<string, string>; timeout?: number },
  ) => Promise<HttpResponseLike>
}

let clientPromise: Promise<TransportClient> | null = null

function createFetchFallback(): TransportClient {
  const request = async (
    url: string,
    method: 'GET' | 'POST',
    opts: { body?: string; headers?: Record<string, string>; timeout?: number },
  ): Promise<HttpResponseLike> => {
    const res = await fetch(url, {
      method,
      body: opts.body,
      headers: { 'User-Agent': BROWSER_UA, ...(opts.headers ?? {}) },
      signal: opts.timeout ? AbortSignal.timeout(opts.timeout) : AbortSignal.timeout(30_000),
    })
    const headers: Record<string, string | string[]> = {}
    res.headers.forEach((val, key) => {
      headers[key] = val
    })
    const setCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.()
    if (setCookie && setCookie.length > 0) headers['set-cookie'] = setCookie
    const rawText = await res.text()
    return {
      status: res.status,
      headers,
      data: rawText,
      text: async () => rawText,
    }
  }
  return {
    get: (url, opts) => request(url, 'GET', opts),
    post: (url, opts) => request(url, 'POST', opts),
  }
}

function resolveCycleBinary(): string | undefined {
  const distDir = path.join(process.cwd(), 'node_modules', 'cycletls', 'dist')
  let bin = 'index'
  if (process.platform === 'darwin') {
    bin = process.arch === 'arm64' ? 'index-mac-arm64' : 'index-mac'
  } else if (process.platform === 'linux') {
    bin = process.arch === 'arm64' ? 'index-arm64' : process.arch === 'arm' ? 'index-arm' : 'index'
  } else if (process.platform === 'win32') {
    bin = 'index.exe'
  }
  const full = path.join(distDir, bin)
  return existsSync(full) ? full : undefined
}

export function getCycleTLS(): Promise<TransportClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      try {
        const mod = await import('cycletls')
        const initCycleTLS = mod.default ?? (mod as unknown as typeof mod.default)
        const executablePath = resolveCycleBinary()
        const opts: { autoExit: boolean; executablePath?: string } = { autoExit: true }
        if (executablePath) opts.executablePath = executablePath
        const cycle: CycleTLSClient = await initCycleTLS(opts)
        return {
          get: (url, o) =>
            cycle.get(url, {
              ja3: BROWSER_JA3,
              userAgent: BROWSER_UA,
              http2Fingerprint: CHROME_H2,
              headers: o.headers,
              timeout: o.timeout,
            }) as unknown as Promise<HttpResponseLike>,
          post: (url, o) =>
            cycle.post(url, {
              body: o.body,
              ja3: BROWSER_JA3,
              userAgent: BROWSER_UA,
              http2Fingerprint: CHROME_H2,
              headers: o.headers,
              timeout: o.timeout,
            }) as unknown as Promise<HttpResponseLike>,
        }
      } catch {
        return createFetchFallback()
      }
    })()
  }
  return clientPromise
}

let sessionCookies: Record<string, string> = {}
let sessionReady = false

function parseCookieHeader(setCookie: string | string[] | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!setCookie) return cookies
  const values = Array.isArray(setCookie) ? setCookie : [setCookie]
  for (const val of values) {
    const parts = val.split(';')[0]
    const eq = parts.indexOf('=')
    if (eq > 0) {
      cookies[parts.slice(0, eq).trim()] = parts.slice(eq + 1).trim()
    }
  }
  return cookies
}

export function getCookieString(): string {
  return Object.entries(sessionCookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

export function captureResponseCookies(headers: Record<string, string | string[] | undefined>) {
  const sc = headers['Set-Cookie'] || headers['set-cookie']
  Object.assign(sessionCookies, parseCookieHeader(sc))
}

export async function ensureSession(): Promise<void> {
  if (sessionReady) return
  const client = await getCycleTLS()
  const res = await client.get('https://duckduckgo.com/', {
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
  captureResponseCookies(res.headers)
  sessionReady = true
}

export function resetSession() {
  sessionCookies = {}
  sessionReady = false
}
