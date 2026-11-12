import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'

type Row = Record<string, SQLOutputValue>
type Role = 'owner' | 'admin' | 'mod' | 'member'
type User = { id: number; name: string; display: string | null; avatar: string | null; role: Role }
type Account = User & { mutedUntil: number }
type Profile = User & { bio: string; banner: string | null; joined: number; mutedUntil: number; banned: boolean }
type Reaction = { emoji: string; users: number[] }
type Reply = { id: number; author: { id: number; name: string; display: string | null }; body: string }
type Message = {
  id: number
  room: number
  author: User
  body: string
  created: number
  edited: number | null
  everyone: boolean
  reply: Reply | null
  reactions: Reaction[]
}
type Room = {
  id: number
  kind: 'room' | 'dm'
  name: string
  topic: string
  category: string
  locked: boolean
  with: User | null
  unread: number
  last: Message | null
}

const CHANNELS = [
  { category: 'info', slug: 'announcements', name: 'announcements', topic: 'updates from the abstract team', locked: true },
  { category: 'info', slug: 'news', name: 'news', topic: "what's happening out there" },
  { category: 'info', slug: 'links', name: 'links', topic: 'share working links and mirrors' },
  { category: 'hangout', slug: 'general', name: 'general', topic: 'talk about anything' },
  { category: 'hangout', slug: 'off-topic', name: 'off-topic', topic: 'anything goes, within reason' },
  { category: 'hangout', slug: 'memes', name: 'memes', topic: 'post the good ones' },
  { category: 'interests', slug: 'games', name: 'games', topic: 'what are you playing?' },
  { category: 'interests', slug: 'music', name: 'music', topic: 'share what you are listening to' },
  { category: 'interests', slug: 'movies', name: 'movies-and-tv', topic: 'what are you watching?' },
  { category: 'support', slug: 'help', name: 'help', topic: 'questions about the site' },
  { category: 'support', slug: 'suggestions', name: 'suggestions', topic: 'ideas to make abstract better' },
]

export const REACTIONS = [
  '👍', '👎', '❤️', '😂', '🤣', '😭', '😮', '😢', '😡', '🔥', '💀', '👀', '🙏', '💯', '🎉',
  '✅', '❌', '🤔', '😎', '🥺', '🤯', '🫡', '👏', '🗿', '💔', '⭐', '😍', '🤡', '😈', '💩',
]

const RANK: Record<Role, number> = { member: 0, mod: 1, admin: 2, owner: 3 }
const TIMEOUTS = [0, 5, 60, 1440, 10_080]
const NAME = /^[a-z0-9_.-]{3,20}$/i
const COLOR = /^#[0-9a-f]{6}$/i
const EVERYONE = /(^|\s)@(everyone|here)\b/i
const COOKIE = 'abstract_chat'
const SESSION_MS = 30 * 86_400_000
const PAGE = 50
const MAX_BODY = 2000
const MAX_DISPLAY = 32
const MAX_BIO = 190
const MAX_REQUEST = 20_000
const MAX_AVATAR = 2 * 1024 * 1024
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const USER = 'u.id AS uid, u.name AS uname, u.display_name AS udisplay, u.role AS urole, a.updated AS uavatar'
const AVATAR = 'LEFT JOIN avatars a ON a.user_id = u.id'
const MESSAGE = `
  SELECT m.id, m.room_id, m.body, m.created, m.edited, m.everyone, ${USER},
    r.id AS reply_id, r.body AS reply_body, ru.id AS reply_uid, ru.name AS reply_uname, ru.display_name AS reply_udisplay
  FROM messages m JOIN users u ON u.id = m.user_id ${AVATAR}
  LEFT JOIN messages r ON r.id = m.reply_to LEFT JOIN users ru ON ru.id = r.user_id
`

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('room', 'dm')),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (room_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_by_room ON messages (room_id, id);
  CREATE TABLE IF NOT EXISTS reads (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, room_id)
  );
  CREATE TABLE IF NOT EXISTS avatars (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    data BLOB NOT NULL,
    updated INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );
