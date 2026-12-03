import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { after, before, describe, mock, test } from 'node:test'
import { serve } from './test-helpers.ts'

mock.module(new URL('./proxy.ts', import.meta.url).href, {
  namedExports: { wispStatus: () => ({ enabled: true, active: 0 }), setWispEnabled: (enabled: boolean) => ({ enabled, active: 0 }), keyedRelayPath: () => null, wispKey: () => '' },
})
const { handleOperations, recordServerLog, isLogVisibleToAdmin } = await import('./operations.ts')

const role = (r: IncomingMessage) => String(r.headers['x-test-role'] ?? '')
const auth = {
  isOwner: (r: IncomingMessage) => role(r) === 'owner',
  isAdmin: (r: IncomingMessage) => ['owner', 'admin'].includes(role(r)),
  userId: (r: IncomingMessage) => (role(r) === 'owner' ? 1 : role(r) === 'admin' ? 2 : null),
}

const SECRET = 'zz-secret-marker'
const sensitive: { source: string; message: string }[] = [
  { source: 'cloudflare', message: `Updated A record ${SECRET} in zone abc` },
  { source: 'CloudFlare', message: `Purged ${SECRET}` },
  { source: ' spaceship ', message: `Saved TXT ${SECRET}` },
  { source: 'Space-Ship', message: `Deleted ${SECRET}` },
  { source: 'terminal', message: `Root shell opened ${SECRET}` },
  { source: 'TERMINAL', message: `Shell closed ${SECRET}` },
  { source: 'ai-admin', message: `default model ${SECRET}` },
  { source: 'operations', message: `fetch failed ${SECRET}` },
  { source: 'admin', message: `Wisp new connections paused ${SECRET}` },
  { source: 'http', message: `GET /api/admin/ops/cloudflare/zones/${SECRET}/records 200 3ms` },
  { source: 'http', message: `GET /api/admin/ops/%63loudflare/zones ${SECRET} 403 1ms` },
  { source: 'http', message: `GET /api/admin/ops/%2563%256Coudflare/zones ${SECRET} 403 1ms` },
  { source: 'http', message: `GET /api/admin/ops/CLOUDFLARE%2Fzones ${SECRET} 403 1ms` },
  { source: 'http', message: `POST /api/admin/ops/spaceship/domains/${SECRET}.com/records 200 9ms` },
  { source: 'http', message: `GET /api/admin/ops/sp%61ceship/domains ${SECRET} 403 1ms` },
  { source: 'http', message: `GET /api/admin/ops/ｓｐａｃｅｓｈｉｐ/domains ${SECRET} 403 1ms` },
  { source: 'http', message: `GET /api/admin/ops/terminal/${SECRET}/stream 200 1ms` },
  { source: 'http', message: `POST /api/admin/ops/t%65rminal ${SECRET} 200 1ms` },
  { source: 'http', message: `GET /api/admin/ai/overview ${SECRET} 200 2ms` },
  { source: 'http', message: `POST /api/admin//AI/users/7/budget ${SECRET} 200 2ms` },
  { source: 'http', message: `GET /api/admin/%61i/overview ${SECRET} 200 2ms` },
  { source: 'http', message: `GET /api/admin/ops/wisp ${SECRET} 200 1ms` },
  { source: 'http', message: `GET /api/admin/ops/%63loudflare%ZZ ${SECRET} 404 1ms` },
]
const safe = [
  { source: 'http', message: 'GET /api/chat/rooms 200 4ms' },
  { source: 'http', message: 'POST /api/ai/chat 200 900ms' },
  { source: 'http', message: 'GET /api/admin/ops/rev/publishers 200 1ms' },
  { source: 'admin', message: 'Some ordinary admin event' },
]

let base = ''
let close = async () => {}
before(async () => {
  for (const entry of [...sensitive, ...safe]) recordServerLog({ level: 'info', ...entry })
  const server = await serve((request, response) => handleOperations(request, response, { ...auth }))
  base = server.base
  close = server.close
})
after(() => close())

const logs = async (who: string) => {
  const res = await fetch(`${base}/api/admin/ops/logs?limit=500`, { headers: { 'x-test-role': who } })
  assert.equal(res.status, 200)
  return { text: await (res.clone()).text(), logs: ((await res.json()) as any).logs as { source: string; message: string }[] }
}

describe('admin log visibility', () => {
  test('admins never see sensitive logs in any raw or encoded form', async () => {
    const { text, logs: list } = await logs('admin')
    assert.ok(!text.includes(SECRET), 'secret marker leaked to admin')
    for (const entry of list) assert.ok(isLogVisibleToAdmin(entry))
  })

  test('each sensitive variation is individually filtered', () => {
    for (const entry of sensitive) assert.equal(isLogVisibleToAdmin(entry), false, JSON.stringify(entry))
  })

  test('safe logs stay visible to admins', async () => {
    const { logs: list } = await logs('admin')
    for (const entry of safe) assert.ok(list.some((l) => l.source === entry.source && l.message === entry.message), entry.message)
  })

  test('owners see every log', async () => {
    const { logs: list } = await logs('owner')
    for (const entry of [...sensitive, ...safe]) assert.ok(list.some((l) => l.source === entry.source && l.message === entry.message), entry.message)
  })
})
