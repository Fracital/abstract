import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { recordAdminEvent } from './admin-log.ts'
import { clientIp } from './waf-client.ts'

export interface FilterCatalogEntry {
  slug: string
  name: string
  vendor: string
  id: string
}

export const FILTER_CATALOG: readonly FilterCatalogEntry[] = [
  { slug: 'goguardian_main', name: 'GoGuardian', vendor: 'GoGuardian', id: 'haldlgldplgnggkjaafhelgiaglafanh' },
  { slug: 'goguardian_license', name: 'GoGuardian License', vendor: 'GoGuardian', id: 'lebhpmlligofigppnjkflmkagdgagcaj' },
  { slug: 'securly-for-chromebooks', name: 'Securly for Chromebooks', vendor: 'Securly', id: 'iheobagjkfklnlikgihanlhcddjoihkg' },
  { slug: 'securly-for-chromebooks-legacy', name: 'Securly Legacy', vendor: 'Securly', id: 'iheobagjkfklnlikgihanlhcddjoihkg' },
  { slug: 'securly-for-chrome-browser', name: 'Securly for Chrome', vendor: 'Securly', id: 'joflmkccibkooplaeoinecjbmdebglab' },
  { slug: 'securly-for-edge-browser', name: 'Securly for Edge', vendor: 'Securly', id: 'ckecmkbnoanpgplccmnoikfmpcdladkc' },
  { slug: 'securly-classroom', name: 'Securly Classroom', vendor: 'Securly', id: 'hkobaiihndnbfhbkmjjfbdimfbdcppdh' },
  { slug: 'lightspeed_alert_helper', name: 'Lightspeed Alert', vendor: 'Lightspeed', id: 'jaoebcikabjppaclpgbodmmnfjihdngk' },
  { slug: 'lightspeed_insight_agent', name: 'Lightspeed Insight', vendor: 'Lightspeed', id: 'njdniclgegijdcdliklgieicanpmcngj' },
  { slug: 'lightspeed_signal_helper', name: 'Lightspeed Signal', vendor: 'Lightspeed', id: 'hibapfglclddpijkfkglgoiegonbdnli' },
  { slug: 'linewize_connect', name: 'Linewize Connect', vendor: 'Linewize', id: 'ddfbkhpmcdbciejenfcolaaiebnjcbfc' },
  { slug: 'blocksi_ai_web_filter', name: 'Blocksi AI Web Filter', vendor: 'Blocksi', id: 'celjchjgliegnlalhjegfcaacphgdkij' },
  { slug: 'lanschool_air', name: 'LanSchool Air', vendor: 'LanSchool', id: 'baleiojnjpgeojohhhfbichcodgljmnj' },
  { slug: 'lanschool_student', name: 'LanSchool Student', vendor: 'LanSchool', id: 'ifeifkfohlobcbhmlfkenopaimbmnahb' },
  { slug: 'lanschool_web_helper', name: 'LanSchool Web Helper', vendor: 'LanSchool', id: 'honjcnefekfnompampcpmcdadibmjhlk' },
  { slug: 'gaggle', name: 'Gaggle', vendor: 'Gaggle', id: 'bhahdfjamnjafbgghnaomlafjnmbimfj' },
  { slug: 'iboss_cloud_connector', name: 'iboss Cloud Connector', vendor: 'iboss', id: 'mkhjobnjhllkhekbbedlkmgcglgaeidc' },
  { slug: 'contentkeeper_ck_express_tp', name: 'ContentKeeper CK Express', vendor: 'ContentKeeper', id: 'allahmdcdojnlikmpkdpcopgmjfdafch' },
  { slug: 'cisco_security_for_chromebook', name: 'Cisco Umbrella', vendor: 'Cisco', id: 'jgnjaoilojahgagddnkeankieagghabk' },
  { slug: 'dnsfilter', name: 'DNSFilter', vendor: 'DNSFilter', id: 'ahailcbfmbjeilfjapehbjlclkeffojh' },
  { slug: 'dyknow-cloud', name: 'DyKnow Cloud', vendor: 'DyKnow', id: 'kmpjlilnemjciohjckjadmgmicoldglf' },
  { slug: 'forcepoint_dlp_extension', name: 'Forcepoint DLP', vendor: 'Forcepoint', id: 'emjfifdkpmbpjjpknhalbjhfbnfgljci' },
  { slug: 'fortinet_forticlient_chrome_webfilter', name: 'FortiClient Chrome', vendor: 'Fortinet', id: 'mbdegapampkgaclohepfibppdhongjgh' },
  { slug: 'fortinet_forticlient_chromebook_webfilter', name: 'FortiClient Chromebook', vendor: 'Fortinet', id: 'igbgpehnbmhgdgjbhkkpedommgmfbeao' },
  { slug: 'senso_extension', name: 'Senso.cloud', vendor: 'Senso', id: 'gkncegdiihdghhkfpnnodppcbjeeimkc' },
  { slug: 'smoothwall_cloud_filter', name: 'Smoothwall Cloud Filter', vendor: 'Smoothwall', id: 'jbldkhfglmgeihlcaeliadhipokhocnm' },
  { slug: 'smoothwall_safeguarding_client', name: 'Smoothwall Safeguarding', vendor: 'Smoothwall', id: 'donbapingkdboklmjcfmpagmdohkgphg' },
  { slug: 'sophos_chrome_security', name: 'Sophos Chrome Security', vendor: 'Sophos', id: 'lkffbjbdklhachngaoeelmcgijmlicph' },
]

