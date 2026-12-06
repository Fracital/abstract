import type { IncomingMessage } from 'node:http'

type IpIntel = {
  blocked: boolean
  reason?: string
  school?: boolean
  checkedAt: number
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CACHE_SIZE = 5_000
const LOOKUP_TIMEOUT_MS = 1_500

const intelCache = new Map<string, IpIntel>()

const BOT_UA_RE =
  /curl|wget|python|httpx|aiohttp|requests|node-fetch|undici|axios|go-http-client|scrapy|playwright|puppeteer|headlesschrome|selenium|phantomjs|slimerjs|casperjs|postman|insomnia|httpie|libwww|java\/|okhttp|ruby|perl|php|bot\b|crawler|spider/i

const SCHOOL_ORG_RE =
  /\b(school|school district|unified school|public schools|k-?12|isd|usd|esd|boces|county office of education|department of education|board of education|university|college|academy|institute of technology|education|educational|academic|internet2|cenic|morenet|merit network|kanren|njedge|nysernet|oarnet|pennren|sunet|jisc|surfnet|eduroam|learn\.org|k12)\b/i

const BLOCKED_ORG_RE =
  /\b(mullvad|nordvpn|expressvpn|surfshark|protonvpn|proton ag|cyberghost|private internet access|windscribe|ivory|tunnelbear|vyprvpn|hidemyass|purevpn|ipvanish|strongvpn|torguard|airvpn|azirevpn|ivpn|mozilla vpn|cloudflare warp|digitalocean|amazon\.com|amazon data services|aws|google cloud|google llc|microsoft corporation|microsoft azure|hetzner|ovh|ovhcloud|linode|akamai connected cloud|vultr|choopa|contabo|oracle cloud|oracle corporation|scaleway|upcloud|fly\.io|render\.com|railway|heroku|leaseweb|m247|datacamp|cdn77|tzulo|bright\s?data|luminati|oxylabs|smartproxy|decodo|soax|iproyal|netnut|packetstream|honeygain|pawns\.app|geonode|webshare|tor exit)\b/i

function isPrivateOrLocalIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '')
  if (!clean || clean === 'unknown' || clean === '::1' || clean === '127.0.0.1') return true
  if (clean.startsWith('10.') || clean.startsWith('192.168.')) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) return true
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true
  return false
}

export function extractClientIp(request: IncomingMessage): string {
  const cfIp = request.headers['cf-connecting-ip']
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim()
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote).replace(/^::ffff:/, '') || 'unknown'
}

function checkBrowserHeaders(request: IncomingMessage, ip: string): string | null {
  if (isPrivateOrLocalIp(ip)) return null

  const ua = String(request.headers['user-agent'] ?? '').trim()
  if (!ua || ua.length < 20 || BOT_UA_RE.test(ua)) {
    return 'automated requests are not allowed'
  }

  const secFetchSite = String(request.headers['sec-fetch-site'] ?? '').toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'same-site') {
    return 'cross-site requests are not allowed'
  }

  const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '')
    .split(',')[0]
    .split(':')[0]
    .trim()
    .toLowerCase()
  const origin = String(request.headers.origin ?? '').trim()
  const referer = String(request.headers.referer ?? '').trim()
  if (host) {
    if (origin) {
      try {
        if (new URL(origin).hostname.toLowerCase() !== host) return 'invalid request origin'
      } catch {
        return 'invalid request origin'
      }
    } else if (referer) {
      try {
        if (new URL(referer).hostname.toLowerCase() !== host) return 'invalid request referer'
      } catch {
        return 'invalid request referer'
      }
    } else {
      return 'missing browser origin'
    }
  }

  const cfThreat = Number(request.headers['cf-threat-score'] ?? 0)
  if (Number.isFinite(cfThreat) && cfThreat >= 20) {
    return 'request blocked by network reputation'
  }

  return null
}

async function lookupIpIntel(ip: string): Promise<IpIntel> {
  const now = Date.now()
  const cached = intelCache.get(ip)
  if (cached && now - cached.checkedAt < CACHE_TTL_MS) return cached

  let result: IpIntel = { blocked: false, checkedAt: now }
  try {
    const res = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,hosting,proxy,isp,org,as`,
      { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) },
    )
    if (res.ok) {
      const data = (await res.json()) as {
        status?: string
        hosting?: boolean
        proxy?: boolean
        isp?: string
        org?: string
        as?: string
      }
      if (data.status === 'success') {
        const meta = `${data.isp ?? ''} ${data.org ?? ''} ${data.as ?? ''}`
        if (SCHOOL_ORG_RE.test(meta)) {
          // Always allow school / educational NAT networks even if flagged by outbound filters.
          result = { blocked: false, school: true, checkedAt: now }
        } else if (data.proxy === true) {
          result = { blocked: true, reason: 'VPNs and proxy networks are not allowed for AI requests', checkedAt: now }
        } else if (data.hosting === true || BLOCKED_ORG_RE.test(meta)) {
          result = { blocked: true, reason: 'Datacenter and VPN networks are not allowed for AI requests', checkedAt: now }
        }
      }
    }
  } catch {
    // Fail open on timeout so real users are not blocked if IP intel is unreachable.
  }

  if (intelCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = intelCache.keys().next().value
    if (oldestKey) intelCache.delete(oldestKey)
  }
  intelCache.set(ip, result)
  return result
}

export async function checkAntiScrape(request: IncomingMessage): Promise<{ blocked: boolean; reason?: string; ip: string }> {
  const ip = extractClientIp(request)
  const headerError = checkBrowserHeaders(request, ip)
  if (headerError) return { blocked: true, reason: headerError, ip }
  if (isPrivateOrLocalIp(ip)) return { blocked: false, ip }

  const intel = await lookupIpIntel(ip)
  if (intel.blocked) return { blocked: true, reason: intel.reason, ip }
  return { blocked: false, ip }
}