`

const COLUMNS = {
  users: {
    display_name: 'TEXT',
    bio: "TEXT NOT NULL DEFAULT ''",
    banner: 'TEXT',
    recovery: 'TEXT',
    role: "TEXT NOT NULL DEFAULT 'member'",
    banned: 'INTEGER NOT NULL DEFAULT 0',
    muted_until: 'INTEGER NOT NULL DEFAULT 0',
  },
  rooms: {
    category: "TEXT NOT NULL DEFAULT ''",
    position: 'INTEGER NOT NULL DEFAULT 0',
    locked: 'INTEGER NOT NULL DEFAULT 0',
  },
  messages: {
    edited: 'INTEGER',
    reply_to: 'INTEGER',
    everyone: 'INTEGER NOT NULL DEFAULT 0',
  },
}

class ChatError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const roleOf = (value: unknown): Role => (value === 'owner' || value === 'admin' || value === 'mod' ? value : 'member')

function hashSecret(secret: string, salt = randomBytes(16)): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`)
    })
  })
}

async function checkSecret(secret: string, stored: string) {
  const [, salt, hash] = stored.split('$')
  const attempt = (await hashSecret(secret, Buffer.from(salt, 'hex'))).split('$')[2]
  return timingSafeEqual(Buffer.from(attempt, 'hex'), Buffer.from(hash, 'hex'))
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const newRecoveryCode = () =>
  [...randomBytes(16)]
    .map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length])
    .join('')
    .replace(/(.{4})(?!$)/g, '$1-')

const normalizeCode = (code: unknown) => (typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '')

function readRaw(request: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(request.headers['content-length']) > max) {
      reject(new ChatError(413, 'that file is too large'))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > max) {
        reject(new ChatError(413, 'that file is too large'))
        request.pause()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const data = (await readRaw(request, MAX_REQUEST)).toString('utf8')
  try {
    const parsed: unknown = JSON.parse(data || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    throw new ChatError(400, 'that request is not valid json')
  }
}

function imageType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  const gif = data.subarray(0, 6).toString('latin1')
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function clientAddress(request: IncomingMessage) {
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote
}

function cookieToken(request: IncomingMessage) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === COOKIE) return value.join('=')
  }
  return null
}

