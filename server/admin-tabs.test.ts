import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveAdminTab, visibleAdminTabs } from '../src/admin-tabs.ts'

const TABS = ['overview', 'messages', 'ai', 'updates', 'system', 'cloudflare', 'spaceship', 'wisp', 'logs'].map((id) => ({ id }))
const HIDDEN = ['ai', 'system', 'cloudflare', 'spaceship', 'wisp']

test('owners see every tab; admins and unknown roles do not see owner-only tabs', () => {
  assert.deepEqual(visibleAdminTabs(TABS, 'owner').map((t) => t.id), TABS.map((t) => t.id))
  for (const role of ['admin', 'mod', 'member', undefined]) {
    assert.deepEqual(visibleAdminTabs(TABS, role).map((t) => t.id), ['overview', 'messages', 'updates', 'logs'], String(role))
  }
})

test('a hidden tab selected before a demotion falls back to a visible tab', () => {
  for (const id of HIDDEN) {
    assert.equal(resolveAdminTab(TABS, 'owner', id), id)
    assert.equal(resolveAdminTab(TABS, 'admin', id), 'overview', id)
    assert.equal(resolveAdminTab(TABS, undefined, id), 'overview', id)
  }
  assert.equal(resolveAdminTab(TABS, 'admin', 'logs'), 'logs')
  assert.equal(resolveAdminTab(TABS, 'admin', 'nonsense'), 'overview')
})
