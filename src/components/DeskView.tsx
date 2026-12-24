import {
  Clipboard,
  Copy,
  Maximize2,
  Monitor,
  MonitorUp,
  PhoneOff,
  Radio,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getDeviceFingerprint } from '../lib/device-id'
import './DeskView.css'

type DeskMode = 'idle' | 'host' | 'viewer'
type QualityPreset = 'auto' | '720p' | 'low'

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
]

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const deviceId = await getDeviceFingerprint()
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'x-abstract-device': deviceId,
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(err.error || `HTTP ${res.status}`)
  }
  if (res.status === 204) return {} as T
  return (await res.json()) as T
}

export function DeskView({ topBarHidden }: { topBarHidden: boolean }) {
  const [mode, setMode] = useState<DeskMode>('idle')
  const [codeInput, setCodeInput] = useState('')
  const [hostCode, setHostCode] = useState('')
  const [hostName, setHostName] = useState('My Computer')
  const [status, setStatus] = useState('Ready to host or connect')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [muted, setMuted] = useState(false)
  const [quality, setQuality] = useState<QualityPreset>('auto')
  const [remoteEvents, setRemoteEvents] = useState<string[]>([])
  const [iceServers, setIceServers] = useState<RTCIceServer[]>(DEFAULT_ICE_SERVERS)
  const [relayMode, setRelayMode] = useState<'turn+stun' | 'stun'>('stun')
  const [latencyMs, setLatencyMs] = useState<number | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const dcRef = useRef<RTCDataChannel | null>(null)
  const esRef = useRef<EventSource | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const activeCodeRef = useRef('')

  useEffect(() => {
    let alive = true
    const t0 = performance.now()
    void getDeviceFingerprint()
      .then((deviceId) =>
        fetch('/api/desk/ice', {
          credentials: 'same-origin',
          headers: { 'x-abstract-device': deviceId },
        }),
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { iceServers?: RTCIceServer[]; relayMode?: 'turn+stun' | 'stun' } | null) => {
        if (!alive) return
        if (data?.iceServers?.length) setIceServers(data.iceServers)
        if (data?.relayMode) setRelayMode(data.relayMode)
        setLatencyMs(Math.max(1, Math.round(performance.now() - t0)))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (mode === 'idle') return
    const timer = window.setInterval(async () => {
      const pc = pcRef.current
      if (!pc) return
      try {
        const stats = await pc.getStats()
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
            setLatencyMs(Math.round(report.currentRoundTripTime * 1000))
          }
        })
      } catch {}
    }, 1500)
    return () => window.clearInterval(timer)
  }, [mode])

  function cleanup() {
    esRef.current?.close()
    esRef.current = null
    dcRef.current?.close()
    dcRef.current = null
    pcRef.current?.close()
    pcRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    activeCodeRef.current = ''
    setMode('idle')
    setHostCode('')
    setStatus('Disconnected')
  }

  useEffect(() => cleanup, [])

  function logEvent(msg: string) {
    setRemoteEvents((prev) => [msg, ...prev].slice(0, 6))
  }

  async function startHost() {
    setError('')
    try {
      const constraints: DisplayMediaStreamOptions = {
        video:
          quality === 'low'
            ? { width: { ideal: 1024 }, height: { ideal: 640 }, frameRate: { ideal: 20 } }
            : quality === '720p'
              ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
              : { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
        audio: true,
      }
      const stream = await navigator.mediaDevices.getDisplayMedia(constraints)
      streamRef.current = stream
      stream.getVideoTracks()[0]?.addEventListener('ended', cleanup)

      const created = await postJson<{ code: string; formattedCode: string; token: string }>('/api/desk/session', {
        hostName,
      })
      activeCodeRef.current = created.code
      setHostCode(created.formattedCode)
      setMode('host')
      setStatus('Waiting for viewer to enter pairing code…')

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.muted = true
      }

      const es = new EventSource(`/api/desk/events?code=${created.code}&role=host&token=${encodeURIComponent(created.token)}`)
      esRef.current = es
      es.onmessage = async (ev) => {
        const msg = JSON.parse(ev.data) as { type: string; payload?: unknown }
        if (msg.type === 'viewer-joined') {
          setStatus('Viewer joined — negotiating WebRTC…')
          pcRef.current?.close()
          const pc = new RTCPeerConnection({ iceServers })
          pcRef.current = pc
          stream.getTracks().forEach((t) => pc.addTrack(t, stream))

          const dc = pc.createDataChannel('desk-input', { ordered: true })
          dcRef.current = dc
          dc.onmessage = (e) => {
            try {
              const evt = JSON.parse(String(e.data)) as { kind?: string; key?: string; text?: string }
              if (evt.kind === 'clipboard' && evt.text) {
                void navigator.clipboard?.writeText(evt.text).catch(() => {})
                logEvent(`Clipboard synced (${evt.text.length} chars)`)
              } else if (evt.kind === 'click') {
                logEvent('Remote click received')
              } else if (evt.kind === 'key' && evt.key) {
                logEvent(`Remote key: ${evt.key}`)
              }
            } catch {}
          }

          pc.onicecandidate = (ice) => {
            if (ice.candidate) {
              void postJson('/api/desk/signal', {
                code: created.code,
                from: 'host',
                token: created.token,
                type: 'ice',
                payload: ice.candidate,
              })
            }
          }
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') setStatus('Live — Peer-to-peer WebRTC connected')
            else if (pc.connectionState === 'disconnected') setStatus('Viewer disconnected — waiting for reconnect…')
          }

          const offer = await pc.createOffer()
          await pc.setLocalDescription(offer)
          await postJson('/api/desk/signal', {
            code: created.code,
            from: 'host',
            token: created.token,
            type: 'offer',
            payload: offer,
          })
        } else if (msg.type === 'answer' && pcRef.current && msg.payload) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit))
        } else if (msg.type === 'ice' && pcRef.current && msg.payload) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.payload as RTCIceCandidateInit)).catch(() => {})
        } else if (msg.type === 'peer-left') {
          setStatus('Viewer left — still hosting')
        }
      }
    } catch (e) {
      cleanup()
      setError(e instanceof Error ? e.message : 'Could not start screen sharing')
    }
  }

  async function startViewer(e: React.FormEvent) {
    e.preventDefault()
    const clean = codeInput.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean.length !== 6) {
      setError('Enter a 6-character pairing code (e.g. AB4-9KX)')
      return
    }
    setError('')
    try {
      const joined = await postJson<{ code: string; hostName: string; token: string }>('/api/desk/join', { code: clean })
      activeCodeRef.current = joined.code
      setMode('viewer')
      setStatus(`Connecting to ${joined.hostName}…`)

      const pc = new RTCPeerConnection({ iceServers })
      pcRef.current = pc

      pc.ontrack = (ev) => {
        if (videoRef.current && ev.streams[0]) {
          videoRef.current.srcObject = ev.streams[0]
        }
      }
      pc.ondatachannel = (ev) => {
        dcRef.current = ev.channel
      }
      pc.onicecandidate = (ice) => {
        if (ice.candidate) {
          void postJson('/api/desk/signal', {
            code: joined.code,
            from: 'viewer',
            token: joined.token,
            type: 'ice',
            payload: ice.candidate,
          })
        }
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') setStatus(`Connected to ${joined.hostName} (P2P WebRTC)`)
        else if (pc.connectionState === 'failed') setError('WebRTC connection failed (NAT/firewall blocked P2P)')
      }

      const es = new EventSource(`/api/desk/events?code=${joined.code}&role=viewer&token=${encodeURIComponent(joined.token)}`)
      esRef.current = es
      es.onmessage = async (ev) => {
        const msg = JSON.parse(ev.data) as { type: string; payload?: unknown }
        if (msg.type === 'offer' && msg.payload) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit))
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          await postJson('/api/desk/signal', {
            code: joined.code,
            from: 'viewer',
            token: joined.token,
            type: 'answer',
            payload: answer,
          })
        } else if (msg.type === 'ice' && msg.payload) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.payload as RTCIceCandidateInit)).catch(() => {})
        } else if (msg.type === 'peer-left') {
          setStatus('Host ended the session')
        }
      }
    } catch (err) {
      cleanup()
      setError(err instanceof Error ? err.message : 'Could not join remote desk')
    }
  }

  function sendInput(payload: Record<string, unknown>) {
    if (dcRef.current?.readyState === 'open') {
      dcRef.current.send(JSON.stringify(payload))
    }
  }

  async function syncClipboard() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) sendInput({ kind: 'clipboard', text })
    } catch {}
  }

  return (
    <section className={`workspace-shell desk-view${topBarHidden ? ' workspace-shell--compact' : ''}`} aria-label="Abstract Remote Desk">
      <div className="desk-shell">
        <header className="desk-header">
          <div className="desk-title">
            <Monitor size={18} />
            <div>
              <h1>Abstract Desk</h1>
              <span>Peer-to-peer WebRTC remote desktop in your browser</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="desk-status" title="Cloudflare WebRTC Relay">
              <span>CF Relay: {relayMode === 'turn+stun' ? 'TURN' : 'STUN'}</span>
              {latencyMs !== null && <strong style={{ color: '#4ade80' }}>{latencyMs}ms</strong>}
            </div>
            <div className="desk-status">
              <Radio size={14} className={mode !== 'idle' ? 'desk-pulse' : ''} />
              <span>{status}</span>
            </div>
          </div>
        </header>

        {error && <div className="desk-error" role="alert">{error}</div>}

        {mode === 'idle' ? (
          <div className="desk-bento">
            <div className="desk-card">
              <div className="desk-card__icon"><MonitorUp size={20} /></div>
              <h2>Host this Computer</h2>
              <p>Share your screen and audio directly over encrypted peer-to-peer WebRTC with a 6-character pairing code.</p>
              <label className="desk-label">
                <span>Device name</span>
                <input
                  className="desk-input"
                  value={hostName}
                  maxLength={40}
                  onChange={(e) => setHostName(e.target.value)}
                  placeholder="My Computer"
                />
              </label>
              <label className="desk-label">
                <span>Stream quality</span>
                <select className="desk-input" value={quality} onChange={(e) => setQuality(e.target.value as QualityPreset)}>
                  <option value="auto">Auto (1080p · 60fps)</option>
                  <option value="720p">Balanced (720p · 30fps)</option>
                  <option value="low">Chromebook Low Bandwidth (640p · 20fps)</option>
                </select>
              </label>
              <button type="button" className="desk-btn desk-btn--accent" onClick={startHost}>
                <MonitorUp size={16} /> Start Hosting
              </button>
            </div>

            <form className="desk-card" onSubmit={startViewer}>
              <div className="desk-card__icon"><Monitor size={20} /></div>
              <h2>Connect to a Computer</h2>
              <p>Enter the 6-character pairing code shown on your host computer to open a live remote session.</p>
              <label className="desk-label">
                <span>Pairing code</span>
                <input
                  className="desk-input desk-input--code"
                  value={codeInput}
                  maxLength={7}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="AB4-9KX"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <button type="submit" className="desk-btn desk-btn--accent">
                <Monitor size={16} /> Connect
              </button>
            </form>
          </div>
        ) : (
          <div className="desk-session">
            <div className="desk-toolbar">
              {mode === 'host' && (
                <div className="desk-code-pill">
                  <span>Pairing code:</span>
                  <strong>{hostCode}</strong>
                  <button
                    type="button"
                    className="desk-icon-btn"
                    onClick={() => {
                      void navigator.clipboard?.writeText(hostCode)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1200)
                    }}
                    title="Copy pairing code"
                  >
                    <Copy size={14} /> {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
              <div className="desk-toolbar__actions">
                {mode === 'viewer' && (
                  <>
                    <button type="button" className="desk-icon-btn" onClick={() => setMuted((m) => !m)} title="Toggle audio">
                      {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <button type="button" className="desk-icon-btn" onClick={syncClipboard} title="Send clipboard to host">
                      <Clipboard size={15} /> Sync Clipboard
                    </button>
                    <button
                      type="button"
                      className="desk-icon-btn"
                      onClick={() => stageRef.current?.requestFullscreen?.()}
                      title="Fullscreen"
                    >
                      <Maximize2 size={15} />
                    </button>
                  </>
                )}
                <button type="button" className="desk-icon-btn desk-icon-btn--danger" onClick={cleanup}>
                  <PhoneOff size={15} /> Disconnect
                </button>
              </div>
            </div>

            <div
              ref={stageRef}
              className="desk-stage"
              tabIndex={0}
              onKeyDown={(e) => mode === 'viewer' && sendInput({ kind: 'key', key: e.key })}
              onClick={(e) => {
                if (mode !== 'viewer') return
                const rect = e.currentTarget.getBoundingClientRect()
                sendInput({
                  kind: 'click',
                  x: (e.clientX - rect.left) / rect.width,
                  y: (e.clientY - rect.top) / rect.height,
                })
              }}
            >
              <video ref={videoRef} autoPlay playsInline muted={mode === 'host' || muted} />
            </div>

            {mode === 'host' && remoteEvents.length > 0 && (
              <div className="desk-log">
                {remoteEvents.map((ev, i) => <span key={i}>{ev}</span>)}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
