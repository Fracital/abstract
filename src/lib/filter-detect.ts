/**
 * Client-side school/web filter extension detector built from filters.rar (28 extensions).
 * Probes `chrome-extension://<id>/<web_accessible_resource>` silently during browser idle
 * and reports anonymous aggregate counts to `/api/telemetry/filters` once per session.
 */

export interface FilterSignature {
  slug: string
  name: string
  vendor: string
  id: string
  resources: string[]
}

export const FILTER_SIGNATURES: readonly FilterSignature[] = [
  { slug: 'goguardian_main', name: 'GoGuardian', vendor: 'GoGuardian', id: 'haldlgldplgnggkjaafhelgiaglafanh', resources: ['youtube_injection.js', 'icons/static-light-16.png'] },
  { slug: 'goguardian_license', name: 'GoGuardian License', vendor: 'GoGuardian', id: 'lebhpmlligofigppnjkflmkagdgagcaj', resources: ['16.png', 'manifest.json'] },
  { slug: 'securly-for-chromebooks', name: 'Securly for Chromebooks', vendor: 'Securly', id: 'iheobagjkfklnlikgihanlhcddjoihkg', resources: ['blocked.html', 'icon16.png'] },
  { slug: 'securly-for-chromebooks-legacy', name: 'Securly Legacy', vendor: 'Securly', id: 'iheobagjkfklnlikgihanlhcddjoihkg', resources: ['icon16.png'] },
  { slug: 'securly-for-chrome-browser', name: 'Securly for Chrome', vendor: 'Securly', id: 'joflmkccibkooplaeoinecjbmdebglab', resources: ['blocked.html', 'icon16.png'] },
  { slug: 'securly-for-edge-browser', name: 'Securly for Edge', vendor: 'Securly', id: 'ckecmkbnoanpgplccmnoikfmpcdladkc', resources: ['blocked.html', 'icon16.png'] },
  { slug: 'securly-classroom', name: 'Securly Classroom', vendor: 'Securly', id: 'hkobaiihndnbfhbkmjjfbdimfbdcppdh', resources: ['blocking/redirect.html', 'blocking/screenlock.css'] },
  { slug: 'lightspeed_alert_helper', name: 'Lightspeed Alert', vendor: 'Lightspeed', id: 'jaoebcikabjppaclpgbodmmnfjihdngk', resources: ['icon-16.png', 'manifest.json'] },
  { slug: 'lightspeed_insight_agent', name: 'Lightspeed Insight', vendor: 'Lightspeed', id: 'njdniclgegijdcdliklgieicanpmcngj', resources: ['manifest.json'] },
  { slug: 'lightspeed_signal_helper', name: 'Lightspeed Signal', vendor: 'Lightspeed', id: 'hibapfglclddpijkfkglgoiegonbdnli', resources: ['icon-16.png', 'manifest.json'] },
  { slug: 'linewize_connect', name: 'Linewize Connect', vendor: 'Linewize', id: 'ddfbkhpmcdbciejenfcolaaiebnjcbfc', resources: ['background/assets/imgs/Close.svg', 'background/assets/pages/default-blocked.html'] },
  { slug: 'blocksi_ai_web_filter', name: 'Blocksi AI Web Filter', vendor: 'Blocksi', id: 'celjchjgliegnlalhjegfcaacphgdkij', resources: ['content.styles.css', 'ext-ico.svg'] },
  { slug: 'lanschool_air', name: 'LanSchool Air', vendor: 'LanSchool', id: 'baleiojnjpgeojohhhfbichcodgljmnj', resources: ['icon16.png', 'manifest.json'] },
  { slug: 'lanschool_student', name: 'LanSchool Student', vendor: 'LanSchool', id: 'ifeifkfohlobcbhmlfkenopaimbmnahb', resources: ['images/icon16.png', 'manifest.json'] },
  { slug: 'lanschool_web_helper', name: 'LanSchool Web Helper', vendor: 'LanSchool', id: 'honjcnefekfnompampcpmcdadibmjhlk', resources: ['style.css', 'blocked.html'] },
  { slug: 'gaggle', name: 'Gaggle', vendor: 'Gaggle', id: 'bhahdfjamnjafbgghnaomlafjnmbimfj', resources: ['ext/pages/chat/index.html', 'ext/pages/blocked/index.html'] },
  { slug: 'iboss_cloud_connector', name: 'iboss Cloud Connector', vendor: 'iboss', id: 'mkhjobnjhllkhekbbedlkmgcglgaeidc', resources: ['index.html', 'dnrPage.html'] },
  { slug: 'contentkeeper_ck_express_tp', name: 'ContentKeeper CK Express', vendor: 'ContentKeeper', id: 'allahmdcdojnlikmpkdpcopgmjfdafch', resources: ['loading.html', 'ckSettings.html'] },
  { slug: 'cisco_security_for_chromebook', name: 'Cisco Umbrella', vendor: 'Cisco', id: 'jgnjaoilojahgagddnkeankieagghabk', resources: ['images/UCC-SWG-Enabled-16.png', 'manifest.json'] },
  { slug: 'dnsfilter', name: 'DNSFilter', vendor: 'DNSFilter', id: 'ahailcbfmbjeilfjapehbjlclkeffojh', resources: ['img/icon-16.png', 'manifest.json'] },
  { slug: 'dyknow-cloud', name: 'DyKnow Cloud', vendor: 'DyKnow', id: 'kmpjlilnemjciohjckjadmgmicoldglf', resources: ['images/icon-128.png', 'manifest.json'] },
  { slug: 'forcepoint_dlp_extension', name: 'Forcepoint DLP', vendor: 'Forcepoint', id: 'emjfifdkpmbpjjpknhalbjhfbnfgljci', resources: ['icon-128.png', 'manifest.json'] },
  { slug: 'fortinet_forticlient_chrome_webfilter', name: 'FortiClient Chrome', vendor: 'Fortinet', id: 'mbdegapampkgaclohepfibppdhongjgh', resources: ['logo128.png', 'manifest.json'] },
  { slug: 'fortinet_forticlient_chromebook_webfilter', name: 'FortiClient Chromebook', vendor: 'Fortinet', id: 'igbgpehnbmhgdgjbhkkpedommgmfbeao', resources: ['manifest.json'] },
  { slug: 'senso_extension', name: 'Senso.cloud', vendor: 'Senso', id: 'gkncegdiihdghhkfpnnodppcbjeeimkc', resources: ['gDocSetFlags.js', 'images/icon.png'] },
  { slug: 'smoothwall_cloud_filter', name: 'Smoothwall Cloud Filter', vendor: 'Smoothwall', id: 'jbldkhfglmgeihlcaeliadhipokhocnm', resources: ['images/smoothwall-icon-16x16.png', 'manifest.json'] },
  { slug: 'smoothwall_safeguarding_client', name: 'Smoothwall Safeguarding', vendor: 'Smoothwall', id: 'donbapingkdboklmjcfmpagmdohkgphg', resources: ['Monitor16.png', 'manifest.json'] },
  { slug: 'sophos_chrome_security', name: 'Sophos Chrome Security', vendor: 'Sophos', id: 'lkffbjbdklhachngaoeelmcgijmlicph', resources: ['res/icon-128x128.png', 'manifest.json'] },
]

