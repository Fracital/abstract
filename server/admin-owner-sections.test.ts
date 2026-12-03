import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, mock, test } from 'node:test'
import type { AiConfig } from './ai.ts'
import { serve } from "./test-helpers.ts"

// proxy.ts resolves proxy asset packages at import time; stub it so the test does not depend on them.
let wispEnabled = true
mock.module(new URL('./proxy.ts', import.meta.url).href, {
  namedExports: {
    wispStatus: () => ({ enabled: wispEnabled, active: 0 }),
    setWispEnabled: (enabled: boolean) => ((wispEnabled = enabled), { enabled, active: 0 }),
    keyedRelayPath: () => null,
    wispKey: () => '',
  },
})
const { handleOperations } = await import('./operations.ts')
const { handleAiAdmin } = await import('./ai-admin.ts')
const { handleAiModels } = await import('./ai.ts')

const realFetch = globalThis.fetch
let outbound = 0
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.hostname !== '127.0.0.1') {
    outbound++
    return Promise.reject(new Error(`network blocked in tests: ${url.host}`))
  }
  return realFetch(input, init)
}) as typeof fetch

const dir = mkdtempSync(join(tmpdir(), 'abs-admin-'))
after(() => rmSync(dir, { recursive: true, force: true }))

// Role comes from an x-test-role header so each request can act as any role.
type Role = 'owner' | 'admin' | 'mod' | 'member' | 'anon'
const roleOf = (r: IncomingMessage) => String(r.headers['x-test-role'] ?? 'anon') as Role
const ids: Record<Role, number | null> = { owner: 1, admin: 2, mod: 3, member: 4, anon: null }
const auth = {
  isOwner: (r: IncomingMessage) => roleOf(r) === 'owner',
  isAdmin: (r: IncomingMessage) => ['owner', 'admin'].includes(roleOf(r)),
  userId: (r: IncomingMessage) => ids[roleOf(r)],
}
const ai: AiConfig = { usageFile: join(dir, 'usage.json'), getUserId: auth.userId } as AiConfig

let base = ''
let close = async () => {}
before(async () => {
  const server = await serve((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname
    if (path.startsWith('/api/admin/ops')) return handleOperations(request, response, { ...auth }) // no provider keys configured
    if (path.startsWith('/api/admin/ai')) return handleAiAdmin(request, response, { ai, ...auth, userName: () => 'x' })
    if (path === '/api/ai/models') return handleAiModels(request, response, ai)
    response.writeHead(404).end()
  })
  base = server.base
  close = server.close
})
after(() => close())

