import { useEffect, useMemo, useRef, useState } from 'react'
import { type MusicTrack } from '../store/music'

interface SyncedLine {
  time: number
  text: string
}

interface LyricsPayload {
  synced: string | null
  plain: string | null
  instrumental: boolean
}

function parseLrc(lrc: string): SyncedLine[] {
  const out: SyncedLine[] = []
  for (const raw of lrc.split('\n')) {
    const m = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/.exec(raw.trim())
    if (!m) continue
    const min = Number(m[1])
    const sec = Number(m[2])
    const ms = m[3] ? Number(m[3].padEnd(3, '0')) : 0
    const text = m[4].trim()
    if (text) out.push({ time: min * 60 + sec + ms / 1000, text })
  }
  return out
}

export function MusicLyrics({ track, currentTime }: { track: MusicTrack | null; currentTime: number }) {
  const [data, setData] = useState<LyricsPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const activeRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!track) {
      setData(null)
      return
    }
    let alive = true
    setLoading(true)
    const qs = new URLSearchParams({ title: track.title, artist: track.artist })
    void fetch(`/api/music/lyrics?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: LyricsPayload | null) => {
        if (alive) setData(payload)
      })
      .catch(() => {
        if (alive) setData(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [track?.id, track?.title, track?.artist])

  const syncedLines = useMemo(() => (data?.synced ? parseLrc(data.synced) : []), [data?.synced])
  const activeIndex = useMemo(() => {
    if (!syncedLines.length) return -1
    let idx = -1
    for (let i = 0; i < syncedLines.length; i++) {
      if (currentTime >= syncedLines[i].time) idx = i
      else break
    }
    return idx
  }, [syncedLines, currentTime])

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [activeIndex])

  if (!track) {
    return (
      <div style={{ padding: '48px 24px', textAlign: 'center', opacity: 0.6, fontSize: 14 }}>
        Play any song to view live synced lyrics.
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 680, margin: '0 auto', padding: '12px 8px 36px' }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 18, fontWeight: 600 }}>{track.title}</div>
        <div style={{ fontSize: 13, opacity: 0.6 }}>{track.artist}</div>
      </div>

      {loading ? (
        <p style={{ opacity: 0.6, fontSize: 14 }}>Finding lyrics…</p>
      ) : data?.instrumental ? (
        <p style={{ opacity: 0.65, fontSize: 15 }}>Instrumental track</p>
      ) : syncedLines.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {syncedLines.map((line, idx) => {
            const active = idx === activeIndex
            const past = idx < activeIndex
            return (
              <p
                key={`${line.time}-${idx}`}
                ref={active ? activeRef : undefined}
                style={{
                  margin: 0,
                  fontSize: active ? 22 : 18,
                  fontWeight: active ? 600 : 400,
                  lineHeight: 1.45,
                  color: active ? 'var(--accent, #fff)' : 'inherit',
                  opacity: active ? 1 : past ? 0.42 : 0.65,
                  transition: 'opacity 180ms ease, font-size 180ms ease, color 180ms ease',
                }}
              >
                {line.text}
              </p>
            )
          })}
        </div>
      ) : data?.plain ? (
        <div style={{ whiteSpace: 'pre-wrap', fontSize: 16, lineHeight: 1.75, opacity: 0.88 }}>
          {data.plain}
        </div>
      ) : (
        <p style={{ opacity: 0.6, fontSize: 14 }}>No lyrics found for this track.</p>
      )}
    </div>
  )
}
