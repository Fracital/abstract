import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'
import { createChat } from './chat.ts'
import { client, serve } from './test-helpers.ts'

// Block any outbound network: only the loopback test server may be reached.
const realFetch = globalThis.fetch
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.hostname !== '127.0.0.1') return Promise.reject(new Error(`network blocked in tests: ${url.host}`))
  return realFetch(input, init)
}) as typeof fetch

const dir = mkdtempSync(join(tmpdir(), 'abs-info-lock-'))
after(() => rmSync(dir, { recursive: true, force: true }))

type Role = 'owner' | 'admin' | 'mod' | 'member'

async function setup(file: string) {
  const chat = createChat(file, { siteName: 'test' })
  const server = await serve(chat)
  const db = new DatabaseSync(file)
  const users = {} as Record<Role, ReturnType<typeof client>>
  let n = 0
  for (const role of ['owner', 'admin', 'mod', 'member'] as Role[]) {
    const c = client(server.base, realFetch)
    const res = await c.call('POST', '/api/chat/register', { name: `${role}user`, password: 'correct-horse-battery-9', device: `device${role}${n++}x` })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    db.prepare('UPDATE users SET role = ? WHERE name = ?').run(role, `${role}user`)
    users[role] = c
  }
  const rooms = async () => (await users.owner.call('GET', '/api/chat/rooms')).json.rooms as any[]
  const room = async (name: string) => (await rooms()).find((r) => r.name === name)
  return { chat, server, db, users, rooms, room }
}

describe('info category channels stay locked', () => {
  let env: Awaited<ReturnType<typeof setup>>
  const file = join(dir, 'chat.db')

  before(async () => { env = await setup(file) })
  after(async () => { await env.server.close(); env.db.close() })

  test('every info room is locked after startup (including news and links)', async () => {
    const info = (await env.rooms()).filter((r) => r.category === 'info')
    assert.ok(info.length >= 4)
    for (const r of info) assert.equal(r.locked, true, `#${r.name} should be locked`)
  })

  test('/unlock is refused in info rooms for every role and the room stays locked', async () => {
    const rules = await env.room('rules')
    for (const role of ['owner', 'admin', 'mod', 'member'] as Role[]) {
      const res = await env.users[role].call('POST', `/api/chat/rooms/${rules.id}/messages`, { body: '/unlock' })
      assert.notEqual(res.status, 500)
      assert.equal((await env.room('rules')).locked, true, `${role} unlocked #rules`)
    }
    const row = env.db.prepare("SELECT locked FROM rooms WHERE slug = 'rules'").get() as any
    assert.equal(Number(row.locked), 1)
  })

  test('/unlock still works on non-info rooms for mods', async () => {
    const general = await env.room('general')
    await env.users.mod.call('POST', `/api/chat/rooms/${general.id}/messages`, { body: '/lock' })
    assert.equal((await env.room('general')).locked, true)
    await env.users.mod.call('POST', `/api/chat/rooms/${general.id}/messages`, { body: '/unlock' })
    assert.equal((await env.room('general')).locked, false)
  })

  test('members cannot post in info rooms; staff can still publish announcements', async () => {
    const news = await env.room('news')
    const blocked = await env.users.member.call('POST', `/api/chat/rooms/${news.id}/messages`, { body: 'hello' })
    assert.equal(blocked.status, 403)
    const ann = await env.room('announcements')
    const ok = await env.users.admin.call('POST', `/api/chat/rooms/${ann.id}/messages`, { body: 'staff update' })
    assert.equal(ok.status, 200, JSON.stringify(ok.json))
    const cmd = await env.users.admin.call('POST', `/api/chat/rooms/${ann.id}/messages`, { body: '/announce big news' })
    assert.equal(cmd.status, 200)
  })

  test('staff posting in info rooms is limited to mod/admin/owner; members cannot edit old messages there', async () => {
    const rules = await env.room('rules')
    for (const role of ['owner', 'admin', 'mod'] as const) {
      const res = await env.users[role].call('POST', `/api/chat/rooms/${rules.id}/messages`, { body: `note from ${role}` })
      assert.equal(res.status, 200, role)
    }
    const general = await env.room('general')
    const posted = await env.users.member.call('POST', `/api/chat/rooms/${general.id}/messages`, { body: 'mine' })
    assert.equal(posted.status, 200)
    env.db.prepare("UPDATE rooms SET category = 'info' WHERE slug = 'general'").run()
    const edit = await env.users.member.call('POST', `/api/chat/messages/${posted.json.message.id}`, { body: 'changed' })
    assert.equal(edit.status, 403)
    assert.equal((env.db.prepare('SELECT body FROM messages WHERE id = ?').get(posted.json.message.id) as any).body, 'mine')
    env.db.prepare("UPDATE rooms SET category = 'hangout', locked = 0 WHERE slug = 'general'").run()
  })

  test('creating a channel in the info category forces it locked', async () => {
    for (const category of ['info', 'INFO', ' Info ']) {
      const name = `made-${category.trim().toLowerCase()}-${Math.random().toString(36).slice(2, 6)}`
      const res = await env.users.admin.call('POST', '/api/chat/rooms', { name, category, locked: false })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.equal((await env.room(name)).locked, true, `category "${category}" created unlocked`)
    }
    const plain = await env.users.admin.call('POST', '/api/chat/rooms', { name: 'plain-room', category: 'hangout', locked: false })
    assert.equal(plain.status, 200)
    assert.equal((await env.room('plain-room')).locked, false)
  })

  test('direct DB writes cannot unlock or re-categorise into an unlocked info room', () => {
    env.db.prepare("UPDATE rooms SET locked = 0 WHERE slug = 'links'").run()
    assert.equal(Number((env.db.prepare("SELECT locked FROM rooms WHERE slug = 'links'").get() as any).locked), 1)
    env.db.prepare("UPDATE rooms SET category = 'info' WHERE slug = 'plain-room'").run()
    assert.equal(Number((env.db.prepare("SELECT locked FROM rooms WHERE slug = 'plain-room'").get() as any).locked), 1)
    env.db.prepare("INSERT INTO rooms (kind, slug, name, topic, category, position, locked, created) VALUES ('room', 'sneaky', 'sneaky', '', 'info', 99, 0, 0)").run()
    assert.equal(Number((env.db.prepare("SELECT locked FROM rooms WHERE slug = 'sneaky'").get() as any).locked), 1)
  })

  test('partner/federation: info rooms report readOnly and inbound links cannot map into info rooms', async () => {
    const partners = await env.users.admin.call('GET', '/api/chat/partners')
    for (const ch of partners.json.channels) {
      if (['rules', 'announcements', 'news', 'links'].includes(ch.slug)) assert.equal(ch.readOnly, true, ch.slug)
    }
    env.db.prepare("INSERT INTO links (id, name, url, token, created, active) VALUES (500, 'remote', 'https://remote.invalid/api/chat', 't', 0, 0)").run()
    const res = await env.users.admin.call('POST', '/api/chat/links/500', {
      active: false,
      channels: [{ remote: 'news', local: 'news' }, { remote: 'annc', local: 'announcements' }, { remote: 'general', local: 'general' }],
    })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    const link = res.json.links.find((l: any) => l.id === 500)
    assert.deepEqual(link.channels.map((c: any) => c.local), ['general'])
  })

  test('messages are never erased by the lock enforcement or a restart', async () => {
    const before = Number((env.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as any).n)
    assert.ok(before >= 5)
    const human = () => env.db.prepare("SELECT id, body FROM messages WHERE user_id IN (SELECT id FROM users WHERE name != 'abstract-bot') ORDER BY id").all()
    const kept = human()
    assert.ok(kept.some((m: any) => m.body === 'note from mod'), 'staff post in #rules exists')
    createChat(file, {})
    createChat(file, {})
    assert.deepEqual(human(), kept)
    assert.equal(Number((env.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as any).n), before)
  })
})