export type VisitorRole = 'student' | 'likely_student' | 'likely_teacher' | 'teacher' | 'unknown'
const VALID_ROLES = new Set<VisitorRole>(['student', 'likely_student', 'likely_teacher', 'teacher', 'unknown'])

const VALID_SLUGS = new Set(FILTER_CATALOG.map((f) => f.slug))
const counts = new Map<string, number>()
const seenVisitors = new Set<string>()
const roleCounts: Record<VisitorRole, number> = {
  student: 0,
  likely_student: 0,
  likely_teacher: 0,
  teacher: 0,
  unknown: 0,
}
let totalScans = 0
let unfilteredUsers = 0
let chromeOsUsers = 0

function visitorHash(req: IncomingMessage): string {
  const day = new Date().toISOString().slice(0, 10)
  return createHash('sha256')
    .update(`${day}|${clientIp(req)}|${req.headers['user-agent'] || ''}`)
    .digest('hex')
    .slice(0, 24)
}

export function recordFilterScan(
  visitorId: string,
  detected: string[],
  isChromeOs: boolean,
  role: VisitorRole = 'unknown',
) {
  if (seenVisitors.size > 100_000) seenVisitors.clear()
  if (seenVisitors.has(visitorId)) return
  seenVisitors.add(visitorId)

  totalScans += 1
  if (isChromeOs) chromeOsUsers += 1
  const safeRole: VisitorRole = VALID_ROLES.has(role) ? role : 'unknown'
  roleCounts[safeRole] += 1

  const valid = [...new Set(detected.filter((s) => VALID_SLUGS.has(s)))]
  recordAdminEvent(
    'filters',
    `Visitor scan (${safeRole})`,
    `${isChromeOs ? 'ChromeOS' : 'Other'} · ${valid.length ? valid.join(', ') : 'unfiltered'}`,
    visitorId.slice(0, 10),
  )
  if (!valid.length) {
    unfilteredUsers += 1
    return
  }
  for (const slug of valid) {
    counts.set(slug, (counts.get(slug) ?? 0) + 1)
  }
}

export function filterTelemetrySummary() {
  const items = FILTER_CATALOG.map((entry) => {
    const users = counts.get(entry.slug) ?? 0
    const percent = totalScans > 0 ? Math.round((users / totalScans) * 1000) / 10 : 0
    return { ...entry, users, percent }
  }).sort((a, b) => b.users - a.users || a.name.localeCompare(b.name))

  return {
    totalScans,
    filteredUsers: Math.max(0, totalScans - unfilteredUsers),
    unfilteredUsers,
    chromeOsUsers,
    catalogSize: FILTER_CATALOG.length,
    roles: {
      ...roleCounts,
      studentsTotal: roleCounts.student + roleCounts.likely_student,
      teachersTotal: roleCounts.teacher + roleCounts.likely_teacher,
    },
    items,
  }
}

export async function handleFilterTelemetry(req: IncomingMessage, res: ServerResponse) {
  let size = 0
  const chunks: Buffer[] = []
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > 4096) {
        req.resume()
        res.writeHead(413, { 'content-type': 'application/json' }).end('{"error":"Payload too large"}')
        return
      }
      chunks.push(chunk)
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      detected?: unknown
      platform?: unknown
      role?: unknown
    }
    const detected = Array.isArray(body?.detected)
      ? body.detected.filter((x): x is string => typeof x === 'string')
      : []
    const isChromeOs = body?.platform === 'chromeos'
    const role = typeof body?.role === 'string' && VALID_ROLES.has(body.role as VisitorRole)
      ? (body.role as VisitorRole)
      : 'unknown'
    recordFilterScan(visitorHash(req), detected, isChromeOs, role)
    res.writeHead(204, { 'cache-control': 'no-store' }).end()
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"Invalid telemetry payload"}')
  }
}
