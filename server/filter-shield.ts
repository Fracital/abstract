import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extractClientIp } from './anti-scrape.ts'
import { PUBLISHERS } from './publishers.ts'

export type ShieldAction = 'decoy' | '403' | '404'

export type FilterVendor = {
  id: string
  name: string
  asns: string[]
  uaPatterns: string[]
  orgPatterns: string[]
  cidrs: string[]
}

export const FILTER_VENDORS: FilterVendor[] = [
  {
    id: 'securly',
    name: 'Securly',
    asns: ['AS398101', 'AS396507'],
    uaPatterns: ['securly', 'securly-crawler', 'securlybot'],
    orgPatterns: ['securly'],
    cidrs: [],
  },
  {
    id: 'goguardian',
    name: 'GoGuardian / Liminex',
    asns: [],
    uaPatterns: ['goguardian', 'liminex', 'gg-crawler'],
    orgPatterns: ['goguardian', 'liminex'],
    cidrs: [],
  },
  {
    id: 'lightspeed',
    name: 'Lightspeed Systems',
    asns: ['AS22405', 'AS40147'],
    uaPatterns: ['lightspeed', 'lsfilter', 'lightspeedsystems'],
    orgPatterns: ['lightspeed systems', 'lightspeed'],
    cidrs: [],
  },
  {
    id: 'linewize',
    name: 'Linewize / Qoria / Family Zone',
    asns: ['AS133612', 'AS139040'],
    uaPatterns: ['linewize', 'familyzone', 'qoria'],
    orgPatterns: ['linewize', 'family zone', 'qoria'],
    cidrs: [],
  },
  {
    id: 'contentkeeper',
    name: 'ContentKeeper / Impero',
    asns: ['AS394480'],
    uaPatterns: ['contentkeeper', 'impero'],
    orgPatterns: ['contentkeeper', 'impero'],
    cidrs: [],
  },
  {
    id: 'iboss',
    name: 'iBoss',
    asns: ['AS394089', 'AS39891'],
    uaPatterns: ['iboss'],
    orgPatterns: ['iboss'],
    cidrs: [],
  },
  {
    id: 'cisco_umbrella',
    name: 'Cisco Umbrella / OpenDNS',
    asns: ['AS36692', 'AS30607'],
    uaPatterns: ['opendns', 'umbrella', 'cisco-umbrella'],
    orgPatterns: ['opendns', 'cisco umbrella'],
    cidrs: [],
  },
  {
    id: 'zscaler',
    name: 'Zscaler',
    asns: ['AS22616', 'AS53444', 'AS62044'],
    uaPatterns: ['zscaler'],
    orgPatterns: ['zscaler'],
    cidrs: [],
  },
  {
    id: 'fortiguard',
    name: 'FortiGuard / Fortinet',
    asns: ['AS40934'],
    uaPatterns: ['fortiguard', 'fortinet', 'fortigate'],
    orgPatterns: ['fortinet', 'fortiguard'],
    cidrs: [],
  },
  {
    id: 'paloalto',
    name: 'Palo Alto / PAN-DB',
    asns: ['AS53808', 'AS397143'],
    uaPatterns: ['paloalto', 'pan-db', 'brightcloud'],
    orgPatterns: ['palo alto networks', 'brightcloud'],
    cidrs: [],
  },
  {
    id: 'barracuda',
    name: 'Barracuda Networks',
    asns: ['AS26910', 'AS46461'],
    uaPatterns: ['barracuda'],
    orgPatterns: ['barracuda networks'],
    cidrs: [],
  },
  {
    id: 'smoothwall',
    name: 'Smoothwall / Netsweeper / Forcepoint',
    asns: ['AS30081', 'AS19905'],
    uaPatterns: ['smoothwall', 'netsweeper', 'forcepoint', 'websense', 'bluecoat', 'sophos', 'blocksi', 'hapara', 'deledao', 'aristotlek12', 'gaggle', 'bark'],
    orgPatterns: ['smoothwall', 'netsweeper', 'forcepoint', 'websense', 'blue coat', 'symantec', 'sophos', 'blocksi', 'deledao', 'gaggle'],
    cidrs: [],
  },
]

type BlockedHit = {
  at: number
  domain: string
  ip: string
  asn: string
  org: string
  ua: string
  reason: string
}

type ShieldState = {
  action: ShieldAction
  domains: Record<string, boolean>
  domainVendors: Record<string, string[]>
  vendors: Record<string, boolean>
  customAsns: string[]
  customIps: string[]
  customUas: string[]
  customDomains: string[]
}

