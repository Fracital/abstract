import { useCallback, useEffect, useRef, useState } from 'react'
import './luna.css'

type LunaGame = {
  package_name?: string
  pkg?: string
  package?: string
  id?: string
  title?: string
  name?: string
  icon_url?: string
  icon?: string
  desc?: string
  description?: string
}

type LunaStream = {
  type?: string
  sid?: string
  coordinatorHost?: string
  coordinatorTunnel?: string
  webPath?: string
  androidId?: string
  androidInstanceId?: string
}

type LunaSession = {
  id: string
  game: string
  status: 'connecting' | 'queued' | 'ready' | 'error' | 'ended'
  playerUrl?: string | null
  stream?: LunaStream | null
  queuePosition?: number | null
  error?: string | null
}

const LUNA_ORIGIN = 'https://luna.loan'
const POLL_MS = 2_000

const gamePkg = (g: LunaGame) => g.package_name || g.pkg || g.package || g.id || ''
const gameTitle = (g: LunaGame) => g.title || g.name || gamePkg(g)
const gameIcon = (g: LunaGame) => g.icon_url || g.icon || ''

function buildStreamUrl(session: LunaSession): string | null {
  if (session.status !== 'ready') return null
  if (session.stream?.sid) {
    const q = new URLSearchParams({
      layout: '0',
      game: session.game || '',
      sid: session.stream.sid,
    })
    return `${LUNA_ORIGIN}/run-site/?${q.toString()}`
  }
  if (session.playerUrl) {
    return session.playerUrl.startsWith('http') ? session.playerUrl : `${LUNA_ORIGIN}${session.playerUrl}`
  }
  return null
}

