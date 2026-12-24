export type LogCategory = 'desk' | 'filters' | 'security' | 'api'

export interface AdminLogEntry {
  at: number
  category: LogCategory
  event: string
  detail: string
  actor: string
}

const MAX_LOGS = 500
const logs: AdminLogEntry[] = []

export function recordAdminEvent(
  category: LogCategory,
  event: string,
  detail: string,
  actor = 'system',
) {
  logs.unshift({
    at: Date.now(),
    category,
    event,
    detail: detail.slice(0, 180),
    actor: actor.slice(0, 32),
  })
  if (logs.length > MAX_LOGS) logs.length = MAX_LOGS
}

export function getAdminLogs(limit = 200): AdminLogEntry[] {
  return logs.slice(0, limit)
}
