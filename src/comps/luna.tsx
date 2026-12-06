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
  coordinator_host?: string
  coordinatorTunnel?: string
  coordinator_tunnel?: string
  webPath?: string
  androidId?: string
  android_id?: string
  androidInstanceId?: string
  android_instance_id?: string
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

type SignalMsg = {
  type?: string
  sdp?: string
  label?: number
  id?: string
  candidate?: string
}

const POLL_MS = 2_000

const gamePkg = (g: LunaGame) => g.package_name || g.pkg || g.package || g.id || ''
const gameTitle = (g: LunaGame) => g.title || g.name || gamePkg(g)
const gameIcon = (g: LunaGame) => g.icon_url || g.icon || ''

function signalingWsUrl(stream: LunaStream): string | null {
  const host = (
    stream.coordinatorTunnel ||
    stream.coordinator_tunnel ||
    stream.coordinatorHost ||
    stream.coordinator_host ||
    ''
  ).trim()
  if (!host) return null
  try {
    const normalized = /^https?:\/\//i.test(host) ? host : `https://${host}`
    const parsed = new URL(normalized)
    const proto = parsed.protocol === 'http:' ? 'ws:' : 'wss:'
    return `${proto}//${parsed.host}/client/socket.io/?EIO=4&transport=websocket`
  } catch {
    return null
  }
}

const streamAndroidId = (s?: LunaStream | null) => s?.androidId || s?.android_id || ''
const streamInstanceId = (s?: LunaStream | null) => s?.androidInstanceId || s?.android_instance_id || ''
const hasReadyStream = (s?: LunaSession | null) =>
  Boolean(s && s.status === 'ready' && s.stream && signalingWsUrl(s.stream) && streamAndroidId(s.stream) && streamInstanceId(s.stream))