import { categorizeVisitor, type RoleAssessment } from './role-categorizer'

const SESSION_KEY = 'abstract:filter-telemetry:v1'
export const ROLE_EVENT = 'abstract:role-detected'

async function probeResource(extId: string, resource: string): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 1200)
  try {
    const res = await fetch(`chrome-extension://${extId}/${resource}`, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
    })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export async function detectInstalledFilters(): Promise<string[]> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return []
  const seen = new Set<string>()
  const checks = FILTER_SIGNATURES.map(async (sig) => {
    for (const resource of sig.resources) {
      if (await probeResource(sig.id, resource)) {
        seen.add(sig.slug)
        return
      }
    }
  })
  await Promise.allSettled(checks)
  return [...seen]
}

/** Runs filter detection + role categorization once per session and sends anonymous telemetry. */
export function scheduleFilterTelemetry(): void {
  if (typeof window === 'undefined') return
  let alreadySent = false
  try {
    alreadySent = Boolean(sessionStorage.getItem(SESSION_KEY))
  } catch {
    // Private browsing or blocked storage
  }

  const run = () => {
    void detectInstalledFilters().then((detected) => {
      const assessment: RoleAssessment = categorizeVisitor(detected)
      window.dispatchEvent(new CustomEvent<RoleAssessment>(ROLE_EVENT, { detail: assessment }))

      if (alreadySent) return
      try {
        sessionStorage.setItem(SESSION_KEY, '1')
      } catch {
        // Ignore storage errors
      }

      const isCrOS = /\bCrOS\b/i.test(navigator.userAgent)
      void fetch('/api/telemetry/filters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detected,
          platform: isCrOS ? 'chromeos' : 'other',
          role: assessment.role,
          confidence: assessment.confidence,
        }),
        keepalive: true,
      }).catch(() => {})
    })
  }

  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
  if (ric) ric(run, { timeout: 2500 })
  else window.setTimeout(run, 1000)
}
