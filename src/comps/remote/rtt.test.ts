import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createRoundTripProbe } from './rtt.ts'

test('measures only a matching direct host pong', () => {
  let now = 100
  const probe = createRoundTripProbe(() => now)
  const request = probe.packet()
  request[1] = 1
  now += 17
  assert.equal(probe.receive(request), 17)
  assert.equal(probe.receive(request), null)
})

test('rejects unknown, corrupted, and late responses', () => {
  let now = 100
  const probe = createRoundTripProbe(() => now)
  const request = probe.packet()
  const corrupted = new Uint8Array(request)
  corrupted[6] ^= 1
  assert.equal(probe.receive(corrupted), null)
  request[1] = 1
  now += 5001
  probe.expire(5000)
  assert.equal(probe.receive(request), null)
})