const STATE_PATH = resolve(import.meta.dirname, '../data/filter-shield.json')
const HITS_PATH = resolve(import.meta.dirname, '../data/filter-shield-hits.json')
const MAX_HITS = 200
const IP_CACHE_TTL_MS = 12 * 60 * 60 * 1000
const IP_CACHE_MAX = 4_000

type IpMeta = { asn: string; org: string; checkedAt: number }
const ipMetaCache = new Map<string, IpMeta>()
const ipLookupsInFlight = new Set<string>()

type HitsStore = {
  totalHits: number
  byDomain: Record<string, number>
  byVendor: Record<string, number>
  recentHits: BlockedHit[]
}

function loadHits(): HitsStore {
  try {
    const raw = JSON.parse(readFileSync(HITS_PATH, 'utf8')) as Partial<HitsStore>
    return {
      totalHits: Number(raw.totalHits) || 0,
      byDomain: raw.byDomain && typeof raw.byDomain === 'object' ? raw.byDomain : {},
      byVendor: raw.byVendor && typeof raw.byVendor === 'object' ? raw.byVendor : {},
      recentHits: Array.isArray(raw.recentHits) ? raw.recentHits.slice(0, MAX_HITS) : [],
    }
  } catch {
    return { totalHits: 0, byDomain: {}, byVendor: {}, recentHits: [] }
  }
}

const hitsStore: HitsStore = loadHits()
let saveHitsTimer: ReturnType<typeof setTimeout> | null = null

function saveHitsNow() {
  if (saveHitsTimer) {
    clearTimeout(saveHitsTimer)
    saveHitsTimer = null
  }
  try {
    mkdirSync(dirname(HITS_PATH), { recursive: true })
    const tmp = `${HITS_PATH}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(hitsStore), { mode: 0o600 })
    renameSync(tmp, HITS_PATH)
  } catch {}
}

function scheduleSaveHits() {
  if (saveHitsTimer) return
  saveHitsTimer = setTimeout(saveHitsNow, 1_500)
  saveHitsTimer.unref()
}

function defaultState(): ShieldState {
  const domains: Record<string, boolean> = {}
  for (const d of PUBLISHERS) domains[d] = false
  const vendors: Record<string, boolean> = {}
  for (const v of FILTER_VENDORS) vendors[v.id] = true
  return {
    action: 'decoy',
    domains,
    domainVendors: {},
    vendors,
    customAsns: [],
    customIps: [],
    customUas: [],
    customDomains: [],
  }
}

function loadState(): ShieldState {
  const base = defaultState()
  try {
    const raw = JSON.parse(readFileSync(STATE_PATH, 'utf8')) as Partial<ShieldState>
    if (raw.action === 'decoy' || raw.action === '403' || raw.action === '404') base.action = raw.action
    if (raw.domains && typeof raw.domains === 'object') {
      for (const [k, v] of Object.entries(raw.domains)) base.domains[k.toLowerCase()] = Boolean(v)
    }
    if (raw.domainVendors && typeof raw.domainVendors === 'object') {
      for (const [k, v] of Object.entries(raw.domainVendors)) {
        if (Array.isArray(v)) base.domainVendors[k.toLowerCase()] = v.map((id) => String(id).trim()).filter(Boolean)
      }
    }
    if (raw.vendors && typeof raw.vendors === 'object') {
      for (const [k, v] of Object.entries(raw.vendors)) base.vendors[k] = Boolean(v)
    }
    if (Array.isArray(raw.customAsns)) base.customAsns = raw.customAsns.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
    if (Array.isArray(raw.customIps)) base.customIps = raw.customIps.map((s) => String(s).trim()).filter(Boolean)
    if (Array.isArray(raw.customUas)) base.customUas = raw.customUas.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
    if (Array.isArray(raw.customDomains)) {
      base.customDomains = raw.customDomains.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      for (const d of base.customDomains) {
        if (!(d in base.domains)) base.domains[d] = false
      }
    }
  } catch {}
  return base
}

let state: ShieldState = loadState()

function saveState() {
  try {
    mkdirSync(dirname(STATE_PATH), { recursive: true })
    const tmp = `${STATE_PATH}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 })
    renameSync(tmp, STATE_PATH)
  } catch {}
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const p of parts) {
    const v = Number(p)
    if (!Number.isInteger(v) || v < 0 || v > 255) return null
    n = (n << 8) | v
  }
  return n >>> 0
}