async function as(role: Role, method: string, path: string, body?: unknown) {
  const response = await realFetch(`${base}${path}`, {
    method,
    headers: { 'x-test-role': role, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, json: (await response.json().catch(() => null)) as any }
}

// System, Cloudflare, Spaceship and AI sections, including alternate spellings of the same route.
const OWNER_ONLY: [string, string, unknown?][] = [
  ['GET', '/api/admin/ops/overview'],
  ['GET', '/api/admin/ops//overview'],
  ['GET', '/api/admin/ops/%6Fverview'],
  ['PATCH', '/api/admin/ops/wisp', { enabled: true }],
  ['GET', '/api/admin/ops/cloudflare/zones'],
  ['GET', '/api/admin/ops//cloudflare/zones'],
  ['GET', '/api/admin/ops/%63loudflare/zones'],
  ['GET', '/api/admin/ops/CLOUDFLARE/zones'],
  ['GET', '/api/admin/ops/cloudflare%2Fzones'],
  ['GET', '/api/admin/ops/%73paceship/domains'],
  ['GET', '/api/admin/ops/Spaceship%2Fdomains'],
  ['GET', '/api/admin/ops/./cloudflare/zones'],
  ['GET', '/api/admin/ops/x/../cloudflare/zones'],
  ['GET', '/api/admin/ops/%4Fverview'],
  ['GET', '/api/admin/ops/wisp'],
  ['GET', '/api/admin/ai/x/../overview'],
  ['GET', '/api/admin/ops/cloudflare/zones/z1/records'],
  ['POST', '/api/admin/ops/cloudflare/zones/z1/records', { type: 'A', name: 'a', content: '1.1.1.1', ttl: 1, proxied: false }],
  ['PATCH', '/api/admin/ops/cloudflare/zones/z1/records/r1', { type: 'A', name: 'a', content: '1.1.1.1', ttl: 1, proxied: false }],
  ['DELETE', '/api/admin/ops/cloudflare/zones/z1/records/r1'],
  ['POST', '/api/admin/ops/cloudflare/zones/z1/purge', { url: 'https://example.com/' }],
  ['GET', '/api/admin/ops/spaceship/domains'],
  ['GET', '/api/admin/ops/spaceship/domains/example.com/records'],
  ['POST', '/api/admin/ops/spaceship/domains/example.com/records', { type: 'A', name: '@', content: '1.1.1.1', ttl: 60 }],
  ['DELETE', '/api/admin/ops/spaceship/domains/example.com/records', { type: 'A', name: '@', content: '1.1.1.1' }],
  ['GET', '/api/admin/ai'],
  ['GET', '/api/admin/ai/overview'],
  ['GET', '/api/admin/ai//overview'],
  ['GET', '/api/admin/ai/%6Fverview'],
  ['POST', '/api/admin/ai/models/some-model', { enabled: false }],
  ['POST', '/api/admin/ai/default-model', { model: 'x' }],
  ['POST', '/api/admin/ai/limit', { limit: 1 }],
  ['POST', '/api/admin/ai/users/4/budget', { spent: 0 }],
]

describe('owner-only admin sections', () => {
  for (const [method, path, body] of OWNER_ONLY) {
    test(`admin gets 403 on ${method} ${path}`, async () => {
      const res = await as('admin', method, path, body)
      assert.equal(res.status, 403, JSON.stringify(res.json))
    })
    for (const role of ['mod', 'member'] as Role[]) {
      test(`${role} gets 403 on ${method} ${path}`, async () => {
        assert.equal((await as(role, method, path, body)).status, 403)
      })
    }
    test(`anonymous gets 401 on ${method} ${path}`, async () => {
      assert.equal((await as('anon', method, path, body)).status, 401)
    })
  }

  test('owner keeps access to System, Wisp, AI and provider routes', async () => {
    assert.equal((await as('owner', 'GET', '/api/admin/ops/overview')).status, 200)
    assert.equal((await as('owner', 'GET', '/api/admin/ops/rev/publishers')).status, 200)
    assert.equal((await as('owner', 'GET', '/api/admin/ai/overview')).status, 200)
    // Providers are unconfigured in tests: the owner reaches the handler (503), not a 403.
    assert.equal((await as('owner', 'GET', '/api/admin/ops/cloudflare/zones')).status, 503)
    assert.equal((await as('owner', 'GET', '/api/admin/ops/spaceship/domains')).status, 503)
  })

  test('admins keep previously permitted operations (rev/publishers, unknown routes still 404)', async () => {
    const rev = await as('admin', 'GET', '/api/admin/ops/rev/publishers')
    assert.equal(rev.status, 200)
    assert.ok(Array.isArray(rev.json.publishers))
    assert.equal((await as('admin', 'GET', '/api/admin/ops/unknown-future-route')).status, 404)
    assert.equal((await as('admin', 'GET', '/api/admin/ops')).status, 404)
    assert.equal((await as('mod', 'GET', '/api/admin/ops/rev/publishers')).status, 403)
  })

  test('admins keep the Logs section', async () => {
    const res = await as('admin', 'GET', '/api/admin/ops/logs')
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.json.logs))
  })

  test('user AI chat model list stays available to every role', async () => {
    for (const role of ['owner', 'admin', 'mod', 'member', 'anon'] as Role[]) {
      const res = await as(role, 'GET', '/api/ai/models')
      assert.equal(res.status, 200, role)
      assert.ok(Array.isArray(res.json.models))
    }
  })

  test('no outbound network calls were made', () => assert.equal(outbound, 0))
})