describe('startup migration', () => {
  test('locks pre-existing unlocked info rooms idempotently, keeps messages, leaves other rooms alone', async () => {
    const file = join(dir, 'legacy.db')
    // First boot creates the schema; then simulate a legacy DB state with unlocked info rooms.
    const first = createChat(file, {})
    void first
    const raw = new DatabaseSync(file)
    raw.exec('DROP TRIGGER IF EXISTS rooms_info_locked_insert; DROP TRIGGER IF EXISTS rooms_info_locked_update;')
    raw.prepare("INSERT INTO rooms (kind, slug, name, topic, category, position, locked, created) VALUES ('room', 'faq', 'faq', '', 'info', 50, 0, 0)").run()
    raw.prepare("UPDATE rooms SET locked = 0 WHERE category = 'info'").run()
    raw.prepare("INSERT INTO users (name, password, created, role) VALUES ('legacy', 'x', 0, 'member')").run()
    const uid = Number((raw.prepare("SELECT id FROM users WHERE name = 'legacy'").get() as any).id)
    const faq = Number((raw.prepare("SELECT id FROM rooms WHERE slug = 'faq'").get() as any).id)
    raw.prepare('INSERT INTO messages (room_id, user_id, body, created) VALUES (?, ?, ?, ?)').run(faq, uid, 'old message', 1)
    raw.close()

    for (let boot = 0; boot < 2; boot++) {
      createChat(file, {})
      const db = new DatabaseSync(file)
      const unlocked = db.prepare("SELECT slug FROM rooms WHERE kind = 'room' AND lower(trim(category)) = 'info' AND locked != 1").all()
      assert.deepEqual(unlocked, [], `boot ${boot}`)
      assert.equal(Number((db.prepare("SELECT locked FROM rooms WHERE slug = 'general'").get() as any).locked), 0)
      assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?').get(faq) as any).n), 1)
      db.close()
    }
  })
})
