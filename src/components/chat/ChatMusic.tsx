import { Disc3, Pause, Play, Search, SkipBack, SkipForward } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  artUrl,
  fetchMusicSearch,
  formatTime,
  getCurrentTrack,
  musicActions,
  trackKey,
  useMusicStore,
  type MusicTrack,
} from '../../store/music'
import './shop.css'

export function ChatMusic() {
  const store = useMusicStore()
  const current = getCurrentTrack(store)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<MusicTrack[] | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults(null)
      return
    }
    const timer = window.setTimeout(() => {
      setLoading(true)
      void fetchMusicSearch(q)
        .then(setResults)
        .catch(() => setResults([]))
        .finally(() => setLoading(false))
    }, 320)
    return () => window.clearTimeout(timer)
  }, [query])

  const shown = results ?? store.recent

  return (
    <div className="cmusic-view">
      <header className="chat-heading">
        <div>
          <h1>Music</h1>
          <p className="shop-sub">Listen while chatting · synced with Abstract Music</p>
        </div>
      </header>

      <div className="cmusic-now">
        <div className="cmusic-art">
          {current?.artwork ? <img src={artUrl(current.artwork)} alt="" /> : <Disc3 size={24} />}
        </div>
        <div className="cmusic-meta">
          <strong>{current?.title || 'Nothing playing'}</strong>
          <small>{current ? `${current.artist} · ${formatTime(store.currentTime)} / ${current.source === 'radio' ? 'LIVE' : formatTime(store.duration)}` : 'Search below to play a track'}</small>
        </div>
        <div className="cmusic-controls">
          <button type="button" className="chat-tool" disabled={!current} onClick={() => musicActions.prev()} aria-label="Previous">
            <SkipBack size={16} />
          </button>
          <button type="button" className="chat-action cmusic-play" disabled={!current} onClick={() => musicActions.toggle()} aria-label={store.playing ? 'Pause' : 'Play'}>
            {store.playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <button type="button" className="chat-tool" disabled={!current} onClick={() => musicActions.next()} aria-label="Next">
            <SkipForward size={16} />
          </button>
        </div>
      </div>

      <label className="chat-search">
        <Search size={16} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search songs to play while you chat"
          spellCheck={false}
        />
      </label>

      <h2 className="chat-list-heading">{results ? 'Search results' : 'Recently played'} <span>{shown.length}</span></h2>
      {loading && <p className="chat-empty">Searching…</p>}
      {!loading && shown.length === 0 && (
        <p className="chat-empty">{results ? 'No songs found.' : 'Tracks you play in Abstract Music appear here.'}</p>
      )}

      {!loading && shown.length > 0 && (
        <ul className="cmusic-list">
          {shown.map((t, i) => {
            const on = current && trackKey(current) === trackKey(t)
            return (
              <li key={`${trackKey(t)}-${i}`} className={on ? 'is-playing' : ''}>
                <button type="button" className="cmusic-row" onClick={() => musicActions.playList(shown, i)}>
                  <span className="cmusic-row__art">
                    {t.artwork ? <img src={artUrl(t.artwork)} alt="" loading="lazy" /> : <Disc3 size={16} />}
                  </span>
                  <span className="cmusic-row__text">
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                  <span className="cmusic-row__dur">{t.source === 'radio' ? 'LIVE' : formatTime(t.duration)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