function DirectWebRtcStage({
  session,
  resolution,
  activeGame,
  onEnd,
}: {
  session: LunaSession
  resolution: string
  activeGame: { title: string; icon: string } | null
  onEnd: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const dcRef = useRef<RTCDataChannel | null>(null)
  const pointerDownRef = useRef(false)
  const [stageState, setStageState] = useState<'connecting' | 'live' | 'error'>('connecting')
  const [stageError, setStageError] = useState('')

  const [streamW, streamH] = resolution.split('x').map((n) => Number(n) || 720)

  const sendDc = useCallback((msg: string) => {
    const dc = dcRef.current
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(msg)
      } catch {}
    }
  }, [])

  const toStreamCoords = useCallback(
    (clientX: number, clientY: number) => {
      const video = videoRef.current
      if (!video) return null
      const rect = video.getBoundingClientRect()
      if (!rect.width || !rect.height) return null
      const vw = video.videoWidth || streamW
      const vh = video.videoHeight || streamH
      const x = Math.max(0, Math.min(vw, Math.round(((clientX - rect.left) / rect.width) * vw)))
      const y = Math.max(0, Math.min(vh, Math.round(((clientY - rect.top) / rect.height) * vh)))
      return { x, y }
    },
    [streamW, streamH],
  )

  useEffect(() => {
    const stream = session.stream
    const wsUrl = stream ? signalingWsUrl(stream) : null
    const androidId = streamAndroidId(stream)
    const instanceId = streamInstanceId(stream)
    if (!stream || !wsUrl || !androidId || !instanceId) {
      setStageState('error')
      setStageError(`Missing WebRTC stream coordinates (${JSON.stringify(stream ?? null)}).`)
      return
    }

    let closed = false
    const pendingCandidates: RTCIceCandidateInit[] = []

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    })

    const dc = pc.createDataChannel('config', { ordered: true })
    dcRef.current = dc

    const mediaStream = new MediaStream()
    pc.ontrack = (event) => {
      if (closed) return
      mediaStream.addTrack(event.track)
      const video = videoRef.current
      if (video) {
        if (video.srcObject !== mediaStream) video.srcObject = mediaStream
        void video.play().catch(() => {})
      }
      if (event.track.kind === 'video') setStageState('live')
    }

    pc.onconnectionstatechange = () => {
      if (closed) return
      if (pc.connectionState === 'connected') setStageState('live')
      else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        setStageState('error')
        setStageError('Cloud stream disconnected.')
      }
    }

    const ws = new WebSocket(wsUrl)

    const emit = (eventName: string, payload: unknown) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(`42${JSON.stringify([eventName, payload])}`)
      }
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate) return
      emit('msg', {
        type: 'candidate',
        label: event.candidate.sdpMLineIndex,
        id: event.candidate.sdpMid,
        candidate: event.candidate.candidate,
      })
    }

    const flushCandidates = async () => {
      while (pendingCandidates.length) {
        const next = pendingCandidates.shift()
        if (next) await pc.addIceCandidate(next).catch(() => {})
      }
    }

    ws.onmessage = async (event) => {
      if (closed || typeof event.data !== 'string') return
      const raw = event.data
      if (raw.startsWith('0')) {
        ws.send('40')
        return
      }
      if (raw === '2') {
        ws.send('3')
        return
      }
      if (raw.startsWith('40')) {
        emit('client_register', {
          screenRes: resolution,
          game: session.game,
          userId: androidId,
          slotId: `${androidId}@${session.game}`,
          instanceId,
        })
        return
      }
      if (raw.startsWith('42')) {
        try {
          const parsed = JSON.parse(raw.slice(2)) as [string, SignalMsg]
          const [name, msg] = parsed
          if (name !== 'msg' || !msg) return
          if (msg.type === 'offer' && msg.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: msg.sdp }))
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            emit('msg', { type: 'answer', sdp: answer.sdp })
            await flushCandidates()
          } else if (msg.type === 'answer' && msg.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: msg.sdp }))
            await flushCandidates()
          } else if (msg.type === 'candidate' && msg.candidate) {
            const candidate: RTCIceCandidateInit = {
              sdpMLineIndex: msg.label ?? 0,
              candidate: msg.candidate,
            }
            if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {})
            else pendingCandidates.push(candidate)
          }
        } catch {}
      }
    }

    ws.onerror = () => {
      if (!closed) {
        setStageState('error')
        setStageError('Could not connect to cloud signaling server.')
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return
      sendDc(`touch>KeyDownCmd:${e.key}`)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return
      sendDc(`touch>KeyUpCmd:${e.key}`)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)

    return () => {
      closed = true
      dcRef.current = null
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      try { ws.close() } catch {}
      try { dc.close() } catch {}
      try { pc.close() } catch {}
    }
  }, [session.game, session.stream, resolution, sendDc])

  return (
    <div className="luna__stage">
      <video
        ref={videoRef}
        className="luna__iframe"
        autoPlay
        playsInline
        style={{ display: stageState === 'live' ? 'block' : 'none', objectFit: 'contain', touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pointerDownRef.current = true
          const video = videoRef.current
          if (video?.paused) void video.play().catch(() => {})
          const coords = toStreamCoords(e.clientX, e.clientY)
          if (coords) sendDc(`touch>Touch start:1,${coords.x},${coords.y}`)
        }}
        onPointerMove={(e) => {
          if (!pointerDownRef.current) return
          const coords = toStreamCoords(e.clientX, e.clientY)
          if (coords) sendDc(`touch>Touch move:1,${coords.x},${coords.y}`)
        }}
        onPointerUp={(e) => {
          if (!pointerDownRef.current) return
          pointerDownRef.current = false
          const coords = toStreamCoords(e.clientX, e.clientY)
          if (coords) sendDc(`touch>Touch end:1,${coords.x},${coords.y}`)
        }}
      />

      {stageState !== 'live' && (
        <div className="luna__status">
          {activeGame?.icon && <img className="luna__status-icon" src={activeGame.icon} alt="" />}
          {stageState === 'connecting' ? (
            <>
              <div className="luna__spinner" />
              <p className="luna__status-text">Establishing WebRTC video stream…</p>
            </>
          ) : (
            <>
              <p className="luna__status-text">{stageError || 'Stream connection failed.'}</p>
              <button type="button" className="luna__hud-btn" onClick={onEnd}>
                Back to catalog
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Luna() {
  const [query, setQuery] = useState('')
  const [resolution, setResolution] = useState('1280x720')
  const [quality, setQuality] = useState('auto')
  const [games, setGames] = useState<LunaGame[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [session, setSession] = useState<LunaSession | null>(null)
  const [activeGame, setActiveGame] = useState<{ pkg: string; title: string; icon: string } | null>(null)
  const [starting, setStarting] = useState(false)
  const retriesRef = useRef(0)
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

  // Poll session every 2s until stream coordinates are ready / error / ended
  useEffect(() => {
    if (!session || hasReadyStream(session) || session.status === 'error' || session.status === 'ended') {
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
          // Luna occasionally returns status:"ready" with empty stream coordinates when a slot fails to allocate.
          if (data.status === 'ready' && !hasReadyStream(data)) {
            void fetch(`/api/luna/sessions/${encodeURIComponent(data.id)}`, { method: 'DELETE', keepalive: true }).catch(() => {})
            if (retriesRef.current < 2 && activeGame?.pkg) {
              retriesRef.current += 1
              const retryRes = await fetch('/api/luna/sessions', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ game: activeGame.pkg, settings: { resolution, quality } }),
              })
              const retryData = await retryRes.json().catch(() => null)
              if (alive && retryRes.ok && retryData?.id) {
                setSession(retryData as LunaSession)
                return
              }
            }
            setSession({ ...data, status: 'error', error: 'Cloud slot returned empty stream coordinates. Please try again.' })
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
  }, [session, activeGame, resolution, quality])

  const startGame = async (game: LunaGame) => {
    const pkg = gamePkg(game)
    if (!pkg || starting) return
    setStarting(true)
    setError('')
    retriesRef.current = 0
    setActiveGame({ pkg, title: gameTitle(game), icon: gameIcon(game) })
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
    const isError = session.status === 'error' || session.status === 'ended'
    const isReady = hasReadyStream(session)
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

          {isReady ? (
            <DirectWebRtcStage
              session={session}
              resolution={resolution}
              activeGame={activeGame}
              onEnd={() => endSession(session.id)}
            />
          ) : (
            <div className="luna__stage">
              {isError ? (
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
                      : 'Starting cloud instance (5–30s)…'}
                  </p>
                </div>
              )}
            </div>
          )}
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
