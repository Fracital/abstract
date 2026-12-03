import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseRequestUrl } from './request-url.ts'

test('accepts normal origin-form request targets', () => {
  assert.equal(parseRequestUrl(undefined)?.pathname, '/')
  assert.equal(parseRequestUrl('/')?.pathname, '/')
  assert.equal(parseRequestUrl('/api/music/search?q=a%20b')?.pathname, '/api/music/search')
  assert.equal(parseRequestUrl('/api/music/search?q=a%20b')?.searchParams.get('q'), 'a b')
  assert.equal(parseRequestUrl('/a//b')?.pathname, '/a//b')
})

test('rejects targets that crash or change the host', () => {
  for (const bad of ['//', '//?utm-source+chatgpt.com', '//evil.com/api/music/x', '/\\evil.com/api/music/x', '\\\\evil.com', '*', 'http://evil.com/x', 'evil.com', '']) {
    assert.equal(parseRequestUrl(bad), null, JSON.stringify(bad))
  }
})
