import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bioParts, clock, nowPlaying } from './profile-view.ts'

test('bioParts keeps plain bios as a single text part', () => {
  assert.deepEqual(bioParts('just vibing'), [{ kind: 'text', text: 'just vibing' }])
  assert.deepEqual(bioParts(''), [])
})

test('bioParts links http(s) URLs and strips trailing punctuation', () => {
  assert.deepEqual(bioParts('site: https://example.com/a, more'), [
    { kind: 'text', text: 'site: ' },
    { kind: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
    { kind: 'text', text: ', more' },
  ])
  const multi = bioParts('https://a.test\nhttp://b.test/x')
  assert.deepEqual(
    multi.filter((part) => part.kind === 'link').map((part) => part.text),
    ['https://a.test', 'http://b.test/x'],
  )
})

test('bioParts never links non-http schemes', () => {
  for (const bio of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.test']) {
    assert.ok(bioParts(bio).every((part) => part.kind === 'text'), bio)
  }
})

const track = { title: 'Song', artist: 'Artist', artwork: 'art.jpg' }

test('nowPlaying is null unless a real track is playing', () => {
  assert.equal(nowPlaying({ queue: [], index: 0, playing: true, time: 1, duration: 2 }), null)
  assert.equal(nowPlaying({ queue: [track], index: 0, playing: false, time: 1, duration: 2 }), null)
  assert.equal(nowPlaying({ queue: [track], index: 3, playing: true, time: 1, duration: 2 }), null)
})

test('nowPlaying reports the current track and clamps time', () => {
  assert.deepEqual(nowPlaying({ queue: [track], index: 0, playing: true, time: 500, duration: 148 }), {
    ...track,
    time: 148,
    duration: 148,
  })
  assert.equal(nowPlaying({ queue: [track], index: 0, playing: true, time: 3, duration: NaN })?.duration, 0)
})

test('clock formats mm:ss', () => {
  assert.equal(clock(16), '00:16')
  assert.equal(clock(148), '02:28')
  assert.equal(clock(-4), '00:00')
  assert.equal(clock(NaN), '00:00')
})
