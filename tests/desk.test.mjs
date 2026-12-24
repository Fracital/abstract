import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeskSession, getDeskSession, isSameSiteRequest } from '../api/desk.ts'

test('Abstract Desk creates 6-char pairing codes with secret tokens and enforces per-IP cap', () => {
  const created = createDeskSession('MacBook Pro', '10.0.0.1')
  assert.equal(created.code.length, 6)
  assert.match(created.formattedCode, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/)
  assert.equal(created.token.length, 48)

  const byFormatted = getDeskSession(created.formattedCode.toLowerCase())
  assert.ok(byFormatted)
  assert.equal(byFormatted.code, created.code)
  assert.equal(byFormatted.hostToken, created.token)

  // Max 3 active sessions per IP
  createDeskSession('PC 2', '10.0.0.1')
  createDeskSession('PC 3', '10.0.0.1')
  assert.throws(() => createDeskSession('PC 4', '10.0.0.1'), /Too many active desk sessions/)
})

test('isSameSiteRequest blocks cross-origin scrapers and allows same-origin', () => {
  const crossOrigin = {
    headers: { host: 'abstract.app', origin: 'https://evil-scraper.example', 'sec-fetch-site': 'cross-site' },
  }
  const sameOrigin = {
    headers: { host: 'abstract.app', origin: 'https://abstract.app', 'sec-fetch-site': 'same-origin' },
  }
  assert.equal(isSameSiteRequest(crossOrigin), false)
  assert.equal(isSameSiteRequest(sameOrigin), true)
})
