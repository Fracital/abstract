import { Clock, Compass, Heart, ListMusic, ListPlus, Play, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  fetchMusicBrowse,
  fetchMusicLibrary,
  fetchMusicSearch,
  formatTime,
  getCurrentTrack,
  isDeezerTrack,
  MUSIC_GENRES,
  musicActions,
  trackKey,
  useMusicStore,
  type MusicGenreKey,
  type MusicLibraryStatus,
  type MusicTrack,
} from '../store/music'
import { EqBars, PlayerDock, TrackArt } from './MusicPlayerBar'
import './MusicView.css'

export { MiniPlayer } from './MusicPlayerBar'

type View = 'browse' | 'liked' | 'queue' | `pl:${string}`

export function MusicSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="mv-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search music"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search music"
        spellCheck={false}
      />
    </label>
  )
}

export function MusicView({ topBarHidden, query, onSearch }: {
  topBarHidden: boolean
  query: string
  onSearch: (value: string) => void
}) {
  const store = useMusicStore()
  const current = getCurrentTrack(store)
  const activeKey = current ? trackKey(current) : ''
  const likedKeys = useMemo(() => new Set(store.liked.map(trackKey)), [store.liked])

  const [view, setView] = useState<View>('browse')
  const [genre, setGenre] = useState<MusicGenreKey>('hits')
  const [showLibrary, setShowLibrary] = useState(false)
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [featured, setFeatured] = useState<MusicTrack[]>([])
  const [results, setResults] = useState<{ term: string; tracks: MusicTrack[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [libraryStatus, setLibraryStatus] = useState<MusicLibraryStatus | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const libraryId = useId()
  const term = query.trim()
  const libraryNotice = libraryStatus === 'unconfigured'
    ? 'This server has no full-length music library configured.'
    : libraryStatus === 'unavailable' ? 'The server’s music library is unavailable.' : ''
  const playbackDisabled = Boolean(libraryNotice)

  useEffect(() => {
    let alive = true
    void fetchMusicLibrary().then((status) => {
      if (alive) setLibraryStatus(status)
    }).catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    void fetchMusicBrowse(genre)
      .then((r) => {
        if (!alive) return
        setTracks(r.tracks)
        setFeatured(r.featured)
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Could not load music'))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [genre])

  useEffect(() => {
    if (!term) {
      setResults(null)
      return
    }
    setShowLibrary(false)
    let alive = true
    const t = window.setTimeout(() => {
      void fetchMusicSearch(term)
        .catch(() => [])
        .then((tracks) => { if (alive) setResults({ term, tracks }) })
    }, 320)
    return () => {
      alive = false
      window.clearTimeout(t)
    }
  }, [term])

  useEffect(() => {
    if (creating) nameRef.current?.focus()
  }, [creating])

  useEffect(() => {
    if (!menuFor) return
    const close = () => setMenuFor(null)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menuFor])

  const playlist = view.startsWith('pl:') ? store.playlists.find((p) => p.id === view.slice(3)) : undefined
  const searching = Boolean(term)
  const searchResults = results?.term === term ? results.tracks : null
  const listLoading = searching ? searchResults === null : view === 'browse' && loading
  const listError = view === 'browse' && !searching ? error : ''

  let heading = 'Browse'
  let list: MusicTrack[] = tracks
  if (searching) {
    heading = 'Search'
    list = searchResults ?? []
  } else if (view === 'liked') {
    heading = 'Liked songs'
    list = store.liked.filter(isDeezerTrack)
  } else if (view === 'queue') {
    heading = 'Queue'
    list = store.queue
  } else if (playlist) {
    heading = playlist.name
    list = playlist.tracks.filter(isDeezerTrack)
  }

  const showBrowse = view === 'browse' && !searching
  const go = (v: View) => {
    onSearch('')
    setView(v)
    setShowLibrary(false)
  }

  const submitPlaylist = () => {
    const pl = musicActions.createPlaylist(newName)
    setNewName('')
    setCreating(false)
    if (pl) go(`pl:${pl.id}`)
  }

  const nav = [
    { id: 'browse' as const, label: 'Browse', icon: <Compass size={16} /> },
    { id: 'liked' as const, label: 'Liked songs', icon: <Heart size={16} /> },
    { id: 'queue' as const, label: 'Queue', icon: <ListMusic size={16} /> },
  ]

  return (
    <section className={`mv-shell workspace-shell${topBarHidden ? ' workspace-shell--compact' : ''}`} aria-label="Abstract Music" data-library={showLibrary}>
      <div className="mv-mobile">
        <button type="button" className="workspace-control" aria-expanded={showLibrary} aria-controls={libraryId} onClick={() => setShowLibrary(!showLibrary)}>
          <ListMusic size={17} aria-hidden="true" /> {showLibrary ? 'Back to music' : 'Library'}
        </button>
      </div>
      <aside className="mv-side workspace-rail" id={libraryId} aria-label="Music library">
        <nav className="mv-side__nav" aria-label="Music views">
          {nav.map((n) => (
            <button
              key={n.id}
              type="button"
              className={`mv-nav ${view === n.id && !searching ? 'mv-nav--on' : ''}`}
              aria-current={view === n.id && !searching ? 'page' : undefined}
              onClick={() => go(n.id)}
            >
              {n.icon}
              <span>{n.label}</span>
            </button>
          ))}
        </nav>

        <div className="mv-side__head">
          <span>Playlists</span>
          <button type="button" className="mv-plus" onClick={() => setCreating((v) => !v)} aria-label="New playlist">
            <Plus size={15} />
            <span className="mv-plus__tip">New playlist</span>
          </button>
        </div>

        <div className="mv-side__lists">
          {creating && (
            <form
              className="mv-newpl"
              onSubmit={(e) => {
                e.preventDefault()
                submitPlaylist()
              }}
            >
              <input
                ref={nameRef}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onBlur={() => !newName.trim() && setCreating(false)}
                placeholder="Playlist name"
                maxLength={40}
              />
            </form>
          )}
          {store.playlists.length === 0 && !creating && <div className="mv-side__empty">Your playlists appear here</div>}
          {store.playlists.map((p) => (
            <div
              key={p.id}
              className={`mv-nav mv-nav--pl ${view === `pl:${p.id}` && !searching ? 'mv-nav--on' : ''}`}
              onClick={() => go(`pl:${p.id}`)}
            >
              <ListMusic size={15} />
              <span className="mv-nav__name">{p.name}</span>
              <button
                type="button"
                className="mv-nav__del"
                aria-label={`Delete ${p.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  if (view === `pl:${p.id}`) setView('browse')
                  musicActions.deletePlaylist(p.id)
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>

      </aside>

      <div className="mv-main">
        {topBarHidden && <div className="mv-compact-search"><MusicSearch value={query} onChange={onSearch} /></div>}
        <div className="mv-scroll">
          <h1 className="mv-h1">{heading}</h1>
          {libraryNotice && <p className="mv-note" role="status">{libraryNotice}</p>}

          {showBrowse && featured.length > 0 && (
            <>
              <h2 className="mv-h2">Featured</h2>
              <div className="mv-featured">
                {featured.map((t, i) => (
                  <button
                    key={trackKey(t)}
                    type="button"
                    className="mv-fcard"
                    aria-label={`Play ${t.title}`}
                    disabled={playbackDisabled}
                    onClick={() => musicActions.playList(featured, i)}
                  >
                    <div className="mv-fcard__cover">
                      <TrackArt src={t.artwork} className="mv-fcard__art" />
                      <span className="mv-fcard__play">
                        <Play size={16} fill="currentColor" />
                      </span>
                    </div>
                    <span className="mv-fcard__title">{t.title}</span>
                    <span className="mv-fcard__sub">2026 · {t.artist}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {showBrowse && (
            <>
              <h2 className="mv-h2">
                {MUSIC_GENRES.find((g) => g.key === genre)?.label} <span className="mv-count">{tracks.length}</span>
              </h2>
              <div className="mv-genres">
                {MUSIC_GENRES.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    className={`mv-gpill ${genre === g.key ? 'mv-gpill--on' : ''}`}
                    onClick={() => setGenre(g.key)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {listError && <div className="mv-note">{listError}</div>}
          {listLoading && list.length === 0 && <div className="mv-note" role="status">Loading…</div>}
          {!listLoading && !listError && list.length === 0 && (
            <div className="mv-note">
              {searching ? 'No results' : view === 'liked' ? 'Songs you like appear here' : view === 'queue' ? 'Nothing queued' : 'Nothing here yet'}
            </div>
          )}

          {list.length > 0 && (
            <div className="mv-table" role="table">
              <div className="mv-trow mv-trow--head" role="row">
                <span>#</span>
                <span>Title</span>
                <span className="mv-trow__album">Album</span>
                <span className="mv-trow__time">
                  <Clock size={14} />
                </span>
              </div>
              {list.map((t, i) => {
                const key = trackKey(t)
                const on = key === activeKey
                return (
                  <div
                    key={`${key}-${i}`}
                    className={`mv-trow ${on ? 'mv-trow--on' : ''}`}
                    onDoubleClick={playbackDisabled ? undefined : () => musicActions.playList(list, i)}
                  >
                    <span className="mv-trow__idx">
                      {on && store.playing ? <EqBars /> : <span className="mv-trow__num">{i + 1}</span>}
                      <button
                        type="button"
                        className="mv-trow__playbtn"
                        aria-label={`Play ${t.title}`}
                        disabled={playbackDisabled}
                        onClick={() => musicActions.playList(list, i)}
                      >
                        <Play size={13} fill="currentColor" />
                      </button>
                    </span>
                    <span className="mv-trow__title">
                      <TrackArt src={t.artwork} className="mv-trow__art" />
                      <span className="mv-trow__meta">
                        <b>{t.title}</b>
                        <small>{t.artist}</small>
                      </span>
                    </span>
                    <span className="mv-trow__album">{t.album}</span>
                    <span className="mv-trow__time">
                      <span className="mv-trow__acts">
                        <button
                          type="button"
                          className={likedKeys.has(key) ? 'is-liked' : ''}
                          aria-label="Like"
                          onClick={() => musicActions.toggleLike(t)}
                        >
                          <Heart size={14} fill={likedKeys.has(key) ? 'currentColor' : 'none'} />
                        </button>
                        <button type="button" aria-label="Add to queue" disabled={playbackDisabled} onClick={() => musicActions.addToQueue(t)}>
                          <ListPlus size={14} />
                        </button>
                        {playlist ? (
                          <button
                            type="button"
                            aria-label="Remove from playlist"
                            onClick={() => musicActions.removeTrackFromPlaylist(playlist.id, key)}
                          >
                            <Trash2 size={14} />
                          </button>
                        ) : (
                          store.playlists.length > 0 && (
                            <span className="mv-addwrap" onMouseDown={(e) => e.stopPropagation()}>
                              <button type="button" aria-label="Add to playlist" onClick={() => setMenuFor(menuFor === key ? null : key)}>
                                <Plus size={14} />
                              </button>
                              {menuFor === key && (
                                <div className="mv-addmenu">
                                  {store.playlists.map((p) => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onClick={() => {
                                        musicActions.addTrackToPlaylist(p.id, t)
                                        setMenuFor(null)
                                      }}
                                    >
                                      {p.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </span>
                          )
                        )}
                      </span>
                      <span className="mv-trow__dur">{formatTime(t.duration)}</span>
                    </span>
                  </div>
                )
              })}
            </div>
          )}
          <div className="mv-pad" />
        </div>

        <div className="mv-dockwrap">
          <PlayerDock queueOpen={view === 'queue'} onToggleQueue={() => go(view === 'queue' ? 'browse' : 'queue')} />
        </div>
      </div>
    </section>
  )
}