function ipMatchesRule(ip: string, rule: string): boolean {
  const cleanIp = ip.replace(/^::ffff:/, '')
  const cleanRule = rule.trim()
  if (!cleanRule) return false
  if (!cleanRule.includes('/')) return cleanIp === cleanRule
  const [net, bitsStr] = cleanRule.split('/')
  const bits = Number(bitsStr)
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
  const ipNum = ipv4ToInt(cleanIp)
  const netNum = ipv4ToInt(net)
  if (ipNum === null || netNum === null) return false
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (ipNum & mask) === (netNum & mask)
}

function isLocalIp(ip: string): boolean {
  const c = ip.replace(/^::ffff:/, '')
  return !c || c === 'unknown' || c === '127.0.0.1' || c === '::1' || c.startsWith('10.') || c.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[01])\./.test(c)
}

function warmIpMeta(ip: string) {
  if (isLocalIp(ip) || ipLookupsInFlight.has(ip)) return
  const existing = ipMetaCache.get(ip)
  if (existing && Date.now() - existing.checkedAt < IP_CACHE_TTL_MS) return
  ipLookupsInFlight.add(ip)
  fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,isp,org,as`, {
    signal: AbortSignal.timeout(1_500),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((raw) => {
      const data = raw as { status?: string; isp?: string; org?: string; as?: string } | null
      if (!data || data.status !== 'success') return
      const asnMatch = String(data.as ?? '').match(/AS\d+/i)
      const meta: IpMeta = {
        asn: asnMatch ? asnMatch[0].toUpperCase() : '',
        org: `${data.isp ?? ''} ${data.org ?? ''} ${data.as ?? ''}`.trim(),
        checkedAt: Date.now(),
      }
      if (ipMetaCache.size >= IP_CACHE_MAX) {
        const oldest = ipMetaCache.keys().next().value
        if (oldest) ipMetaCache.delete(oldest)
      }
      ipMetaCache.set(ip, meta)
    })
    .catch(() => {})
    .finally(() => ipLookupsInFlight.delete(ip))
}

function matchHost(host: string): string | null {
  if (!host) return null
  if (state.domains[host]) return host
  for (const [domain, enabled] of Object.entries(state.domains)) {
    if (enabled && host.endsWith(`.${domain}`)) return domain
  }
  return null
}

function normalizeAsn(raw: string): string {
  const m = raw.trim().toUpperCase().match(/^(?:AS)?(\d+)$/)
  return m ? `AS${m[1]}` : ''
}

function matchRequest(request: IncomingMessage, ip: string, matchedDomain: string): { reason: string; vendorId: string; asn: string; org: string } | null {
  const ua = String(request.headers['user-agent'] ?? '').toLowerCase()
  const headerAsn = normalizeAsn(String(request.headers['cf-ipasn'] ?? request.headers['x-asn'] ?? ''))
  const cached = ipMetaCache.get(ip)
  const asn = headerAsn || cached?.asn || ''
  const org = (cached?.org ?? '').toLowerCase()

  // 1. Custom IP / CIDR rules
  for (const rule of state.customIps) {
    if (ipMatchesRule(ip, rule)) return { reason: `Custom IP (${rule})`, vendorId: 'custom', asn, org: cached?.org ?? '' }
  }

  // 2. Custom ASN rules
  if (asn && state.customAsns.includes(asn)) {
    return { reason: `Custom ASN (${asn})`, vendorId: 'custom', asn, org: cached?.org ?? '' }
  }

  // 3. Custom UA rules
  if (ua) {
    for (const pat of state.customUas) {
      if (pat && ua.includes(pat)) return { reason: `Custom UA (${pat})`, vendorId: 'custom', asn, org: cached?.org ?? '' }
    }
  }

  // 4. Built-in web filter vendors (per-domain override if configured, else global enabled vendors)
  const scopedVendors = state.domainVendors[matchedDomain]
  const useScoped = Array.isArray(scopedVendors) && scopedVendors.length > 0
  for (const vendor of FILTER_VENDORS) {
    if (useScoped ? !scopedVendors.includes(vendor.id) : !state.vendors[vendor.id]) continue
    if (asn && vendor.asns.includes(asn)) {
      return { reason: `${vendor.name} ASN (${asn})`, vendorId: vendor.id, asn, org: cached?.org ?? '' }
    }
    for (const cidr of vendor.cidrs) {
      if (ipMatchesRule(ip, cidr)) return { reason: `${vendor.name} IP (${cidr})`, vendorId: vendor.id, asn, org: cached?.org ?? '' }
    }
    if (ua) {
      for (const pat of vendor.uaPatterns) {
        if (ua.includes(pat)) return { reason: `${vendor.name} UA (${pat})`, vendorId: vendor.id, asn, org: cached?.org ?? '' }
      }
    }
    if (org) {
      for (const pat of vendor.orgPatterns) {
        if (org.includes(pat)) return { reason: `${vendor.name} Org (${pat})`, vendorId: vendor.id, asn, org: cached?.org ?? '' }
      }
    }
  }

  // Warm IP→ASN/Org cache asynchronously for future requests from this IP
  if (!cached) warmIpMeta(ip)
  return null
}

const DECOY_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="description" content="Abstract Education Platform" />
  <title>Math Practice — Abstract Education</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#0f172a;padding:48px 24px}
    .wrap{max-width:960px;margin:0 auto}
    .grid{display:grid;grid-template-columns:1.1fr .9fr;gap:40px;align-items:center}
    h1{font-size:44px;line-height:1.08;margin:0 0 16px;letter-spacing:-.02em}
    p{color:#475569;font-size:16px;line-height:1.55;margin:0 0 24px}
    .cta{display:inline-block;background:#0d9488;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600}
    .card{border:1px solid #e2e8f0;border-radius:16px;padding:24px;background:#f8fafc}
    .eyebrow{font-size:12px;letter-spacing:.08em;color:#64748b;font-weight:600;margin-bottom:8px}
    .eq{font-size:24px;font-weight:600;text-align:center;background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:18px;margin:14px 0}
    .topics{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:40px}
    .topic{border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;font-weight:600;color:#1e293b}
    @media(max-width:760px){.grid,.topics{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <main class="wrap">
    <div class="grid">
      <div>
        <h1>Math practice, one problem at a time.</h1>
        <p>Short, focused problems with step-by-step solutions. Pick a topic and work at your own pace.</p>
        <a class="cta" href="#practice">Start practicing &rarr;</a>
      </div>
      <section class="card" id="practice">
        <div class="eyebrow">TODAY'S PROBLEM</div>
        <strong>Solve for x</strong>
        <div class="eq">3x + 7 = 22</div>
      </section>
    </div>
    <div class="topics">
      <div class="topic">Fractions</div>
      <div class="topic">Algebra</div>
      <div class="topic">Geometry</div>
      <div class="topic">Statistics</div>
    </div>
  </main>
</body>
</html>`

export function checkFilterShield(request: IncomingMessage, response: ServerResponse, host: string, pathname: string): boolean {
  if (pathname.startsWith('/api/admin/')) return false
  const matchedDomain = matchHost(host)
  if (!matchedDomain) return false

  const ip = extractClientIp(request)
  if (isLocalIp(ip)) return false

  const hit = matchRequest(request, ip, matchedDomain)
  if (!hit) return false

  hitsStore.totalHits += 1
  hitsStore.byDomain[matchedDomain] = (hitsStore.byDomain[matchedDomain] ?? 0) + 1
  hitsStore.byVendor[hit.vendorId] = (hitsStore.byVendor[hit.vendorId] ?? 0) + 1
  hitsStore.recentHits.unshift({
    at: Date.now(),
    domain: matchedDomain,
    ip,
    asn: hit.asn,
    org: hit.org,
    ua: String(request.headers['user-agent'] ?? '').slice(0, 180),
    reason: hit.reason,
  })
  if (hitsStore.recentHits.length > MAX_HITS) hitsStore.recentHits.length = MAX_HITS
  scheduleSaveHits()

  if (state.action === '403') {
    response.statusCode = 403
    response.setHeader('Content-Type', 'text/plain; charset=utf-8')
    response.end('Forbidden')
  } else if (state.action === '404') {
    response.statusCode = 404
    response.setHeader('Content-Type', 'text/plain; charset=utf-8')
    response.end('Not Found')
  } else {
    response.statusCode = 200
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.end(DECOY_HTML)
  }
  return true
}

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(payload))
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > 32_000) throw new Error('body too large')
  }
  return (JSON.parse(body || '{}') as Record<string, unknown>) ?? {}
}

