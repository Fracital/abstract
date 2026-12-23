/**
 * Probabilistic Teacher vs. Student visitor categorizer.
 * Combines detected school/enterprise extensions with hardware/platform heuristics.
 * Supports `?role=teacher` / `?edu=1` and `?role=student` query overrides for testing.
 */

export type UserRole = 'student' | 'likely_student' | 'likely_teacher' | 'teacher' | 'unknown'

export interface VisitorEnv {
  userAgent?: string
  hardwareConcurrency?: number
  deviceMemory?: number
  screenWidth?: number
  screenHeight?: number
  touchPoints?: number
  search?: string
}

export interface RoleAssessment {
  role: UserRole
  score: number
  confidence: number
  signals: string[]
}

/** Extensions almost exclusively deployed to student OUs / student Chromebooks. */
export const STUDENT_ONLY_FILTERS = new Set<string>([
  'goguardian_main',
  'goguardian_license',
  'securly-for-chromebooks',
  'securly-for-chromebooks-legacy',
  'securly-classroom',
  'lanschool_student',
  'lanschool_air',
  'lanschool_web_helper',
  'dyknow-cloud',
  'gaggle',
  'lightspeed_alert_helper',
  'lightspeed_signal_helper',
  'linewize_connect',
  'blocksi_ai_web_filter',
  'senso_extension',
  'smoothwall_safeguarding_client',
  'cisco_security_for_chromebook',
  'fortinet_forticlient_chromebook_webfilter',
])

/** Extensions commonly deployed to staff, faculty, or corporate/district Windows/Edge endpoints. */
export const STAFF_ENTERPRISE_FILTERS = new Set<string>([
  'forcepoint_dlp_extension',
  'sophos_chrome_security',
  'fortinet_forticlient_chrome_webfilter',
  'securly-for-edge-browser',
])

export function getForcedRole(search?: string): UserRole | null {
  const qs = search ?? (typeof window !== 'undefined' ? window.location.search : '')
  if (!qs) return null
  const params = new URLSearchParams(qs)
  if (params.get('edu') === '1' || params.get('edu') === 'true') return 'teacher'
  const role = params.get('role')
  if (role === 'teacher' || role === 'likely_teacher' || role === 'student' || role === 'likely_student') {
    return role
  }
  return null
}

export function isTeacherRole(role: UserRole): boolean {
  return role === 'teacher' || role === 'likely_teacher'
}

export function readBrowserEnv(): VisitorEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return {}
  const nav = navigator as Navigator & { deviceMemory?: number }
  return {
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    screenWidth: window.screen?.width,
    screenHeight: window.screen?.height,
    touchPoints: navigator.maxTouchPoints,
    search: window.location?.search,
  }
}

/**
 * Positive score = student, negative score = teacher/staff.
 */
export function categorizeVisitor(detected: string[], env: VisitorEnv = readBrowserEnv()): RoleAssessment {
  const forced = getForcedRole(env.search)
  if (forced) {
    return {
      role: forced,
      score: isTeacherRole(forced) ? -100 : 100,
      confidence: 1,
      signals: [`query_override:${forced}`],
    }
  }

  let score = 0
  const signals: string[] = []
  const ua = env.userAgent ?? ''
  const isCrOS = /\bCrOS\b/i.test(ua)
  const isEdge = /\bEdg\//i.test(ua)
  const isDesktopOs = /\b(Windows NT|Macintosh)\b/i.test(ua)

  const studentHits = detected.filter((slug) => STUDENT_ONLY_FILTERS.has(slug))
  const staffHits = detected.filter((slug) => STAFF_ENTERPRISE_FILTERS.has(slug))

  if (studentHits.length > 0) {
    score += 55 + Math.min(25, (studentHits.length - 1) * 15)
    signals.push(`student_filters:${studentHits.length}`)
  }

  if (staffHits.length > 0) {
    score -= 45 + Math.min(25, (staffHits.length - 1) * 15)
    signals.push(`staff_filters:${staffHits.length}`)
  }

  if (isCrOS) {
    score += 20
    signals.push('chromeos')
    if ((env.hardwareConcurrency ?? 8) <= 4 && (env.deviceMemory ?? 8) <= 4) {
      score += 15
      signals.push('low_end_chromebook')
    }
  } else if (isDesktopOs && studentHits.length === 0) {
    const highEndDesktop =
      (env.hardwareConcurrency ?? 0) >= 8 ||
      (env.deviceMemory ?? 0) >= 8 ||
      (env.screenWidth ?? 0) >= 1920
    if (isEdge) {
      score -= 18
      signals.push('managed_edge_desktop')
    }
    if (highEndDesktop && staffHits.length > 0) {
      score -= 15
      signals.push('staff_workstation')
    }
  }

  let role: UserRole = 'unknown'
  if (score >= 50) role = 'student'
  else if (score >= 20) role = 'likely_student'
  else if (score <= -45) role = 'teacher'
  else if (score <= -20) role = 'likely_teacher'

  const confidence = Math.min(0.98, Math.round((Math.abs(score) / 80) * 100) / 100)
  return { role, score, confidence, signals }
}
