import { createHmac, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type Action = 'Blocked' | 'Rate limited' | 'Access denied'
let db: DatabaseSync | undefined
const pseudonymKey = randomBytes(32)
let lastWriteError = 0

function store() {
  if (db) return db
  const dir = process.env.WAF_STATE_DIR || '.waf'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const connection = new DatabaseSync(path.join(dir, 'alerts.sqlite'))
  connection.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY, bucket INTEGER NOT NULL, time INTEGER NOT NULL, action TEXT NOT NULL,
      reason TEXT NOT NULL, source TEXT NOT NULL, area TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 1,
      UNIQUE(bucket,action,reason,source,area)
    );
    CREATE TRIGGER IF NOT EXISTS trim_alerts AFTER INSERT ON alerts BEGIN
      DELETE FROM alerts WHERE id <= NEW.id - 1000;
    END;`)
  db = connection
  return db
}

export function recordAlert(action: Action, reason: string, ip: string, area: string) {
  try {
    const time = Date.now()
    const source = createHmac('sha256', pseudonymKey).update(ip).digest('hex').slice(0, 12)
    store().prepare(`INSERT INTO alerts(bucket,time,action,reason,source,area) VALUES(?,?,?,?,?,?)
      ON CONFLICT(bucket,action,reason,source,area) DO UPDATE SET hits=hits+1,time=excluded.time`)
      .run(Math.floor(time / 60_000), time, action, reason, source, area)
  } catch {
    if (Date.now() - lastWriteError > 60_000) {
      lastWriteError = Date.now()
      console.error('[waf] Unable to persist security alerts')
    }
  }
}

export function recentAlerts() {
  return store().prepare('SELECT id,time,action,reason,source,area,hits FROM alerts ORDER BY time DESC,id DESC LIMIT 200').all()
}