function sessionCookie(request: IncomingMessage, token: string, maxAge: number) {
  const secure = request.headers['x-forwarded-proto'] === 'https' || 'encrypted' in request.socket
  return `${COOKIE}=${token}; Path=/api/chat; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

const printable = (char: string) => {
  const code = char.charCodeAt(0)
  return char === '\n' || char === '\t' || (code >= 32 && code !== 127)
}

function cleanText(value: unknown, max: number, multiline: boolean) {
  if (typeof value !== 'string') return ''
  const text = [...value.replace(/\r\n?/g, '\n')].filter(printable).join('')
  const shaped = multiline ? text.replace(/\n{4,}/g, '\n\n\n') : text.replace(/\s+/g, ' ')
  return [...shaped.trim()].slice(0, max).join('').trim()
}

function messageBody(value: unknown) {
  const body = cleanText(value, MAX_BODY + 1, true)
  if (!body) throw new ChatError(400, 'write something first')
  if (body.length > MAX_BODY) throw new ChatError(400, `messages can be up to ${MAX_BODY} characters`)
  return body
}

export function createChat(file: string, owners: string[] = []) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(SCHEMA)
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name)))
    for (const [column, definition] of Object.entries(columns)) {
      if (!existing.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }

  const now = Date.now()
  const upsertChannel = db.prepare(`
    INSERT INTO rooms (kind, slug, name, topic, category, position, locked, created)
    VALUES ('room', $slug, $name, $topic, $category, $position, $locked, $now)
    ON CONFLICT (slug) DO UPDATE SET
      name = excluded.name, topic = excluded.topic, category = excluded.category,
      position = excluded.position, locked = excluded.locked
  `)
  CHANNELS.forEach((channel, position) =>
    upsertChannel.run({
      $slug: channel.slug,
      $name: channel.name,
      $topic: channel.topic,
      $category: channel.category,
      $position: position,
      $locked: channel.locked ? 1 : 0,
      $now: now,
    }),
  )
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now)

  const ownerNames = new Set(owners.map((name) => name.trim().toLowerCase()).filter(Boolean))
  const makeOwner = db.prepare("UPDATE users SET role = 'owner' WHERE id = ?")
  const hasOwner = () => Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'owner' LIMIT 1").get())
  for (const name of ownerNames) db.prepare("UPDATE users SET role = 'owner' WHERE name = ?").run(name)
  if (ownerNames.size === 0 && !hasOwner()) {
    const oldest = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get()
    if (oldest) makeOwner.run(Number(oldest.id))
  }

  const sql = {
    account: db.prepare('SELECT id, name, password, recovery, banned FROM users WHERE name = ?'),
    accountById: db.prepare('SELECT id, password FROM users WHERE id = ?'),
    nameTaken: db.prepare('SELECT id FROM users WHERE name = ? AND id != ?'),
    createUser: db.prepare('INSERT INTO users (name, password, created, role) VALUES (?, ?, ?, ?)'),
    profile: db.prepare(`
      SELECT ${USER}, u.bio, u.banner, u.created, u.muted_until, u.banned, u.recovery IS NOT NULL AS has_recovery
      FROM users u ${AVATAR} WHERE u.id = ?
    `),
    updateProfile: db.prepare(
      'UPDATE users SET name = $name, display_name = $display, bio = $bio, banner = $banner WHERE id = $id',
    ),
    setPassword: db.prepare('UPDATE users SET password = ? WHERE id = ?'),
    setRecovery: db.prepare('UPDATE users SET recovery = ? WHERE id = ?'),
    setRole: db.prepare('UPDATE users SET role = ? WHERE id = ?'),
    setMuted: db.prepare('UPDATE users SET muted_until = ? WHERE id = ?'),
    setBanned: db.prepare('UPDATE users SET banned = ? WHERE id = ?'),
    searchUsers: db.prepare(`
      SELECT ${USER} FROM users u ${AVATAR}
      WHERE (u.name LIKE $q ESCAPE '\\' OR u.display_name LIKE $q ESCAPE '\\') AND u.id != $me AND u.banned = 0
      ORDER BY length(u.name), u.name LIMIT 8
    `),
    createSession: db.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?'),
    deleteAllSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    sessionUser: db.prepare(`
      SELECT ${USER}, u.muted_until FROM sessions s JOIN users u ON u.id = s.user_id ${AVATAR}
      WHERE s.token = ? AND s.expires > ? AND u.banned = 0
    `),
    visibleRooms: db.prepare(`
      SELECT r.id, r.kind, r.name, r.topic, r.category, r.locked,
        (SELECT MAX(m.id) FROM messages m WHERE m.room_id = r.id) AS last_id,
        (SELECT COUNT(*) FROM messages m
          WHERE m.room_id = r.id AND m.user_id != $user
          AND m.id > COALESCE((SELECT message_id FROM reads WHERE user_id = $user AND room_id = r.id), 0)) AS unread
      FROM rooms r
      WHERE r.kind = 'room' OR r.id IN (SELECT room_id FROM members WHERE user_id = $user)
      ORDER BY r.kind = 'dm', r.position, r.id
    `),
    room: db.prepare(`
      SELECT id, kind, locked FROM rooms
      WHERE id = $room AND (kind = 'room' OR id IN (SELECT room_id FROM members WHERE user_id = $user))
    `),
    roomMembers: db.prepare('SELECT user_id FROM members WHERE room_id = ?'),
    otherMember: db.prepare(`
      SELECT ${USER} FROM members mb JOIN users u ON u.id = mb.user_id ${AVATAR}
      WHERE mb.room_id = ? AND mb.user_id != ?
    `),
    createDm: db.prepare("INSERT OR IGNORE INTO rooms (kind, slug, name, topic, created) VALUES ('dm', ?, '', '', ?)"),
    roomBySlug: db.prepare('SELECT id FROM rooms WHERE slug = ?'),
    addMember: db.prepare('INSERT OR IGNORE INTO members (room_id, user_id) VALUES (?, ?)'),
    page: db.prepare(`${MESSAGE} WHERE m.room_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`),
    message: db.prepare(`${MESSAGE} WHERE m.id = ?`),
    messageInRoom: db.prepare('SELECT id FROM messages WHERE id = ? AND room_id = ?'),
    createMessage: db.prepare(
      'INSERT INTO messages (room_id, user_id, body, created, reply_to, everyone) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    editMessage: db.prepare('UPDATE messages SET body = ?, edited = ? WHERE id = ?'),
    unlinkReplies: db.prepare('UPDATE messages SET reply_to = NULL WHERE reply_to = ?'),
    deleteMessage: db.prepare('DELETE FROM messages WHERE id = ?'),
    reactions: db.prepare(`
      SELECT message_id, emoji, user_id FROM reactions
      WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created
    `),
    hasReaction: db.prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    addReaction: db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created) VALUES (?, ?, ?, ?)'),
    removeReaction: db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    reactionCount: db.prepare('SELECT COUNT(DISTINCT emoji) AS count FROM reactions WHERE message_id = ?'),
    markRead: db.prepare(`
      INSERT INTO reads (user_id, room_id, message_id) VALUES (?, ?, ?)
      ON CONFLICT (user_id, room_id) DO UPDATE SET message_id = MAX(message_id, excluded.message_id)
    `),
    readAllRooms: db.prepare(`
      INSERT OR IGNORE INTO reads (user_id, room_id, message_id)
      SELECT ?, r.id, COALESCE((SELECT MAX(id) FROM messages WHERE room_id = r.id), 0) FROM rooms r WHERE r.kind = 'room'
    `),
    avatar: db.prepare('SELECT type, data FROM avatars WHERE user_id = ?'),
    saveAvatar: db.prepare(`
      INSERT INTO avatars (user_id, type, data, updated) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET type = excluded.type, data = excluded.data, updated = excluded.updated
    `),
    deleteAvatar: db.prepare('DELETE FROM avatars WHERE user_id = ?'),
  }

  const toUser = (row: Row): User => ({
    id: Number(row.uid),
    name: String(row.uname),
    display: row.udisplay === null ? null : String(row.udisplay),
    avatar: row.uavatar === null ? null : `/api/chat/avatars/${Number(row.uid)}?v=${Number(row.uavatar)}`,
    role: roleOf(row.urole),
  })

  const reactionsOf = (ids: number[]) => {
    const grouped = new Map<number, Map<string, number[]>>()
    if (ids.length === 0) return grouped
    for (const row of sql.reactions.all(JSON.stringify(ids))) {
      const id = Number(row.message_id)
      const byEmoji = grouped.get(id) ?? new Map<string, number[]>()
      const emoji = String(row.emoji)
      byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), Number(row.user_id)])
      grouped.set(id, byEmoji)
    }
    return grouped
  }

  const toMessages = (rows: Row[]): Message[] => {
    const reactions = reactionsOf(rows.map((row) => Number(row.id)))
    return rows.map((row) => ({
      id: Number(row.id),
      room: Number(row.room_id),
      author: toUser(row),
      body: String(row.body),
      created: Number(row.created),
      edited: row.edited === null ? null : Number(row.edited),
      everyone: Number(row.everyone) === 1,
      reply:
        row.reply_id === null
          ? null
          : {
              id: Number(row.reply_id),
              author: {
                id: Number(row.reply_uid),
                name: String(row.reply_uname),
                display: row.reply_udisplay === null ? null : String(row.reply_udisplay),
              },
              body: String(row.reply_body).slice(0, 140),
            },
      reactions: [...(reactions.get(Number(row.id)) ?? new Map<string, number[]>())].map(([emoji, users]) => ({
        emoji,
        users,
      })),
    }))
  }

  const messageById = (id: number) => {
    const row = sql.message.get(id)
    return row ? toMessages([row])[0] : null
  }

  const profileOf = (id: number) => {
    const row = sql.profile.get(id)
    if (!row) throw new ChatError(404, 'no one has that account')
    const profile: Profile = {
      ...toUser(row),
      bio: String(row.bio),
      banner: row.banner === null ? null : String(row.banner),
      joined: Number(row.created),
      mutedUntil: Number(row.muted_until),
      banned: Number(row.banned) === 1,
    }
    return { profile, recovery: Number(row.has_recovery) === 1 }
  }

  const roomsFor = (user: User): Room[] =>
    sql.visibleRooms.all({ $user: user.id }).map((row) => {
      const id = Number(row.id)
      const kind = row.kind === 'dm' ? 'dm' : 'room'
      const other = kind === 'dm' ? sql.otherMember.get(id, user.id) : undefined
      return {
        id,
        kind,
        name: String(row.name),
        topic: String(row.topic),
        category: String(row.category),
        locked: Number(row.locked) === 1,
        with: other ? toUser(other) : null,
        unread: Number(row.unread),
        last: row.last_id === null ? null : messageById(Number(row.last_id)),
      }
    })

  const findRoom = (user: User, id: number) => {
    const row = sql.room.get({ $room: id, $user: user.id })
    if (!row) throw new ChatError(404, "that chat doesn't exist")
    return { id, kind: row.kind === 'dm' ? 'dm' : 'room', locked: Number(row.locked) === 1 }
  }

  const streams = new Map<number, Set<ServerResponse>>()

  const write = (stream: ServerResponse, event: string, data: unknown) =>
    stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

  const emit = (audience: number[] | 'everyone', event: string, data: unknown) => {
    const targets = audience === 'everyone' ? [...streams.values()] : audience.map((id) => streams.get(id))
    for (const set of targets) for (const stream of set ?? []) write(stream, event, data)
  }

  const audienceOf = (room: { id: number; kind: string }) =>
    room.kind === 'room' ? 'everyone' : sql.roomMembers.all(room.id).map((row) => Number(row.user_id))

  const online = () => [...streams.keys()]

  const heartbeat = setInterval(() => {
    for (const set of streams.values()) for (const stream of set) stream.write(': ping\n\n')
  }, 25_000)
  heartbeat.unref()

  const hits = new Map<string, number[]>()
  const limit = (key: string, max: number, windowMs: number, message = 'slow down a little') => {
    const time = Date.now()
    const recent = (hits.get(key) ?? []).filter((at) => time - at < windowMs)
    recent.push(time)
    hits.set(key, recent)
    if (recent.length > max) throw new ChatError(429, message)
  }
  const sweep = setInterval(() => {
    const time = Date.now()
    for (const [key, recent] of hits) if (recent.every((at) => time - at > 3_600_000)) hits.delete(key)
  }, 600_000)
  sweep.unref()
  const typingAt = new Map<number, number>()

  const currentUser = (request: IncomingMessage): Account | null => {
    const token = cookieToken(request)
    if (!token) return null
    const row = sql.sessionUser.get(sha256(token), Date.now())
    return row ? { ...toUser(row), mutedUntil: Number(row.muted_until) } : null
  }

  const startSession = (request: IncomingMessage, response: ServerResponse, userId: number) => {
    const token = randomBytes(32).toString('base64url')
    sql.createSession.run(sha256(token), userId, Date.now() + SESSION_MS)
    response.setHeader('set-cookie', sessionCookie(request, token, SESSION_MS / 1000))
  }

  const checkNewPassword = (password: unknown) => {
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      throw new ChatError(400, 'passwords need at least 8 characters')
    }
    return password
  }

  const checkNotMuted = (user: Account) => {
    const left = user.mutedUntil - Date.now()
    if (left > 0) {
      const minutes = Math.ceil(left / 60_000)
      throw new ChatError(403, `you're timed out for ${minutes} more minute${minutes === 1 ? '' : 's'}`)
    }
  }

  const announce = (userId: number) => emit('everyone', 'user', { user: profileOf(userId).profile })

  const openStream = (request: IncomingMessage, response: ServerResponse, user: User) => {
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const set = streams.get(user.id) ?? new Set()
    const arrived = set.size === 0
    set.add(response)
    streams.set(user.id, set)
    write(response, 'ready', { online: online() })
    if (arrived) emit('everyone', 'presence', { online: online() })

    request.on('close', () => {
      set.delete(response)
      if (set.size === 0 && streams.get(user.id) === set) {
        streams.delete(user.id)
        emit('everyone', 'presence', { online: online() })
      }
    })
  }

  const disconnect = (userId: number) => {
    for (const stream of streams.get(userId) ?? []) {
      write(stream, 'banned', {})
      stream.end()
    }
    streams.delete(userId)
    emit('everyone', 'presence', { online: online() })
  }

  const sendAvatar = (response: ServerResponse, id: number) => {
    const row = sql.avatar.get(id)
    if (!row) throw new ChatError(404, 'no photo')
    response.writeHead(200, {
      'content-type': String(row.type),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
    })
    response.end(Buffer.from(row.data as Uint8Array))
  }

  const moderate = async (request: IncomingMessage, actor: Account, targetId: number, action: string) => {
    const { profile: target } = profileOf(targetId)
    if (target.id === actor.id) throw new ChatError(400, "you can't do that to yourself")
    if (RANK[actor.role] <= RANK[target.role]) throw new ChatError(403, `you can't moderate ${target.name}`)
    const body = await readJson(request)

    if (action === 'role') {
      const role = roleOf(body.role)
      if (role === 'owner' || RANK[actor.role] < RANK.admin || RANK[actor.role] <= RANK[role]) {
        throw new ChatError(403, "you can't give that role")
      }
      sql.setRole.run(role, target.id)
    } else if (action === 'timeout') {
      if (RANK[actor.role] < RANK.mod) throw new ChatError(403, 'only mods can time people out')
      const minutes = Number(body.minutes)
      if (!TIMEOUTS.includes(minutes)) throw new ChatError(400, 'pick a timeout length')
      sql.setMuted.run(minutes === 0 ? 0 : Date.now() + minutes * 60_000, target.id)
    } else if (action === 'ban') {
      if (RANK[actor.role] < RANK.admin) throw new ChatError(403, 'only admins can ban people')
      const banned = body.banned === true
      sql.setBanned.run(banned ? 1 : 0, target.id)
      if (banned) {
        sql.deleteAllSessions.run(target.id)
        disconnect(target.id)
      }
    } else {
      throw new ChatError(404, 'unknown moderation action')
    }

    announce(target.id)
    return profileOf(target.id)
  }

  const routes = async (request: IncomingMessage, response: ServerResponse, path: string[], query: URLSearchParams) => {
    const method = request.method ?? 'GET'
    const address = clientAddress(request)
    const type = request.headers['content-type'] ?? ''
    const avatarUpload = method === 'POST' && path[0] === 'me' && path[1] === 'avatar'

    if (method === 'POST' && !avatarUpload && !type.startsWith('application/json')) throw new ChatError(415, 'send json')

    if (method === 'GET' && path[0] === 'avatars' && path[1]) {
      sendAvatar(response, Number(path[1]))
      return undefined
    }

    if (method === 'GET' && path[0] === 'reactions') return { reactions: REACTIONS }

    if (method === 'POST' && path[0] === 'register') {
      const body = await readJson(request)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!NAME.test(name)) throw new ChatError(400, 'usernames are 3-20 letters, numbers, dots, dashes or underscores')
      const password = checkNewPassword(body.password)
      if (sql.account.get(name)) throw new ChatError(409, 'that username is taken')
      limit(`register:${address}`, 40, 3_600_000, 'too many new accounts from this network, try again later')
      const owner = ownerNames.has(name.toLowerCase()) || (ownerNames.size === 0 && !hasOwner())
      const result = sql.createUser.run(name, await hashSecret(password), Date.now(), owner ? 'owner' : 'member')
      const id = Number(result.lastInsertRowid)
      sql.readAllRooms.run(id)
      startSession(request, response, id)
      return profileOf(id)
    }

    if (method === 'POST' && path[0] === 'login') {
      const body = await readJson(request)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const password = typeof body.password === 'string' ? body.password : ''
      limit(`login:${address}`, 300, 600_000, 'too many sign-in attempts from this network, wait a few minutes')
      limit(`login:${name.toLowerCase()}`, 10, 600_000, 'too many sign-in attempts for that account, wait a few minutes')
      const row = sql.account.get(name)
      const stored = row ? String(row.password) : await hashSecret('placeholder password')
      if (!(await checkSecret(password, stored)) || !row) throw new ChatError(401, 'wrong username or password')
      if (Number(row.banned) === 1) throw new ChatError(403, 'this account is banned')
      startSession(request, response, Number(row.id))
      return profileOf(Number(row.id))
    }

    if (method === 'POST' && path[0] === 'recover') {
      const body = await readJson(request)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      limit(`recover:${address}`, 100, 600_000, 'too many attempts from this network, wait a few minutes')
      limit(`recover:${name.toLowerCase()}`, 5, 600_000, 'too many attempts for that account, wait a few minutes')
      const password = checkNewPassword(body.password)
      const row = sql.account.get(name)
      const stored = row?.recovery ? String(row.recovery) : await hashSecret('placeholder code')
      if (!(await checkSecret(normalizeCode(body.code), stored)) || !row?.recovery) {
        throw new ChatError(401, "that username and recovery code don't match")
      }
      if (Number(row.banned) === 1) throw new ChatError(403, 'this account is banned')
      const id = Number(row.id)
      sql.setPassword.run(await hashSecret(password), id)
      sql.setRecovery.run(null, id)
      sql.deleteAllSessions.run(id)
      startSession(request, response, id)
      return profileOf(id)
    }

    if (method === 'GET' && path[0] === 'me' && path.length === 1) {
      const user = currentUser(request)
      return user ? profileOf(user.id) : { profile: null, recovery: false }
    }

    const user = currentUser(request)
    if (!user) throw new ChatError(401, 'sign in first')

    if (method === 'POST' && path[0] === 'logout') {
      const token = cookieToken(request)
      if (token) sql.deleteSession.run(sha256(token))
      response.setHeader('set-cookie', sessionCookie(request, '', 0))
      return { ok: true }
    }

    if (path[0] === 'me') {
      if (method === 'POST' && path.length === 1) {
        limit(`profile:${user.id}`, 30, 60_000)
        const body = await readJson(request)
        const { profile } = profileOf(user.id)
        let name = profile.name
        if (body.name !== undefined) {
          name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!NAME.test(name)) throw new ChatError(400, 'usernames are 3-20 letters, numbers, dots, dashes or underscores')
          if (sql.nameTaken.get(name, user.id)) throw new ChatError(409, 'that username is taken')
        }
        const display = body.display === undefined ? profile.display : cleanText(body.display, MAX_DISPLAY, false) || null
        const bio = body.bio === undefined ? profile.bio : cleanText(body.bio, MAX_BIO, true)
        let banner = profile.banner
        if (body.banner !== undefined) {
          if (body.banner !== null && (typeof body.banner !== 'string' || !COLOR.test(body.banner))) {
            throw new ChatError(400, 'pick a banner color like #7f2630')
          }
          banner = typeof body.banner === 'string' ? body.banner.toLowerCase() : null
        }
        sql.updateProfile.run({ $name: name, $display: display, $bio: bio, $banner: banner, $id: user.id })
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'POST' && path[1] === 'avatar') {
        limit(`avatar:${user.id}`, 10, 600_000, 'too many photo changes, wait a few minutes')
        if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) throw new ChatError(415, 'use a png, jpeg, webp or gif')
        const data = await readRaw(request, MAX_AVATAR)
        const sniffed = imageType(data)
        if (!sniffed) throw new ChatError(400, "that file isn't a png, jpeg, webp or gif")
        sql.saveAvatar.run(user.id, sniffed, data, Date.now())
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'DELETE' && path[1] === 'avatar') {
        sql.deleteAvatar.run(user.id)
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'POST' && path[1] === 'password') {
        limit(`password:${user.id}`, 10, 600_000, 'too many attempts, wait a few minutes')
        const body = await readJson(request)
        const next = checkNewPassword(body.next)
        const row = sql.accountById.get(user.id)
        if (!row || !(await checkSecret(typeof body.current === 'string' ? body.current : '', String(row.password)))) {
          throw new ChatError(401, 'your current password is wrong')
        }
        sql.setPassword.run(await hashSecret(next), user.id)
        sql.deleteOtherSessions.run(user.id, sha256(cookieToken(request) ?? ''))
        return { ok: true }
      }

      if (method === 'POST' && path[1] === 'recovery') {
        limit(`recovery:${user.id}`, 10, 600_000, 'too many new codes, wait a few minutes')
        const code = newRecoveryCode()
        sql.setRecovery.run(await hashSecret(normalizeCode(code)), user.id)
        return { code }
      }
    }

    if (method === 'GET' && path[0] === 'events') {
      openStream(request, response, user)
      return undefined
    }

    if (method === 'GET' && path[0] === 'rooms' && path.length === 1) return { rooms: roomsFor(user) }

    if (path[0] === 'users' && path[1]) {
      if (method === 'GET' && path.length === 2) return { profile: profileOf(Number(path[1])).profile }
      if (method === 'POST' && path[2]) {
        limit(`moderate:${user.id}`, 30, 60_000)
        return moderate(request, user, Number(path[1]), path[2])
      }
    }

    if (method === 'GET' && path[0] === 'users') {
      limit(`users:${user.id}`, 60, 60_000)
      const q = (query.get('q') ?? '').trim().replace(/[\\%_]/g, (match) => `\\${match}`)
      if (!q) return { users: [] }
      return { users: sql.searchUsers.all({ $q: `${q}%`, $me: user.id }).map(toUser) }
    }

    if (method === 'POST' && path[0] === 'dms') {
      const body = await readJson(request)
      const target = sql.account.get(typeof body.name === 'string' ? body.name.trim() : '')
      if (!target) throw new ChatError(404, 'no one has that username')
      const otherId = Number(target.id)
      if (otherId === user.id) throw new ChatError(400, "that's you")
      const [low, high] = [user.id, otherId].sort((a, b) => a - b)
      const slug = `dm:${low}:${high}`
      sql.createDm.run(slug, Date.now())
      const id = Number(sql.roomBySlug.get(slug)?.id)
      sql.addMember.run(id, user.id)
      sql.addMember.run(id, otherId)
      return { room: roomsFor(user).find((room) => room.id === id) }
    }

    if (path[0] === 'rooms' && path.length >= 3) {
      const room = findRoom(user, Number(path[1]))

      if (method === 'GET' && path[2] === 'messages') {
        const before = Number(query.get('before')) || Number.MAX_SAFE_INTEGER
        const rows = sql.page.all(room.id, before, PAGE + 1)
        return { messages: toMessages(rows.slice(0, PAGE)).reverse(), more: rows.length > PAGE }
      }

      if (method === 'POST' && path[2] === 'messages') {
        limit(`send:${user.id}`, 8, 10_000, "you're sending messages too fast")
        checkNotMuted(user)
        if (room.locked && RANK[user.role] < RANK.mod) throw new ChatError(403, 'only staff can post here')
        const body = await readJson(request)
        const text = messageBody(body.body)
        const replyTo = Number(body.reply)
        const reply = Number.isInteger(replyTo) && replyTo > 0 && sql.messageInRoom.get(replyTo, room.id) ? replyTo : null
        const everyone = room.kind === 'room' && RANK[user.role] >= RANK.mod && EVERYONE.test(text)
        const result = sql.createMessage.run(room.id, user.id, text, Date.now(), reply, everyone ? 1 : 0)
        const message = messageById(Number(result.lastInsertRowid))
        sql.markRead.run(user.id, room.id, Number(result.lastInsertRowid))
        emit(audienceOf(room), 'message', { message })
        return { message }
      }

      if (method === 'POST' && path[2] === 'read') {
        const body = await readJson(request)
        const last = Number(body.id)
        if (Number.isInteger(last) && last > 0) sql.markRead.run(user.id, room.id, last)
        return { ok: true }
      }

      if (method === 'POST' && path[2] === 'typing') {
        const last = typingAt.get(user.id) ?? 0
        if (Date.now() - last > 2000 && user.mutedUntil < Date.now()) {
          typingAt.set(user.id, Date.now())
          const audience = audienceOf(room)
          emit(audience === 'everyone' ? 'everyone' : audience.filter((id) => id !== user.id), 'typing', {
            room: room.id,
            user,
          })
        }
        return { ok: true }
      }
    }

    if (path[0] === 'messages' && path[1]) {
      const message = messageById(Number(path[1]))
      if (!message) throw new ChatError(404, 'that message is gone')
      const room = findRoom(user, message.room)
      const mine = message.author.id === user.id

      if (method === 'DELETE' && path.length === 2) {
        const staff = RANK[user.role] >= RANK.mod && RANK[user.role] > RANK[message.author.role]
        if (!mine && !staff) throw new ChatError(403, "you can't delete that message")
        sql.unlinkReplies.run(message.id)
        sql.deleteMessage.run(message.id)
        emit(audienceOf(room), 'delete', { room: room.id, id: message.id })
        return { ok: true }
      }

      if (method === 'POST' && path.length === 2) {
        if (!mine) throw new ChatError(403, 'you can only edit your own messages')
        limit(`edit:${user.id}`, 20, 60_000)
        const text = messageBody((await readJson(request)).body)
        if (text !== message.body) {
          sql.editMessage.run(text, Date.now(), message.id)
          emit(audienceOf(room), 'edit', { message: messageById(message.id) })
        }
        return { message: messageById(message.id) }
      }

      if (method === 'POST' && path[2] === 'reactions') {
        limit(`react:${user.id}`, 30, 10_000, "you're reacting too fast")
        checkNotMuted(user)
        const emoji = (await readJson(request)).emoji
        if (typeof emoji !== 'string' || !REACTIONS.includes(emoji)) throw new ChatError(400, "that reaction isn't available")
        if (sql.hasReaction.get(message.id, user.id, emoji)) {
          sql.removeReaction.run(message.id, user.id, emoji)
        } else {
          if (Number(sql.reactionCount.get(message.id)?.count) >= 20) throw new ChatError(400, 'that message has enough reactions')
          sql.addReaction.run(message.id, user.id, emoji, Date.now())
        }
        const reactions = messageById(message.id)?.reactions ?? []
        emit(audienceOf(room), 'react', { room: room.id, id: message.id, reactions })
        return { reactions }
      }
    }

    throw new ChatError(404, 'unknown chat route')
  }

  return async function handleChat(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/api\/chat\/?/, '').split('/').filter(Boolean)
    try {
      const result = await routes(request, response, path, url.searchParams)
      if (result === undefined) return
      response.statusCode = 200
      response.setHeader('content-type', 'application/json')
      response.setHeader('cache-control', 'no-store')
      response.end(JSON.stringify(result))
    } catch (reason) {
      if (response.headersSent) return void response.end()
      const status = reason instanceof ChatError ? reason.status : 500
      if (!(reason instanceof ChatError)) console.error('chat error', reason)
      response.statusCode = status
      response.setHeader('content-type', 'application/json')
      if (status === 413) response.setHeader('connection', 'close')
      response.end(JSON.stringify({ error: reason instanceof ChatError ? reason.message : 'the chat server hit an error' }))
    }
  }
}
