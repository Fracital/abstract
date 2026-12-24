import { recordAdminEvent } from './admin-log.ts'

export interface ModerationEntry {
  target: string
  reason: string
  at: number
}

export interface AnnouncementEntry {
  id: string
  text: string
  at: number
}

const mutedUsers = new Map<string, ModerationEntry>()
const bannedUsers = new Map<string, ModerationEntry>()
const announcements: AnnouncementEntry[] = []
let slowmodeSec = 0
let chatLocked = false

function cleanTarget(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase().slice(0, 48)
}

export function getChatAdminState() {
  return {
    chatLocked,
    slowmodeSec,
    muted: [...mutedUsers.values()].sort((a, b) => b.at - a.at),
    banned: [...bannedUsers.values()].sort((a, b) => b.at - a.at),
    announcements: announcements.slice(0, 20),
  }
}

export function isUserMuted(username: string): boolean {
  return mutedUsers.has(cleanTarget(username))
}

export function isUserBanned(username: string): boolean {
  return bannedUsers.has(cleanTarget(username))
}

export function applyChatAdminAction(body: Record<string, unknown>): { ok: boolean; error?: string } {
  const action = String(body.action ?? '')
  const target = cleanTarget(body.target)
  const reason = String(body.reason ?? 'Moderator action').trim().slice(0, 120) || 'Moderator action'

  if (action === 'mute_user') {
    if (!target) return { ok: false, error: 'Missing username or device ID' }
    mutedUsers.set(target, { target, reason, at: Date.now() })
    recordAdminEvent('security', 'User muted', `${target} · ${reason}`, 'admin')
    return { ok: true }
  }
  if (action === 'unmute_user') {
    mutedUsers.delete(target)
    recordAdminEvent('security', 'User unmuted', target || 'unknown', 'admin')
    return { ok: true }
  }
  if (action === 'ban_user') {
    if (!target) return { ok: false, error: 'Missing username or device ID' }
    bannedUsers.set(target, { target, reason, at: Date.now() })
    recordAdminEvent('security', 'User banned', `${target} · ${reason}`, 'admin')
    return { ok: true }
  }
  if (action === 'unban_user') {
    bannedUsers.delete(target)
    recordAdminEvent('security', 'User unbanned', target || 'unknown', 'admin')
    return { ok: true }
  }
  if (action === 'set_slowmode') {
    const sec = Math.max(0, Math.min(120, Math.round(Number(body.seconds) || 0)))
    slowmodeSec = sec
    recordAdminEvent('api', 'Chat slowmode updated', sec ? `${sec}s cooldown` : 'Off', 'admin')
    return { ok: true }
  }
  if (action === 'toggle_chat_lock') {
    chatLocked = typeof body.locked === 'boolean' ? body.locked : !chatLocked
    recordAdminEvent('security', chatLocked ? 'Chat locked' : 'Chat unlocked', 'Global chat state changed', 'admin')
    return { ok: true }
  }
  if (action === 'broadcast') {
    const text = String(body.text ?? '').trim().slice(0, 240)
    if (!text) return { ok: false, error: 'Broadcast text is empty' }
    announcements.unshift({ id: String(Date.now()), text, at: Date.now() })
    if (announcements.length > 50) announcements.length = 50
    recordAdminEvent('api', 'Chat broadcast sent', text, 'admin')
    return { ok: true }
  }
  return { ok: false, error: 'Unknown admin action' }
}
