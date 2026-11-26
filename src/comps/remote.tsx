import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeft, ArrowRight, Check, ChevronRight, Download, Eye, EyeOff, Keyboard, Laptop, Maximize2, Minimize2, Monitor, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Terminal, Trash2, X } from 'lucide-react'
import './remote.css'
import { RemoteWisp, type WispDescription } from './remote/wisp'

// Signaling endpoint — same-origin so the viewer reaches it with the page's own
// session (incl. Cloudflare Access). The native host uses the open apex path;
// both front the same signaling service. Override with ?signal= for local tests.
const DEFAULT_SIGNAL =
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/rd-signal`

// Keep in sync with internal/host/keymap.go CanonicalKeys.
const CANON = ['KeyA','KeyB','KeyC','KeyD','KeyE','KeyF','KeyG','KeyH','KeyI','KeyJ','KeyK','KeyL','KeyM','KeyN','KeyO','KeyP','KeyQ','KeyR','KeyS','KeyT','KeyU','KeyV','KeyW','KeyX','KeyY','KeyZ','Digit0','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9','Enter','Space','Backspace','Tab','Escape','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','ShiftLeft','ShiftRight','ControlLeft','ControlRight','AltLeft','AltRight','MetaLeft','MetaRight','CapsLock','Minus','Equal','BracketLeft','BracketRight','Backslash','Semicolon','Quote','Backquote','Comma','Period','Slash','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12']
const keyIndex: Record<string, number> = Object.fromEntries(CANON.map((k, i) => [k, i]))

// control sub-types (match internal/host/protocol.go)
const CTRL_QUALITY = 1
const CTRL_FPS = 2

type Hud = { fps: number; rtt: number | null; dec: number; bps: number; e2e: number | null; path: string }
const ZERO_HUD: Hud = { fps: 0, rtt: null, dec: 0, bps: 0, e2e: null, path: '–' }

type Pc = { id: string; name: string; room: string; code: string; lastUsed: number }
type Fit = 'fit' | 'actual' | 'stretch'
type CursorMode = 'crosshair' | 'dot' | 'hidden'
type Settings = { quality: number; fps: number; fit: Fit; cursor: CursorMode; hud: boolean }
const DEFAULT_SETTINGS: Settings = { quality: 70, fps: 60, fit: 'fit', cursor: 'crosshair', hud: true }

const qp = (name: string) => new URL(window.location.href).searchParams.get(name) ?? ''
const load = <T,>(k: string, fallback: T): T => {
  try { const v = localStorage.getItem(k); return v ? { ...fallback, ...JSON.parse(v) } : fallback } catch (error) { console.warn('Could not read desktop preferences:', error); return fallback }
}
const loadPcs = (): Pc[] => { try { return JSON.parse(localStorage.getItem('rd-pcs') || '[]') } catch (error) { console.warn('Could not read saved computers:', error); return [] } }
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (error) { console.warn('Could not save desktop preferences:', error) } }

export default function Remote() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const inputRef = useRef<RTCDataChannel | null>(null)
  const wispRef = useRef<RemoteWisp | null>(null)
  const routeRef = useRef<'direct' | 'wisp'>('direct')
  const cleanupRef = useRef<(() => void) | null>(null)
  const [settings, setSettings] = useState<Settings>(() => load('rd-settings', DEFAULT_SETTINGS))
  const settingsRef = useRef<Settings>(settings)

  const [pcs, setPcs] = useState<Pc[]>(loadPcs)
  const [step, setStep] = useState(0) // 0 download · 1 pair · 2 start
  const [room, setRoom] = useState(() => qp('room'))
  const [code, setCode] = useState(() => qp('code'))
  const [name, setName] = useState('')
  const [status, setStatus] = useState('idle')
  const [connected, setConnected] = useState(false)
  const [hud, setHud] = useState<Hud>(ZERO_HUD)
  const [showSettings, setShowSettings] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [hasFrame, setHasFrame] = useState(false)
  const [showCode, setShowCode] = useState(false)

  useEffect(() => { settingsRef.current = settings; save('rd-settings', settings) }, [settings])

  const sendControl = useCallback((sub: number, value: number) => {
    const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 5); d.setUint8(1, sub); d.setUint32(2, value)
    const ch = inputRef.current
    if (routeRef.current === 'wisp') wispRef.current?.sendInput(new Uint8Array(d.buffer))
    else if (ch && ch.readyState === 'open') ch.send(d.buffer)
  }, [])

  const disconnect = useCallback(() => {
    const close = cleanupRef.current
    cleanupRef.current = null
    close?.()
    inputRef.current = null
    wispRef.current = null
    routeRef.current = 'direct'
    if (document.fullscreenElement === stageRef.current) {
      void document.exitFullscreen().catch((error) => console.warn('Could not exit fullscreen:', error))
    }
    setConnected(false); setHud(ZERO_HUD); setStatus('idle'); setError(''); setNotice(''); setHasFrame(false)
  }, [])

  const rememberPc = useCallback((r: string, c: string, nm: string) => {
    setPcs((prev) => {
      const id = `${r}:${c}`
      const next = [{ id, name: nm || r, room: r, code: c, lastUsed: Date.now() }, ...prev.filter((p) => p.id !== id)].slice(0, 12)
      save('rd-pcs', next)
      return next
    })
  }, [])

  const connect = useCallback((r: string, c: string) => {
    const canvas = canvasRef.current
    if (!canvas || !r.trim() || !c.trim()) { setError('Enter the room and code shown in the desktop app.'); return }
    const preferRelay = qp('transport') === 'wisp'
    if (preferRelay && typeof WebTransport === 'undefined') { setError('This browser does not support WebTransport. Use direct WebRTC instead.'); return }
    disconnect()
    const signal = qp('signal') || DEFAULT_SIGNAL
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
    if (!ctx) { setError('This browser could not create the desktop display.'); return }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const ws = new WebSocket(signal)
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    setStatus('Connecting'); setConnected(true)
    let disposed = false, decodeWarning = false, receivedFrame = false
    let relay: RemoteWisp | undefined
    let relayActive = false
    let relayRtt: number | null = null
    let relayRttAt = 0
    let relayBytes = 0
    let wired = false
    const fail = (message: string) => {
      if (disposed) return
      setError(message); setStatus('Disconnected'); setHud(ZERO_HUD)
      closeSession()
    }

    let cur = { id: 0, chunks: [] as (Uint8Array | undefined)[], got: 0, total: 0 }
    const S = { frames: 0, decSum: 0, decN: 0 }
    const onVideoBytes = (bytes: Uint8Array) => {
      if (disposed || bytes.byteLength < 8) return
      const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const id = b.getUint32(0), total = b.getUint16(4), index = b.getUint16(6)
      if (!total || index >= total || total > 4096) { fail('The host sent an invalid video frame. Reconnect with the latest desktop app.'); return }
      const payload = bytes.subarray(8)
      if (!cur.total || id !== cur.id) { if (id < cur.id) return; cur = { id, chunks: new Array(total), got: 0, total } }
      if (total !== cur.total) { fail('The host sent inconsistent video chunks. Reconnect with the latest desktop app.'); return }
      if (cur.got === cur.total) return
      if (!cur.chunks[index]) { cur.chunks[index] = payload; cur.got++ }
      if (cur.got === cur.total) void draw(cur.chunks as Uint8Array[])
    }
    const onVideo = (ev: MessageEvent) => {
      if (ev.data instanceof ArrayBuffer) onVideoBytes(new Uint8Array(ev.data))
    }
    let decoding = false
    let pendingFrame: Uint8Array[] | undefined
    const draw = async (chunks: Uint8Array[]) => {
      pendingFrame = chunks
      if (decoding) return
      decoding = true
      try {
        while (pendingFrame && !disposed) {
          const blob = new Blob(pendingFrame as BlobPart[], { type: 'image/jpeg' })
          pendingFrame = undefined
          const t0 = performance.now()
          let bmp: ImageBitmap
          try { bmp = await createImageBitmap(blob) } catch (error) { if (!decodeWarning) { console.warn('Could not decode desktop frame:', error); decodeWarning = true }; continue }
          if (disposed) { bmp.close(); return }
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height }
          ctx.drawImage(bmp, 0, 0); bmp.close()
          S.decSum += performance.now() - t0; S.decN++; S.frames++
          if (!receivedFrame) { receivedFrame = true; setHasFrame(true) }
        }
      } finally { decoding = false }
    }

    const norm = (e: MouseEvent): [number, number] => {
      const rr = canvas.getBoundingClientRect()
      const x = Math.max(0, Math.min(65535, Math.round(((e.clientX - rr.left) / rr.width) * 65535)))
      const y = Math.max(0, Math.min(65535, Math.round(((e.clientY - rr.top) / rr.height) * 65535)))
      return [x, y]
    }
    const send = (buf: ArrayBuffer) => {
      const ch = inputRef.current
      if (routeRef.current === 'wisp') wispRef.current?.sendInput(new Uint8Array(buf))
      else if (ch && ch.readyState === 'open') ch.send(buf)
    }
    const onMove = (e: MouseEvent) => { const [x, y] = norm(e); const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 1); d.setUint16(1, x); d.setUint16(3, y); send(d.buffer) }
    const onBtn = (e: MouseEvent) => { canvas.focus(); const [x, y] = norm(e); const d = new DataView(new ArrayBuffer(7)); d.setUint8(0, 2); d.setUint8(1, e.button); d.setUint8(2, e.type === 'mousedown' ? 1 : 0); d.setUint16(3, x); d.setUint16(5, y); send(d.buffer); e.preventDefault() }
    const onCtx = (e: Event) => e.preventDefault()
    const onWheel = (e: WheelEvent) => { const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 3); d.setInt16(1, -Math.sign(e.deltaX)); d.setInt16(3, -Math.sign(e.deltaY)); send(d.buffer); e.preventDefault() }
    const onKey = (e: KeyboardEvent) => { const i = keyIndex[e.code]; if (i === undefined) return; const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, e.type === 'keydown' ? 1 : 0); d.setUint32(2, i); send(d.buffer); e.preventDefault() }
    const wire = () => {
      if (wired) return
      wired = true
      canvas.addEventListener('mousemove', onMove)
      canvas.addEventListener('mousedown', onBtn)
      canvas.addEventListener('mouseup', onBtn)
      canvas.addEventListener('contextmenu', onCtx)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      canvas.addEventListener('keydown', onKey)
      canvas.addEventListener('keyup', onKey)
      canvas.focus()
    }

    const startWisp = async (description: WispDescription) => {
      if (!preferRelay || relay || disposed) return
      try {
        relay = new RemoteWisp(description, {
          onVideo: (data) => {
            if (data[0] === 255 && data.length === 4) {
              relayRttAt = performance.now()
              const now = Math.floor(relayRttAt) & 0xffffff
              const stamp = (data[1] << 16) | (data[2] << 8) | data[3]
              relayRtt = (now - stamp + 0x1000000) % 0x1000000
              return
            }
            relayBytes += data.length
            onVideoBytes(data)
          },
          onInput: () => {},
          onOpen: () => {
            if (disposed) return
            relayActive = true
            routeRef.current = 'wisp'
            setStatus('Connected · Wisp relay'); setNotice('Using the Wisp relay on this network.')
            wire(); sendControl(CTRL_QUALITY, settingsRef.current.quality); sendControl(CTRL_FPS, settingsRef.current.fps)
          },
          onError: fail,
        })
        wispRef.current = relay
        await relay.connect()
      } catch (error) {
        fail(error instanceof Error ? error.message : 'Wisp relay could not start.')
      }
    }

    pc.ondatachannel = (e) => {
      if (disposed || preferRelay) { e.channel.close(); return }
      if (e.channel.label === 'video' && !relayActive) { e.channel.binaryType = 'arraybuffer'; e.channel.onmessage = onVideo }
      if (e.channel.label === 'input' && !relayActive) {
        inputRef.current = e.channel
        e.channel.onopen = () => {
          if (disposed) return
          routeRef.current = 'direct'
          if (relayActive) {
            relayActive = false
            relay?.close(); relay = undefined; wispRef.current = null
          }
          setStatus('Connected'); sendControl(CTRL_QUALITY, settingsRef.current.quality); sendControl(CTRL_FPS, settingsRef.current.fps)
        }
        wire()
      }
    }
    pc.onicecandidate = (e) => { if (e.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'candidate', data: e.candidate })) }
    pc.onconnectionstatechange = () => {
      if (disposed || preferRelay) return
      setStatus(pc.connectionState === 'connected' ? 'Connected' : 'Connecting')
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) fail('The connection was interrupted. Check that the desktop app is still open, then try again.')
    }
    ws.onopen = () => { setStatus('Waiting for host'); ws.send(JSON.stringify({ type: 'join', room: r, role: 'viewer', token: c, relay: preferRelay })) }
    ws.onerror = () => fail('Could not reach the signaling service. Check your connection and try again.')
    ws.onclose = () => fail('The signaling connection closed. Reconnect to pair with your computer.')
    const candidates: RTCIceCandidateInit[] = []
    ws.onmessage = async (ev) => {
      try {
        const m = JSON.parse(ev.data)
        if (m.type === 'relay') await startWisp(m.data)
        else if (m.type === 'offer' && !preferRelay) {
          await pc.setRemoteDescription(m.data)
          for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate)
          const ans = await pc.createAnswer(); await pc.setLocalDescription(ans)
          if (!disposed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'answer', data: ans }))
        } else if (m.type === 'candidate' && !preferRelay) {
          if (pc.remoteDescription) await pc.addIceCandidate(m.data)
          else candidates.push(m.data)
        } else if (m.type === 'peer-left') fail('The host went offline. Open the desktop app on your computer to reconnect.')
        else if (m.type === 'error') fail(typeof m.data === 'string' ? m.data : 'Pairing failed. Check your room and code.')
      } catch (error) { console.error('Desktop pairing failed:', error); fail('Pairing failed. Check your room and code, then try again.') }
    }

    let lastBytes = 0, lastT = performance.now()
    const timer = window.setInterval(async () => {
      const now = performance.now(), dt = (now - lastT) / 1000; lastT = now
      const fps = S.frames / Math.max(dt, 0.001); S.frames = 0
      const dec = S.decN ? S.decSum / S.decN : 0; S.decSum = 0; S.decN = 0
      let rttMs: number | null = null, bps = 0, path = '–'
      if (relayActive) {
        rttMs = now - relayRttAt < 3000 ? relayRtt : null
        bps = relayBytes * 8 / Math.max(dt, 0.001)
        relayBytes = 0
        path = 'Wisp (WebTransport)'
        if (relay) {
          const stamp = Math.floor(performance.now()) & 0xffffff
          relay.sendVideo(new Uint8Array([255, stamp >> 16, (stamp >> 8) & 255, stamp & 255]))
        }
      } else try {
        const rep = await pc.getStats()
        let bytes: number | null = null, localType: string | null = null, remoteType: string | null = null
        rep.forEach((x) => {
          if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') {
            if (typeof x.currentRoundTripTime === 'number') rttMs = x.currentRoundTripTime * 1000
            if (typeof x.bytesReceived === 'number') bytes = x.bytesReceived
            rep.forEach((c2) => { if (c2.id === x.localCandidateId) localType = c2.candidateType; if (c2.id === x.remoteCandidateId) remoteType = c2.candidateType })
          }
          if (x.type === 'transport' && typeof x.bytesReceived === 'number') bytes = x.bytesReceived
        })
        if (bytes != null) { const d = bytes - lastBytes; lastBytes = bytes; if (d >= 0) bps = (d * 8) / Math.max(dt, 0.001) }
        if (localType) path = (localType === 'relay' || remoteType === 'relay') ? 'relay (TURN)' : (localType === 'host' && remoteType === 'host') ? 'LAN (direct)' : 'P2P (STUN)'
      } catch (error) { if (!disposed) console.warn('Desktop statistics unavailable:', error) }
      const e2e = rttMs != null ? rttMs / 2 + dec + (fps > 0 ? 500 / fps : 0) : null
      if (!disposed) setHud({ fps, rtt: rttMs, dec, bps, e2e, path })
    }, 1000)

    const closeSession = () => {
      if (disposed) return
      disposed = true
      window.clearInterval(timer)
      canvas.removeEventListener('mousemove', onMove); canvas.removeEventListener('mousedown', onBtn); canvas.removeEventListener('mouseup', onBtn)
      canvas.removeEventListener('contextmenu', onCtx); canvas.removeEventListener('wheel', onWheel); canvas.removeEventListener('keydown', onKey); canvas.removeEventListener('keyup', onKey)
      pc.onconnectionstatechange = null; pc.onicecandidate = null; pc.ondatachannel = null
      ws.onmessage = null; ws.onclose = null; ws.onerror = null; ws.onopen = null
      inputRef.current = null
      relay?.close(); relay = undefined; wispRef.current = null
      pc.close(); ws.close()
    }
    cleanupRef.current = closeSession
  }, [disconnect, sendControl])

  const startSession = useCallback((r: string, c: string, nm: string) => {
    r = r.trim(); c = c.trim()
    if (!r || !c) { setError('Enter the room and code shown in the desktop app.'); return }
    setRoom(r); setCode(c); setName(nm.trim())
    rememberPc(r, c, nm.trim())
    connect(r, c)
  }, [connect, rememberPc])

  // auto-connect from a host QR / link (?room=&code=)
  useEffect(() => {
    if (qp('room') && qp('code')) connect(qp('room'), qp('code'))
  }, [connect])
  useEffect(() => () => disconnect(), [disconnect])

  // fullscreen state sync
  useEffect(() => {
    const h = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  const toggleFullscreen = async () => {
    const el = stageRef.current
    if (!el) return
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await el.requestFullscreen() }
    catch (error) { console.warn('Fullscreen unavailable:', error); setNotice('Fullscreen is not available in this browser.') }
  }

  const combo = (codes: string[]) => {
    const press = (code: string, down: boolean) => {
      const i = keyIndex[code]; if (i === undefined) return
      const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, down ? 1 : 0); d.setUint32(2, i)
      const ch = inputRef.current
      if (routeRef.current === 'wisp') wispRef.current?.sendInput(new Uint8Array(d.buffer))
      else if (ch?.readyState === 'open') ch.send(d.buffer)
    }
    codes.forEach((c) => press(c, true))
    setTimeout(() => [...codes].reverse().forEach((c) => press(c, false)), 60)
  }

  const removePc = (id: string) => setPcs((prev) => { const n = prev.filter((p) => p.id !== id); save('rd-pcs', n); return n })
  const fmtBps = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} Mbps` : `${(b / 1e3).toFixed(0)} kbps`)
  const cursorCss: Record<CursorMode, string> = {
    crosshair: 'crosshair',
    hidden: 'none',
    dot: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14'%3E%3Ccircle cx='7' cy='7' r='4' fill='%234b7bff' stroke='white' stroke-width='1.5'/%3E%3C/svg%3E") 7 7, auto`,
  }

  // Keep the canvas mounted so Connect and QR links can initialize it before showing the session.
  const sessionView = (
        <section ref={stageRef} hidden={!connected} aria-label="Remote desktop session" className={`rd-session ${fullscreen ? 'rd-session--fs' : ''}`}>
          <div className="rd-toolbar">
            <button className="rd-icon" aria-label="Disconnect" title="Disconnect" onClick={disconnect}><ArrowLeft /></button>
            <Monitor className="rd-toolbar__monitor" aria-hidden="true" />
            <div className="rd-session-name"><strong>{name || room}</strong><span className={error ? 'rd-text-error' : ''} role="status">{status}</span></div>
            <details className="rd-keys">
              <summary><Keyboard aria-hidden="true" /> Send keys</summary>
              <div className="rd-keys__menu">
              <button onClick={() => combo(['ControlLeft', 'AltLeft', 'Delete'])}>Ctrl+Alt+Del</button>
              <button onClick={() => combo(['Escape'])}>Esc</button>
              <button onClick={() => combo(['MetaLeft'])}>⌘/Win</button>
              <button onClick={() => combo(['AltLeft', 'Tab'])}>Alt+Tab</button>
              </div>
            </details>
            <div className="rd-spacer" />
            <button className="rd-icon" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} title="Fullscreen" onClick={toggleFullscreen}>{fullscreen ? <Minimize2 /> : <Maximize2 />}</button>
            <button className={`rd-icon ${showSettings ? 'on' : ''}`} aria-label="Stream settings" aria-expanded={showSettings} title="Stream settings" onClick={() => setShowSettings((s) => !s)}><SlidersHorizontal /></button>
          </div>
          {notice && <div className="rd-notice" role="alert">{notice}<button className="rd-icon" aria-label="Dismiss notice" onClick={() => setNotice('')}><X /></button></div>}
          <div className="rd-stage">
            <canvas
              ref={canvasRef}
              className={`rd-screen rd-screen--${settings.fit}`}
              width={1280}
              height={720}
              tabIndex={0}
              aria-label="Remote computer screen"
              style={{ cursor: cursorCss[settings.cursor] }}
            />
            {(!hasFrame || error) && (
              <div className="rd-session-empty" role={error ? 'alert' : 'status'}>
                <div className="rd-hero-icon"><Monitor aria-hidden="true" /></div>
                <h2>{error ? 'Connection needs attention' : 'Connecting to your computer'}</h2>
                <p>{error || 'Keep the desktop app open. Your screen will appear here once pairing is complete.'}</p>
                <button className="rd-ghost" onClick={() => connect(room, code)}><RefreshCw aria-hidden="true" /> {error ? 'Try again' : 'Retry connection'}</button>
              </div>
            )}
            {settings.hud && (
              <details className="rd-hud">
                <summary><Activity aria-hidden="true" /><span>{hud.fps.toFixed(0)} fps</span><span>{hud.rtt == null ? 'RTT —' : `${hud.rtt.toFixed(0)} ms RTT`}</span></summary>
                <dl>
                  <div><dt>Decode</dt><dd>{hud.dec.toFixed(1)} ms</dd></div>
                  <div><dt>Received</dt><dd>{fmtBps(hud.bps)}</dd></div>
                  <div><dt>Estimated latency</dt><dd>{hud.e2e == null ? '—' : `~${hud.e2e.toFixed(0)} ms`}</dd></div>
                  <div><dt>Connection</dt><dd>{hud.path}</dd></div>
                </dl>
              </details>
            )}

            {showSettings && (
              <aside className="rd-settings" aria-label="Stream settings">
                <div className="rd-settings__heading"><h3>Stream settings</h3><button className="rd-icon" aria-label="Close stream settings" onClick={() => setShowSettings(false)}><X /></button></div>
                <label className="rd-row">
                  <span>Quality <em>{settings.quality}</em></span>
                  <input type="range" min={20} max={95} value={settings.quality}
                    onChange={(e) => { const v = +e.target.value; setSettings((s) => ({ ...s, quality: v })); sendControl(CTRL_QUALITY, v) }} />
                </label>
                <label className="rd-row">
                  <span>Frame rate <em>{settings.fps} fps</em></span>
                  <input type="range" min={10} max={60} step={5} value={settings.fps}
                    onChange={(e) => { const v = +e.target.value; setSettings((s) => ({ ...s, fps: v })); sendControl(CTRL_FPS, v) }} />
                </label>
                <div className="rd-row">
                  <span>Fit</span>
                  <div className="rd-seg">
                    {(['fit', 'actual', 'stretch'] as Fit[]).map((f) => (
                      <button key={f} aria-pressed={settings.fit === f} className={settings.fit === f ? 'on' : ''} onClick={() => setSettings((s) => ({ ...s, fit: f }))}>{f}</button>
                    ))}
                  </div>
                </div>
                <div className="rd-row">
                  <span>Cursor</span>
                  <div className="rd-seg">
                    {(['crosshair', 'dot', 'hidden'] as CursorMode[]).map((c) => (
                      <button key={c} aria-pressed={settings.cursor === c} className={settings.cursor === c ? 'on' : ''} onClick={() => setSettings((s) => ({ ...s, cursor: c }))}>{c}</button>
                    ))}
                  </div>
                </div>
                <label className="rd-row rd-row--toggle">
                  <span>Show stats overlay</span>
                  <input type="checkbox" checked={settings.hud} onChange={(e) => setSettings((s) => ({ ...s, hud: e.target.checked }))} />
                </label>
                <button className="rd-reconnect" onClick={() => connect(room, code)}><RefreshCw aria-hidden="true" /> Reconnect</button>
              </aside>
            )}
          </div>
        </section>
  )

  // ===== HOME (device manager) =====
  const steps = ['Download', 'Pair', 'Start']
  const relaySelected = qp('transport') === 'wisp'
  return (
    <main className="remote">
      {sessionView}
      <div className="rd-wrap" hidden={connected}>
        <header className="rd-header">
          <div className="rd-breadcrumb"><Monitor aria-hidden="true" /><span>Workspace</span><ChevronRight aria-hidden="true" /><strong>Remote desktop</strong></div>
          <span className="rd-badge"><ShieldCheck aria-hidden="true" /> {relaySelected ? 'Wisp relay' : 'Peer-to-peer'}</span>
        </header>
        <section className="rd-intro">
          <div className="rd-eyebrow">YOUR PERSONAL WORKSPACE</div>
          <h1>Your computer. A little closer.</h1>
          <p>Open your desktop from this browser. Pair once, then pick up where you left off.</p>
        </section>
        {error && <p className="rd-error" role="alert">{error}</p>}
        {pcs.length > 0 && (
          <section className="rd-saved">
            <div className="rd-section-heading"><h2>Your computers</h2><span>Saved in this browser</span></div>
            <div className="rd-saved__grid">
              {pcs.map((p) => (
                <div key={p.id} className="rd-savedcard">
                  <button className="rd-savedcard__connect" onClick={() => startSession(p.room, p.code, p.name)}>
                    <span className="rd-device-icon"><Monitor aria-hidden="true" /></span>
                    <span><strong>{p.name}</strong><small>{p.room}</small></span>
                    <ArrowRight aria-hidden="true" />
                  </button>
                  <button className="rd-icon rd-remove" aria-label={`Remove ${p.name}`} title="Remove saved computer" onClick={() => removePc(p.id)}><Trash2 /></button>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="rd-add" aria-label="Add a computer">
          <div className="rd-add__heading"><div className="rd-device-icon"><Plus aria-hidden="true" /></div><div><h2>Add a computer</h2><p>Three short steps. No remote desktop account needed.</p></div></div>
          <ol className="rd-steps">
            {steps.map((s, i) => (
              <li key={s} className={`rd-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} aria-current={i === step ? 'step' : undefined}>
                <button disabled={i > step} onClick={() => setStep(i)}><span className="rd-step__n">{i < step ? <Check aria-hidden="true" /> : i + 1}</span>{s}</button>
              </li>
            ))}
          </ol>

          <div className="rd-panel">
            {step === 0 && (
              <>
                <h3 className="rd-panel__h">Start with the desktop app</h3>
                <p className="rd-panel__p">Install Abstract Remote on the computer you want to control. Keep it open while you connect.</p>
                {relaySelected && <p className="rd-panel__p">Start the desktop app with <code>-relay</code> to match this viewer. The relay requires a reachable UDP connection to the VPS.</p>}
                <div className="rd-cards">
                  <DownloadCard os="macOS" note="Apple Silicon · macOS 11+" href="/downloads/rd-macos.dmg" />
                  <DownloadCard os="Linux" note="x86-64 · X11 desktop" href="/downloads/rd-linux.tar.gz" />
                  <DownloadCard os="Windows" note="Coming soon" />
                </div>
                <div className="rd-panel__footer"><span>Already have the app?</span><button className="rd-primary" onClick={() => setStep(1)}>Continue to pairing <ArrowRight aria-hidden="true" /></button></div>
              </>
            )}

            {step === 1 && (
              <>
                <h3 className="rd-panel__h">Pair your computer</h3>
                <p className="rd-panel__p">Enter the room and access code from the desktop app. Its QR code can also open a session directly.</p>
                <form className="rd-form" onSubmit={(event) => { event.preventDefault(); if (room.trim() && code.trim()) setStep(2) }}>
                  <div className="rd-form__row">
                    <label>Room<input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="e.g. mydesk" autoComplete="off" autoCapitalize="none" spellCheck={false} required autoFocus /></label>
                    <label>Access code<div className="rd-code-input"><input value={code} type={showCode ? 'text' : 'password'} onChange={(e) => setCode(e.target.value)} placeholder="Code from the app" autoComplete="off" spellCheck={false} required /><button type="button" className="rd-icon" aria-label={showCode ? 'Hide access code' : 'Show access code'} onClick={() => setShowCode(!showCode)}>{showCode ? <EyeOff /> : <Eye />}</button></div></label>
                  </div>
                  <label>Computer name <span className="rd-optional">Optional</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="My desktop" maxLength={80} /></label>
                  <div className="rd-panel__footer"><button type="button" className="rd-ghost" onClick={() => setStep(0)}><ArrowLeft aria-hidden="true" /> Back</button><button className="rd-primary" disabled={!room.trim() || !code.trim()}>Review connection <ArrowRight aria-hidden="true" /></button></div>
                </form>
              </>
            )}

            {step === 2 && (
              <>
                <h3 className="rd-panel__h">Ready when you are</h3>
                <p className="rd-panel__p">Your desktop app should say “Ready to connect”. Only share your access code with someone you trust.</p>
                <div className="rd-summary">
                  <span className="rd-device-icon"><Monitor aria-hidden="true" /></span><div><strong>{name.trim() || room.trim()}</strong><span>Room: {room.trim()}</span></div><span className="rd-badge">Code entered <Check aria-hidden="true" /></span>
                </div>
                <div className="rd-panel__footer"><button className="rd-ghost" onClick={() => setStep(1)}><ArrowLeft aria-hidden="true" /> Edit details</button><button className="rd-primary" onClick={() => startSession(room, code, name)}>Connect to computer <ArrowRight aria-hidden="true" /></button></div>
              </>
            )}
          </div>
        </section>
        <footer className="rd-notes"><ShieldCheck aria-hidden="true" /><p>{relaySelected ? 'Screen and input pass through your trusted VPS; encryption terminates there.' : 'Your session stays between your devices.'} Closing the desktop app stops sharing.<br /><span>macOS needs Screen Recording &amp; Accessibility. Linux needs an X11 session and input permissions.</span></p></footer>
      </div>
    </main>
  )
}

function DownloadCard({ os, note, href }: { os: string; note: string; href?: string }) {
  return (
    <div className={`rd-card ${href ? '' : 'rd-card--soon'}`}>
      <div className="rd-card__icon">{os === 'Linux' ? <Terminal aria-hidden="true" /> : os === 'macOS' ? <Laptop aria-hidden="true" /> : <Monitor aria-hidden="true" />}</div>
      <h4>{os}</h4>
      <p>{note}</p>
      {href
        ? <a className="rd-card__dl" href={href} download><Download aria-hidden="true" /> Download <span className="rd-sr-only">for {os}</span></a>
        : <span className="rd-card__dl rd-card__dl--off">Not available yet</span>}
    </div>
  )
}