function Luna() {
  const [query, setQuery] = useState('')
  const [resolution, setResolution] = useState('1280x720')
  const [quality, setQuality] = useState('auto')
  const [games, setGames] = useState<LunaGame[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [session, setSession] = useState<LunaSession | null>(null)
  const [activeGame, setActiveGame] = useState<{ title: string; icon: string } | null>(null)
  const [starting, setStarting] = useState(false)
  const sessionRef = useRef<LunaSession | null>(null)
  const playerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  // Fetch game catalog with debounced search
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError('')
      const url = query.trim()
        ? `/api/luna/games?q=${encodeURIComponent(query.trim())}`
        : '/api/luna/games'
      fetch(url, { signal: controller.signal })
        .then(async (res) => {
          const data = await res.json().catch(() => null)
          if (!res.ok) throw new Error(data?.error || `Failed to load games (${res.status})`)
          const list = Array.isArray(data) ? data : Array.isArray(data?.games) ? data.games : []
          setGames(list)
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return
          setError(reason instanceof Error ? reason.message : 'Failed to load cloud games')
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, query ? 250 : 0)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  const endSession = useCallback((id?: string) => {
    const targetId = id ?? sessionRef.current?.id
    setSession(null)
    setActiveGame(null)
    if (!targetId) return
    void fetch(`/api/luna/sessions/${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      keepalive: true,
    }).catch(() => {})
  }, [])

  // Release slot on unmount or tab close
  useEffect(() => {
    const onUnload = () => {
      const id = sessionRef.current?.id
      if (!id) return
      void fetch(`/api/luna/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        keepalive: true,
      }).catch(() => {})
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      onUnload()
    }
  }, [])

  // Poll session every 2s until ready / error / ended
  useEffect(() => {
    if (!session || session.status === 'ready' || session.status === 'error' || session.status === 'ended') {
      return
    }
    let alive = true
    const timer = window.setInterval(() => {
      fetch(`/api/luna/sessions/${encodeURIComponent(session.id)}`)
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as LunaSession | { error?: string } | null
          if (!alive) return
          if (!res.ok || !data || !('status' in data)) {
            setSession((cur) => (cur ? { ...cur, status: 'error', error: (data as { error?: string } | null)?.error || 'Session polling failed' } : cur))
            return
          }
          setSession(data)
        })
        .catch(() => {})
    }, POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [session])

  const startGame = async (game: LunaGame) => {
    const pkg = gamePkg(game)
    if (!pkg || starting) return
    setStarting(true)
    setError('')
    setActiveGame({ title: gameTitle(game), icon: gameIcon(game) })
    try {
      const res = await fetch('/api/luna/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          game: pkg,
          settings: { resolution, quality },
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.id) {
        throw new Error(data?.error || `Could not start session (${res.status})`)
      }
      setSession(data as LunaSession)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Could not start cloud session')
      setActiveGame(null)
    } finally {
      setStarting(false)
    }
  }

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void playerRef.current?.requestFullscreen()
  }

  if (session) {
    const iframeSrc = buildStreamUrl(session)
    const isError = session.status === 'error' || session.status === 'ended'
    const isReady = Boolean(iframeSrc)
    const resLabel = resolution === '1920x1080' ? '1080p' : resolution === '854x480' ? '480p' : '720p'

    return (
      <main className="luna luna--playing">
        <div className="luna__player" ref={playerRef}>
          <div className={`luna__hud${!isReady ? ' luna__hud--visible' : ''}`}>
            <span
              className={`luna__dot${isError ? ' luna__dot--error' : !isReady ? ' luna__dot--connecting' : ''}`}
              aria-hidden="true"
            />
            <span className="luna__hud-title">{activeGame?.title || session.game}</span>
            <span className="luna__hud-meta">{resLabel} · {quality}</span>
            {isReady && (
              <button type="button" className="luna__hud-btn" onClick={toggleFullscreen}>
                Fullscreen
              </button>
            )}
            <button
              type="button"
              className="luna__hud-btn luna__hud-btn--exit"
              onClick={() => endSession(session.id)}
            >
              Exit
            </button>
          </div>

          <div className="luna__stage">
            {iframeSrc ? (
              <iframe
                className="luna__iframe"
                src={iframeSrc}
                title={activeGame?.title || session.game}
                allow="fullscreen; autoplay; gamepad; pointer-lock; clipboard-read; clipboard-write"
                allowFullScreen
              />
            ) : isError ? (
              <div className="luna__status">
                {activeGame?.icon && <img className="luna__status-icon" src={activeGame.icon} alt="" />}
                <p className="luna__status-text">
                  {session.error || (session.status === 'ended' ? 'Session ended.' : 'Stream failed to start.')}
                </p>
                <button type="button" className="luna__hud-btn" onClick={() => endSession(session.id)}>
                  Back to catalog
                </button>
              </div>
            ) : (
              <div className="luna__status">
                {activeGame?.icon && <img className="luna__status-icon" src={activeGame.icon} alt="" />}
                <div className="luna__spinner" />
                <p className="luna__status-text">
                  {session.status === 'queued'
                    ? `In queue${session.queuePosition != null ? ` (#${session.queuePosition})` : ''}…`
                    : 'Connecting to cloud stream…'}
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="luna">
      <header className="luna__header">
        <h1 className="luna__title">Cloud Games</h1>
        <div className="luna__controls">
          <input
            className="luna__search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search cloud games…"
            aria-label="Search cloud games"
          />
          <select
            className="luna__select"
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
            aria-label="Resolution"
          >
            <option value="1280x720">720p</option>
            <option value="1920x1080">1080p</option>
            <option value="854x480">480p</option>
          </select>
          <select
            className="luna__select"
            value={quality}
            onChange={(event) => setQuality(event.target.value)}
            aria-label="Quality"
          >
            <option value="auto">Auto</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
      </header>

      {error && <div className="luna__banner luna__banner--error" role="alert">{error}</div>}
      {loading && !games.length && <div className="luna__banner">Loading cloud game catalog…</div>}
      {!loading && !error && !games.length && <div className="luna__banner">No games found.</div>}

      <div className="luna__grid">
        {games.map((game) => {
          const pkg = gamePkg(game)
          const title = gameTitle(game)
          const icon = gameIcon(game)
          return (
            <article key={pkg || title} className="luna__card">
              {icon && <img className="luna__icon" src={icon} alt="" loading="lazy" />}
              <h2 className="luna__card-title" title={title}>{title}</h2>
              <button
                type="button"
                className="luna__play"
                disabled={starting || !pkg}
                onClick={() => void startGame(game)}
              >
                {starting ? 'Starting…' : 'Play'}
              </button>
            </article>
          )
        })}
      </div>
    </main>
  )
}

export default Luna
