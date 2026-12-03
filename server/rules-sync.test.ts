import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, test } from 'node:test'
import { createChat } from './chat.ts'

const dir = mkdtempSync(join(tmpdir(), 'abs-rules-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const rulesRoom = (db: DatabaseSync) => Number((db.prepare("SELECT id FROM rooms WHERE slug = 'rules'").get() as any).id)
const botId = (db: DatabaseSync) => Number((db.prepare("SELECT id FROM users WHERE name = 'abstract-bot'").get() as any).id)
const botRules = (db: DatabaseSync) => db.prepare('SELECT id, body, created FROM messages WHERE room_id = ? AND user_id = ? ORDER BY id').all(rulesRoom(db), botId(db)) as any[]
const allRules = (db: DatabaseSync) => db.prepare('SELECT id, user_id, body, reply_to FROM messages WHERE room_id = ? ORDER BY id').all(rulesRoom(db))

function addStaff(db: DatabaseSync, replyTo: number | null) {
  db.prepare("INSERT OR IGNORE INTO users (name, password, created, role) VALUES ('staffer', 'x', 0, 'admin')").run()
  const uid = Number((db.prepare("SELECT id FROM users WHERE name = 'staffer'").get() as any).id)
  return Number(db.prepare('INSERT INTO messages (room_id, user_id, body, created, reply_to) VALUES (?, ?, ?, ?, ?)').run(rulesRoom(db), uid, 'staff note', 1, replyTo).lastInsertRowid)
}

describe('#rules seeding across restarts', () => {
  test('unchanged rules are not deleted or recreated; IDs, reactions, replies and staff posts survive', () => {
    const file = join(dir, 'same.db')
    createChat(file, {})
    const db = new DatabaseSync(file)
    const seeded = botRules(db)
    assert.ok(seeded.length > 0)
    const staff = addStaff(db, seeded[1].id)
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created) SELECT ?, id, ?, 0 FROM users WHERE name = ?').run(seeded[0].id, '👍', 'staffer')
    const snapshot = allRules(db)
    const maxId = Number((db.prepare('SELECT MAX(id) AS n FROM messages').get() as any).n)
    for (let i = 0; i < 3; i++) createChat(file, {})
    assert.deepEqual(botRules(db), seeded, 'bot rule rows (ids, bodies, timestamps) unchanged')
    assert.deepEqual(allRules(db), snapshot)
    assert.equal(Number((db.prepare('SELECT reply_to FROM messages WHERE id = ?').get(staff) as any).reply_to), seeded[1].id)
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM reactions WHERE message_id = ?').get(seeded[0].id) as any).n), 1)
    assert.equal(Number((db.prepare('SELECT MAX(id) AS n FROM messages').get() as any).n), maxId, 'no new message rows')
    db.close()
  })

  test('changed rules are edited in place; surplus rows removed with replies detached, not left stale', () => {
    const file = join(dir, 'changed.db')
    createChat(file, {})
    const db = new DatabaseSync(file)
    const seeded = botRules(db)
    // Simulate an older rules set: first line edited, plus one obsolete extra line.
    db.prepare('UPDATE messages SET body = ? WHERE id = ?').run('old intro', seeded[0].id)
    const extra = Number(db.prepare('INSERT INTO messages (room_id, user_id, body, created) VALUES (?, ?, ?, ?)').run(rulesRoom(db), botId(db), 'obsolete rule', 2).lastInsertRowid)
    const replyToEdited = addStaff(db, seeded[0].id)
    const replyToExtra = addStaff(db, extra)
    createChat(file, {})
    const after = botRules(db)
    assert.deepEqual(after.map((r) => r.id), seeded.map((r) => r.id), 'existing IDs preserved, surplus removed')
    assert.deepEqual(after.map((r) => r.body), seeded.map((r) => r.body))
    assert.equal(db.prepare('SELECT id FROM messages WHERE id = ?').get(extra), undefined)
    assert.equal(Number((db.prepare('SELECT reply_to FROM messages WHERE id = ?').get(replyToEdited) as any).reply_to), seeded[0].id)
    assert.equal((db.prepare('SELECT reply_to FROM messages WHERE id = ?').get(replyToExtra) as any).reply_to, null)
    db.close()
  })

  test('missing rules are appended without touching existing rows or staff posts', () => {
    const file = join(dir, 'missing.db')
    createChat(file, {})
    const db = new DatabaseSync(file)
    const seeded = botRules(db)
    const last = seeded.at(-1)
    db.prepare('DELETE FROM messages WHERE id = ?').run(last.id)
    const staff = addStaff(db, null)
    createChat(file, {})
    const after = botRules(db)
    assert.deepEqual(after.slice(0, -1).map((r) => r.id), seeded.slice(0, -1).map((r) => r.id))
    assert.deepEqual(after.map((r) => r.body), seeded.map((r) => r.body))
    assert.ok(db.prepare('SELECT id FROM messages WHERE id = ?').get(staff))
    db.close()
  })
})

describe('info lock triggers', () => {
  test('stale trigger definitions are replaced on startup; link mappings are left alone', () => {
    const file = join(dir, 'triggers.db')
    createChat(file, {})
    const db = new DatabaseSync(file)
    db.exec(`DROP TRIGGER rooms_info_locked_update;
      CREATE TRIGGER rooms_info_locked_update AFTER UPDATE OF topic ON rooms BEGIN SELECT 1; END;`)
    db.prepare("INSERT INTO links (id, name, url, token, created, active) VALUES (9, 'r', 'https://remote.invalid/api/chat', 't', 0, 0)").run()
    const news = Number((db.prepare("SELECT id FROM rooms WHERE slug = 'news'").get() as any).id)
    db.prepare('INSERT INTO link_rooms (link_id, remote_channel, room_id) VALUES (9, ?, ?)').run('news', news)
    createChat(file, {})
    const sqlText = String((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'rooms_info_locked_update'").get() as any).sql)
    assert.match(sqlText, /UPDATE OF locked, category, kind/)
    db.prepare("UPDATE rooms SET locked = 0 WHERE slug = 'news'").run()
    assert.equal(Number((db.prepare("SELECT locked FROM rooms WHERE slug = 'news'").get() as any).locked), 1)
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM link_rooms WHERE link_id = 9').get() as any).n), 1)
    db.close()
  })
})
