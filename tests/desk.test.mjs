import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeskSession, getDeskSession } from '../api/desk.ts'

test('Abstract Desk creates 6-char pairing codes and looks up normalized sessions', () => {
  const created = createDeskSession('MacBook Pro')
  assert.equal(created.code.length, 6)
  assert.match(created.formattedCode, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/)

  const byFormatted = getDeskSession(created.formattedCode.toLowerCase())
  assert.ok(byFormatted)
  assert.equal(byFormatted.code, created.code)
  assert.equal(byFormatted.hostName, 'MacBook Pro')

  assert.equal(getDeskSession('ZZZZZZ'), undefined)
})
