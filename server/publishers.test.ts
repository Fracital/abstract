import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostOf, PUBLISHERS, revTag, withAdTag } from './publishers.ts'

const req = (headers: Record<string, string>) => ({ headers })
const TAG = '<meta name="abstract-ad-script" content="https://js.rev.iq/abs.bapujidental.edu">'

test('abs.bapujidental.edu is enrolled', () => {
  assert.ok(PUBLISHERS.has('abs.bapujidental.edu'))
})

test('normalizes the request host', () => {
  assert.equal(hostOf(req({ host: 'ABS.BapujiDental.edu:8080' })), 'abs.bapujidental.edu')
  assert.equal(hostOf(req({ host: 'www.abs.bapujidental.edu' })), 'abs.bapujidental.edu')
  assert.equal(hostOf(req({ host: 'abs.bapujidental.edu.' })), 'abs.bapujidental.edu')
  assert.equal(hostOf(req({ host: 'internal:8080', 'x-forwarded-host': 'abs.bapujidental.edu, proxy' })), 'abs.bapujidental.edu')
  assert.equal(hostOf(req({})), '')
})

test('tags only enrolled hosts', () => {
  assert.equal(revTag(req({ host: 'abs.bapujidental.edu' })), TAG)
  for (const host of ['localhost:8080', 'bapujidental.edu', 'x.abs.bapujidental.edu', 'abs.bapujidental.edu.evil.com', 'evil.com']) {
    assert.equal(revTag(req({ host })), '', host)
  }
})

test('places the tag at the end of <head>', () => {
  assert.equal(withAdTag('<head><!--reviq--></head>', TAG), `<head>${TAG}</head>`)
  assert.equal(withAdTag('<head><title>a</title></head><body>', TAG), `<head><title>a</title>${TAG}</head><body>`)
  assert.equal(withAdTag('<head><title>a</title><body class="x">', TAG), `<head><title>a</title>${TAG}<body class="x">`)
  assert.equal(withAdTag('<head></head>', ''), '<head></head>')
})