function buildSnapshot() {
  const allDomains = Array.from(new Set([...PUBLISHERS, ...state.customDomains])).sort()
  return {
    action: state.action,
    totalHits: hitsStore.totalHits,
    domains: allDomains.map((domain) => ({
      domain,
      blocked: Boolean(state.domains[domain]),
      vendors: state.domainVendors[domain] ?? [],
      hits: hitsStore.byDomain[domain] ?? 0,
      custom: !PUBLISHERS.has(domain),
    })),
    vendors: FILTER_VENDORS.map((v) => ({
      id: v.id,
      name: v.name,
      enabled: Boolean(state.vendors[v.id]),
      asns: v.asns,
      uaCount: v.uaPatterns.length,
      hits: hitsStore.byVendor[v.id] ?? 0,
    })),
    customAsns: state.customAsns,
    customIps: state.customIps,
    customUas: state.customUas,
    recentHits: hitsStore.recentHits.slice(0, 50),
  }
}

export async function handleFilterShieldAdmin(
  request: IncomingMessage,
  response: ServerResponse,
  auth: { isAdmin: (req: IncomingMessage) => boolean },
) {
  if (!auth.isAdmin(request)) return sendJson(response, 403, { error: 'admin required' })

  const { pathname } = new URL(request.url ?? '/', 'http://localhost')
  const method = request.method ?? 'GET'

  if (method === 'GET' && pathname === '/api/admin/shield') {
    return sendJson(response, 200, buildSnapshot())
  }

  try {
    const body = await readJson(request)

    if (method === 'POST' && pathname === '/api/admin/shield/domain') {
      if (Array.isArray(body.domains)) {
        const blocked = Boolean(body.blocked)
        for (const item of body.domains) {
          const d = String(item).trim().toLowerCase()
          if (d) state.domains[d] = blocked
        }
      } else {
        const d = String(body.domain ?? '').trim().toLowerCase()
        if (!d) return sendJson(response, 400, { error: 'domain required' })
        state.domains[d] = Boolean(body.blocked)
        if (!PUBLISHERS.has(d) && !state.customDomains.includes(d)) state.customDomains.push(d)
      }
      saveState()
      return sendJson(response, 200, buildSnapshot())
    }

    if (method === 'POST' && pathname === '/api/admin/shield/domain-vendors') {
      const d = String(body.domain ?? '').trim().toLowerCase()
      if (!d) return sendJson(response, 400, { error: 'domain required' })
      const validIds = new Set(FILTER_VENDORS.map((v) => v.id))
      const list = Array.isArray(body.vendors)
        ? Array.from(new Set(body.vendors.map((v) => String(v).trim()).filter((id) => validIds.has(id))))
        : []
      if (list.length > 0) {
        state.domainVendors[d] = list
        state.domains[d] = true
      } else {
        delete state.domainVendors[d]
      }
      saveState()
      return sendJson(response, 200, buildSnapshot())
    }

    if (method === 'POST' && pathname === '/api/admin/shield/vendor') {
      const id = String(body.id ?? '').trim()
      if (!FILTER_VENDORS.some((v) => v.id === id)) return sendJson(response, 400, { error: 'unknown vendor' })
      state.vendors[id] = Boolean(body.enabled)
      saveState()
      return sendJson(response, 200, buildSnapshot())
    }

    if (method === 'POST' && pathname === '/api/admin/shield/rules') {
      if (body.action === 'decoy' || body.action === '403' || body.action === '404') {
        state.action = body.action
      }
      if (Array.isArray(body.customAsns)) {
        state.customAsns = Array.from(new Set(body.customAsns.map((s) => normalizeAsn(String(s))).filter(Boolean)))
      }
      if (Array.isArray(body.customIps)) {
        state.customIps = Array.from(new Set(body.customIps.map((s) => String(s).trim()).filter(Boolean)))
      }
      if (Array.isArray(body.customUas)) {
        state.customUas = Array.from(new Set(body.customUas.map((s) => String(s).trim().toLowerCase()).filter(Boolean)))
      }
      saveState()
      return sendJson(response, 200, buildSnapshot())
    }

    if (method === 'POST' && pathname === '/api/admin/shield/clear-hits') {
      hitsStore.totalHits = 0
      hitsStore.byDomain = {}
      hitsStore.byVendor = {}
      hitsStore.recentHits = []
      saveHitsNow()
      return sendJson(response, 200, buildSnapshot())
    }

    return sendJson(response, 404, { error: 'not found' })
  } catch (err) {
    return sendJson(response, 400, { error: err instanceof Error ? err.message : 'invalid request' })
  }
}
