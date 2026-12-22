import { ArrowLeft, Maximize2, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { launchLuminGame, loadLuminCover, loadLuminGames, type LuminGame, type LuminPage } from '../lib/lumin'
import { activityActions, useActivityStore } from '../store/activity'
import { GameTile } from './GameTile'
import './GamesView.css'

const FILTERS = ['All', 'Favourites', 'Recent'] as const
type Filter = (typeof FILTERS)[number]

function readList(key: string): LuminGame[] {
  try {
    const value = JSON.parse(localStorage.getItem(`abstract:games:${key}`) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

function saveList(key: string, games: LuminGame[]) {
  try { localStorage.setItem(`abstract:games:${key}`, JSON.stringify(games)) } catch {}
}

export function GamesView({ topBarHidden }: { topBarHidden: boolean }) {
  const { activeGame: playing } = useActivityStore()
  const [catalog, setCatalog] = useState<LuminPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [catalogError, setCatalogError] = useState(false)
  const [launchError, setLaunchError] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [filter, setFilter] = useState<Filter>('All')
  const [favourites, setFavourites] = useState(() => readList('favourites'))
  const [recent, setRecent] = useState(() => readList('recent'))
  const [opening, setOpening] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const playerRef = useRef<HTMLDivElement>(null)
  const launchRef = useRef(0)
  const scrollPosition = useRef(0)

  useEffect(() => {
    if (!playing) {
      activityActions.setGameFullscreenHandler(null)
      return
    }
    activityActions.setGameFullscreenHandler(() => {
      void playerRef.current?.requestFullscreen?.().catch(() => {})
    })
    return () => activityActions.setGameFullscreenHandler(null)
  }, [playing])

  useEffect(() => {
    let alive = true
    if (filter !== 'All') return
    setLoading(true)
    setCatalogError(false)
    const timer = window.setTimeout(() => {
      void loadLuminGames(page, query.trim()).then((result) => {
        if (!alive) return
        setCatalog((old) => ({
          ...result,
          games: page === 1 ? result.games : [...new Map([...(old?.games ?? []), ...result.games].map((game) => [game.id, game])).values()],
        }))
      }).catch(() => { if (alive) setCatalogError(true) })
        .finally(() => { if (alive) setLoading(false) })
    }, page === 1 && query ? 240 : 0)
    return () => { alive = false; clearTimeout(timer) }
  }, [filter, page, query, retry])

  const loadMore = () => {
    if (catalog && !loading && !catalogError && catalog.page < catalog.pages) setPage(catalog.page + 1)
  }

  useEffect(() => {
    if (!nextRef.current || !scrollRef.current || playing || filter !== 'All' || loading || catalogError || !catalog || catalog.page >= catalog.pages) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setPage(catalog.page + 1)
    }, { root: scrollRef.current, rootMargin: '240px' })
    observer.observe(nextRef.current)
    return () => observer.disconnect()
  }, [catalog, catalogError, filter, loading, playing])

  useEffect(() => {
    if (!playing && scrollRef.current) scrollRef.current.scrollTop = scrollPosition.current
  }, [playing])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || playing) return
      if ((event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return
      event.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [playing])

  useEffect(() => () => { launchRef.current += 1 }, [])
  useEffect(() => saveList('favourites', favourites), [favourites])
  useEffect(() => saveList('recent', recent), [recent])

  function resetCatalog() {
    setCatalog(null)
    setCatalogError(false)
    setLoading(true)
    setPage(1)
    scrollPosition.current = 0
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  async function play(game: LuminGame) {
    const launch = ++launchRef.current
    setLaunchError('')
    setOpening(game.id)
    try {
      const [url, coverUrl] = await Promise.all([
        launchLuminGame(game.id),
        game.image_token ? loadLuminCover(game.image_token).catch(() => undefined) : Promise.resolve(undefined),
      ])
      if (launchRef.current !== launch) return
      scrollPosition.current = scrollRef.current?.scrollTop ?? 0
      setRecent((games) => [game, ...games.filter(({ id }) => id !== game.id)].slice(0, 50))
      activityActions.startGame(game, url, coverUrl)
    } catch {
      if (launchRef.current === launch) setLaunchError(`Could not open ${game.name}. Try again.`)
    } finally {
      if (launchRef.current === launch) setOpening(null)
    }
  }

  const saved = filter === 'Favourites' ? favourites : recent
  const games = filter === 'All' ? catalog?.games ?? [] : saved.filter((game) => game.name.toLowerCase().includes(query.trim().toLowerCase()))
  const count = filter === 'All' ? catalog?.total : saved.length
  const pending = filter === 'All' && loading
  const error = filter === 'All' && catalogError
  const compact = topBarHidden ? ' gv--compact' : ''

  if (playing) return (
    <section className={`gv-player${compact}`} aria-label={playing.game.name}>
      <div className="gv-player__bar">
        <button type="button" className="gv-pill" onClick={() => activityActions.stopGame()}><ArrowLeft size={16} /> Back</button>
        <span className="gv-player__title">{playing.game.name}</span>
        <button type="button" className="gv-pill" onClick={() => void playerRef.current?.requestFullscreen?.().catch(() => {})}><Maximize2 size={16} /> Fullscreen</button>
      </div>
      <div className="gv-player__wrap" ref={playerRef}>
        <iframe className="gv-player__frame" src={playing.url} title={playing.game.name} sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-forms" allow="autoplay; fullscreen; gamepad" />
      </div>
    </section>
  )

  return (
    <section className={`gv${compact}`} aria-label="Games">
      <header className="gv__head">
        <h1>Games</h1>
        <div className="gv__controls">
          <label className="gv__search">
            <Search size={19} aria-hidden="true" />
            <input ref={searchRef} value={query} aria-label="Filter games" spellCheck={false} placeholder={count === undefined ? 'Filter games' : `Filter ${count.toLocaleString()} games`} onChange={(e) => { resetCatalog(); setQuery(e.target.value) }} />
            <kbd aria-hidden="true">/</kbd>
          </label>
          <div className="gv__filters" aria-label="Game library filters">
            {FILTERS.map((option) => <button type="button" key={option} aria-pressed={filter === option} onClick={() => { if (filter !== option) { resetCatalog(); setFilter(option) } }}>{option}</button>)}
          </div>
        </div>
      </header>
      {launchError && <p className="gv__error" role="alert">{launchError}</p>}
      <div className="gv__scroll" ref={scrollRef} tabIndex={0} role="region" aria-label="Game library" aria-busy={pending}>
        {!!games.length && (
          <div className="gv__grid">
            {games.map((game) => (
              <GameTile key={game.id} game={game} favourite={favourites.some(({ id }) => id === game.id)} opening={opening === game.id} onPlay={() => void play(game)} onFavourite={() => setFavourites((old) => old.some(({ id }) => id === game.id) ? old.filter(({ id }) => id !== game.id) : [...old, game])} />
            ))}
          </div>
        )}
        {pending && <p className="gv__status" role="status">Loading games…</p>}
        {error && <div className="gv__status" role="alert">Could not load games from LuminSDK. <button type="button" className="gv-pill" onClick={() => setRetry((n) => n + 1)}>Retry</button></div>}
        {!error && !pending && !games.length && <p className="gv__status">{query.trim() ? 'No matching games.' : filter === 'Favourites' ? 'Star a game to find it here.' : filter === 'Recent' ? 'Games you play will appear here.' : 'No games available.'}</p>}
        {filter === 'All' && !pending && !error && catalog && catalog.page < catalog.pages && <button type="button" ref={nextRef} className="gv-pill gv__more" onClick={loadMore}>Load more games</button>}
      </div>
    </section>
  )
}
