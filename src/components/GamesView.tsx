import { ArrowLeft, Maximize2, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { COLLECTIONS, gameUrl, loadGames, type Collection, type Game } from '../gmshelf'
import './GamesView.css'

export function GamesView() {
  const [games, setGames] = useState<Game[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [collection, setCollection] = useState<Collection | 'all'>('all')
  const [playing, setPlaying] = useState<Game | null>(null)
  const playerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    void loadGames()
      .then((res) => {
        if (alive) setGames(res.games)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return games.filter((g) => {
      if (collection !== 'all' && g.collection !== collection) return false
      if (q && !g.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [games, query, collection])

  if (playing) {
    return (
      <section className="gv-player" aria-label={playing.name}>
        <div className="gv-player__bar">
          <button type="button" className="gv-pill" onClick={() => setPlaying(null)}>
            <ArrowLeft size={15} />
            <span>Back</span>
          </button>
          <span className="gv-player__title">{playing.name}</span>
          <button
            type="button"
            className="gv-pill"
            onClick={() => playerRef.current?.requestFullscreen?.()}
          >
            <Maximize2 size={14} />
            <span>Fullscreen</span>
          </button>
        </div>
        <div className="gv-player__wrap" ref={playerRef}>
          <iframe
            className="gv-player__frame"
            src={gameUrl(playing)}
            title={playing.name}
            allow="autoplay; fullscreen; gamepad; clipboard-write"
          />
        </div>
      </section>
    )
  }

  return (
    <section className="gv" aria-label="Games">
      <header className="gv__head">
        <div className="gv__title-row">
          <h1>Games</h1>
          {!loading && <span className="gv__count">{filtered.length}</span>}
        </div>

        <div className="gv__controls">
          <div className="gv__search">
            <Search size={15} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search games..."
              spellCheck={false}
            />
          </div>
          <div className="gv__filters">
            <button
              type="button"
              className={`gv__chip ${collection === 'all' ? 'gv__chip--active' : ''}`}
              onClick={() => setCollection('all')}
            >
              All
            </button>
            {(Object.keys(COLLECTIONS) as Collection[]).map((key) => (
              <button
                key={key}
                type="button"
                className={`gv__chip ${collection === key ? 'gv__chip--active' : ''}`}
                onClick={() => setCollection(key)}
              >
                {COLLECTIONS[key].name}
              </button>
            ))}
          </div>
        </div>
      </header>

      {loading ? (
        <div className="gv__status">Loading game library…</div>
      ) : filtered.length === 0 ? (
        <div className="gv__status">No games found.</div>
      ) : (
        <div className="gv__grid">
          {filtered.slice(0, 120).map((game) => (
            <button
              key={game.id}
              type="button"
              className="gv__card"
              onClick={() => setPlaying(game)}
            >
              <div className="gv__cover">
                {game.cover ? (
                  <img src={game.cover} alt="" loading="lazy" />
                ) : (
                  <span className="gv__fallback">{game.name.slice(0, 2).toUpperCase()}</span>
                )}
              </div>
              <div className="gv__meta">
                <span className="gv__name">{game.name}</span>
                <span className="gv__col">{COLLECTIONS[game.collection].name}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
