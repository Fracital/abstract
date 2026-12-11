// When hosted on a static origin (*.web.core.windows.net), automatically probe
// the backend domain pool for the fastest UNBLOCKED domain (verifying JSON
// {"ok":true} from /api/ping so web-filter HTML block pages are rejected) and
// transparently route /api/* fetch calls + /wisp/* WebSockets to it.

const BACKEND_POOL = [
  'oneinsurancesolutions.org',
  'suki-is.best',
  'communityfunduganda.org',
  'levylovefoundation.com',
  'livehealthfoundation.org',
  'magicbridgecommunity.org',
  'mailfriends.org',
  'mathewteachesalgebra.site',
  'amoreeducation.cc',
  'antizionistleague.org',
  'arizonahealthcarecoverage.org',
  'arizonahealthcarehelp.org',
  'artemata.it',
  'cchealthdev.org',
  'commonsensehealthcare.org',
  'dnscheleos.nl',
  'edmundcheneyfoundation.org',
  'estheticsbyabby.com',
  'excellencelibrary.org',
  'georgiafoodforhealth.org',
  'healthallianceintegratedcare.org',
  'honestmechanic.org',
  'joininghandsfoundation.org',
  'legacyhealthfoundation.org',
]

const STORAGE_KEY = 'abs:api-origin'
const isStaticHost =
  typeof location !== 'undefined' &&
  (location.hostname.endsWith('.web.core.windows.net') || location.hostname.endsWith('.github.io'))

if (isStaticHost) {
  const nativeFetch = window.fetch.bind(window)
  const NativeWebSocket = window.WebSocket

  let resolvedOrigin: string | null = null
  try {
    const cached = sessionStorage.getItem(STORAGE_KEY)
    if (cached && cached.startsWith('https://')) resolvedOrigin = cached
  } catch {}

  let probing: Promise<string> | null = null

  async function probeDomain(domain: string): Promise<string> {
    const origin = `https://${domain}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const res = await nativeFetch(`${origin}/api/ping`, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!res.ok) throw new Error('not ok')
      const data = (await res.json()) as { ok?: boolean }
      if (data?.ok !== true) throw new Error('blocked page')
      return origin
    } finally {
      clearTimeout(timer)
    }
  }

  async function findBestOrigin(forceRefresh = false): Promise<string> {
    if (!forceRefresh && resolvedOrigin) return resolvedOrigin
    if (probing) return probing
    probing = (async () => {
      // Probe in parallel batches of 6; Promise.any returns the fastest unblocked domain.
      for (let i = 0; i < BACKEND_POOL.length; i += 6) {
        const batch = BACKEND_POOL.slice(i, i + 6)
        try {
          const winner = await Promise.any(batch.map(probeDomain))
          resolvedOrigin = winner
          try {
            sessionStorage.setItem(STORAGE_KEY, winner)
          } catch {}
          return winner
        } catch {}
      }
      return resolvedOrigin || `https://${BACKEND_POOL[0]}`
    })().finally(() => {
      probing = null
    })
    return probing
  }

  // Kick off discovery immediately on boot
  void findBestOrigin(false)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const isApi = urlStr.startsWith('/api/') || urlStr.startsWith(`${location.origin}/api/`)
    if (!isApi) return nativeFetch(input, init)

    const path = urlStr.startsWith('/api/') ? urlStr : urlStr.slice(location.origin.length)
    const origin = await findBestOrigin(false)
    const isPublic = path.startsWith('/api/gm/') || path.startsWith('/api/music/')
    const nextInit: RequestInit = {
      ...init,
      credentials: isPublic ? 'omit' : (init?.credentials ?? 'include'),
    }
    try {
      return await nativeFetch(`${origin}${path}`, nextInit)
    } catch {
      // Only re-probe if we don't have a working origin yet
      if (isPublic) throw new Error('upstream fetch failed')
      resolvedOrigin = null
      const fresh = await findBestOrigin(true)
      return nativeFetch(`${fresh}${path}`, nextInit)
    }
  }

  // Route EventSource (/api/chat/events) to the resolved backend origin with credentials
  const NativeEventSource = window.EventSource
  if (NativeEventSource) {
    const PatchedEventSource = function (this: EventSource, url: string | URL, init?: EventSourceInit) {
      const urlStr = String(url)
      if (resolvedOrigin && (urlStr.startsWith('/api/') || urlStr.startsWith(`${location.origin}/api/`))) {
        const path = urlStr.startsWith('/api/') ? urlStr : urlStr.slice(location.origin.length)
        return new NativeEventSource(`${resolvedOrigin}${path}`, { ...init, withCredentials: true })
      }
      return new NativeEventSource(url, init)
    } as unknown as typeof EventSource
    PatchedEventSource.prototype = NativeEventSource.prototype
    Object.assign(PatchedEventSource, {
      CONNECTING: NativeEventSource.CONNECTING,
      OPEN: NativeEventSource.OPEN,
      CLOSED: NativeEventSource.CLOSED,
    })
    window.EventSource = PatchedEventSource
  }

  // Route /wisp/ and /mwisp/ WebSockets to the best unblocked backend
  const PatchedWebSocket = function (this: WebSocket, url: string | URL, protocols?: string | string[]) {
    let target = String(url)
    if (resolvedOrigin) {
      const wsOrigin = resolvedOrigin.replace(/^https:/, 'wss:')
      if (target.startsWith(`wss://${location.host}/wisp/`) || target.startsWith(`wss://${location.host}/mwisp/`)) {
        target = target.replace(`wss://${location.host}`, wsOrigin)
      }
    }
    return protocols !== undefined ? new NativeWebSocket(target, protocols) : new NativeWebSocket(target)
  } as unknown as typeof WebSocket
  PatchedWebSocket.prototype = NativeWebSocket.prototype
  Object.assign(PatchedWebSocket, {
    CONNECTING: NativeWebSocket.CONNECTING,
    OPEN: NativeWebSocket.OPEN,
    CLOSING: NativeWebSocket.CLOSING,
    CLOSED: NativeWebSocket.CLOSED,
  })
  window.WebSocket = PatchedWebSocket
}
