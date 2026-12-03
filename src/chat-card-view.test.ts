import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cardPresence } from './chat-card-view.ts'

test('cardPresence hides activity for offline users or missing presence', () => {
  assert.equal(cardPresence(false, { activity: 'listening', detail: 'Song — Artist' }), null)
  assert.equal(cardPresence(true, undefined), null)
  assert.equal(cardPresence(true, { activity: 'online', detail: '' }), null)
  assert.equal(cardPresence(true, { activity: 'weird', detail: 'x' }), null)
})

test('cardPresence splits server-reported music detail without inventing fields', () => {
  assert.deepEqual(cardPresence(true, { activity: 'listening', detail: 'Doomsday — Jared Benjamin' }), {
    kind: 'music',
    heading: 'Listening to music',
    title: 'Doomsday',
    artist: 'Jared Benjamin',
  })
  assert.deepEqual(cardPresence(true, { activity: 'music', detail: 'Untitled' }), {
    kind: 'music',
    heading: 'Listening to music',
    title: 'Untitled',
    artist: '',
  })
  assert.deepEqual(cardPresence(true, { activity: 'listening', detail: '' }), { kind: 'status', heading: 'Listening to music' })
})

test('cardPresence maps site activities', () => {
  assert.deepEqual(cardPresence(true, { activity: 'games', detail: '' }), { kind: 'status', heading: 'Playing games' })
  assert.deepEqual(cardPresence(true, { activity: 'browsing', detail: '' }), { kind: 'status', heading: 'Browsing the web' })
})
