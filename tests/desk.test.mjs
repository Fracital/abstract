import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createDeskSession,
  getDeskSession,
  isSameSiteRequest,
  signDeviceId,
  verifySignedDeviceCookie,
} from '../api/desk.ts'

test('Abstract Desk enforces per-hardware-device cap instead of IP limits', () => {
  const devA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const devB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

  const created = createDeskSession('MacBook Pro', devA)
  assert.equal(created.code.length, 6)
  assert.match(created.formattedCode, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/)
  assert.equal(created.token.length, 48)

  const byFormatted = getDeskSession(created.formattedCode.toLowerCase())
  assert.ok(byFormatted)
  assert.equal(byFormatted.hostToken, created.token)

  // Max 3 active sessions on device A
  createDeskSession('PC 2', devA)
  createDeskSession('PC 3', devA)
  assert.throws(() => createDeskSession('PC 4', devA), /Too many active desk sessions on this device/)

  // Another student's device (devB) on the exact same school NAT still works
  const other = createDeskSession('Student Chromebook', devB)
  assert.equal(other.code.length, 6)
})

test('HMAC signed HttpOnly device cookie rejects forged signatures', () => {
  const id = '1234567890abcdef1234567890abcdef'
  const signed = signDeviceId(id)
  assert.equal(verifySignedDeviceCookie(`__abs_dev=${signed}`), id)
  assert.equal(verifySignedDeviceCookie(`__abs_dev=${id}.000000000000000000000000`), null)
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
