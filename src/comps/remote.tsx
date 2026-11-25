import { useCallback, useEffect, useRef, useState } from 'react'
import './remote.css'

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
  try { const v = localStorage.getItem(k); return v ? { ...fallback, ...JSON.parse(v) } : fallback } catch { return fallback }
}
const loadPcs = (): Pc[] => { try { return JSON.parse(localStorage.getItem('rd-pcs') || '[]') } catch { return [] } }
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } }

export default function Remote() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<RTCDataChannel | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const settingsRef = useRef<Settings>(load('rd-settings', DEFAULT_SETTINGS))

  const [pcs, setPcs] = useState<Pc[]>(loadPcs)
  const [step, setStep] = useState(0) // 0 download · 1 pair · 2 start
  const [room, setRoom] = useState(() => qp('room'))
  const [code, setCode] = useState(() => qp('code'))
  const [name, setName] = useState('')
  const [status, setStatus] = useState('idle')
  const [connected, setConnected] = useState(false)
  const [hud, setHud] = useState<Hud>(ZERO_HUD)
  const [settings, setSettings] = useState<Settings>(settingsRef.current)
  const [showSettings, setShowSettings] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => { settingsRef.current = settings; save('rd-settings', settings) }, [settings])

  const sendControl = useCallback((sub: number, value: number) => {
    const ch = inputRef.current
    if (ch && ch.readyState === 'open') {
      const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 5); d.setUint8(1, sub); d.setUint32(2, value)
      ch.send(d.buffer)
    }
  }, [])

  const disconnect = useCallback(() => {
    cleanupRef.current?.(); cleanupRef.current = null
    inputRef.current = null
    setConnected(false); setHud(ZERO_HUD); setStatus('idle')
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
    if (!canvas || !r || !c) return
    disconnect()
    const signal = qp('signal') || DEFAULT_SIGNAL
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })!
    const ws = new WebSocket(signal)
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    setStatus('connecting…'); setConnected(true)

    let cur = { id: 0, chunks: [] as (Uint8Array | undefined)[], got: 0, total: 0 }
    const S = { frames: 0, decSum: 0, decN: 0 }
    const onVideo = (ev: MessageEvent) => {
      const b = new DataView(ev.data)
      const id = b.getUint32(0), total = b.getUint16(4), index = b.getUint16(6)
      const payload = new Uint8Array(ev.data, 8)
      if (id !== cur.id) { if (id < cur.id) return; cur = { id, chunks: new Array(total), got: 0, total } }
      if (!cur.chunks[index]) { cur.chunks[index] = payload; cur.got++ }
      if (cur.got === cur.total) void draw(cur.chunks as Uint8Array[])
    }
    const draw = async (chunks: Uint8Array[]) => {
      const blob = new Blob(chunks as BlobPart[], { type: 'image/jpeg' })
      const t0 = performance.now()
      let bmp: ImageBitmap
      try { bmp = await createImageBitmap(blob) } catch { return }
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height }
      ctx.drawImage(bmp, 0, 0); bmp.close()
      S.decSum += performance.now() - t0; S.decN++; S.frames++
    }

    const norm = (e: MouseEvent): [number, number] => {
      const rr = canvas.getBoundingClientRect()
      const x = Math.max(0, Math.min(65535, Math.round(((e.clientX - rr.left) / rr.width) * 65535)))
      const y = Math.max(0, Math.min(65535, Math.round(((e.clientY - rr.top) / rr.height) * 65535)))
      return [x, y]
    }
    const send = (buf: ArrayBuffer) => { const ch = inputRef.current; if (ch && ch.readyState === 'open') ch.send(buf) }
    const onMove = (e: MouseEvent) => { const [x, y] = norm(e); const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 1); d.setUint16(1, x); d.setUint16(3, y); send(d.buffer) }
    const onBtn = (e: MouseEvent) => { const [x, y] = norm(e); const d = new DataView(new ArrayBuffer(7)); d.setUint8(0, 2); d.setUint8(1, e.button); d.setUint8(2, e.type === 'mousedown' ? 1 : 0); d.setUint16(3, x); d.setUint16(5, y); send(d.buffer); e.preventDefault() }
    const onCtx = (e: Event) => e.preventDefault()
    const onWheel = (e: WheelEvent) => { const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 3); d.setInt16(1, -Math.sign(e.deltaX)); d.setInt16(3, -Math.sign(e.deltaY)); send(d.buffer); e.preventDefault() }
    const onKey = (e: KeyboardEvent) => { const i = keyIndex[e.code]; if (i === undefined) return; const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, e.type === 'keydown' ? 1 : 0); d.setUint32(2, i); send(d.buffer); e.preventDefault() }
    const wire = () => {
      canvas.addEventListener('mousemove', onMove)
      canvas.addEventListener('mousedown', onBtn)
      canvas.addEventListener('mouseup', onBtn)
      canvas.addEventListener('contextmenu', onCtx)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      canvas.addEventListener('keydown', onKey)
      canvas.addEventListener('keyup', onKey)
      canvas.focus()
    }

    pc.ondatachannel = (e) => {
      if (e.channel.label === 'video') { e.channel.binaryType = 'arraybuffer'; e.channel.onmessage = onVideo }
      if (e.channel.label === 'input') {
        inputRef.current = e.channel
        e.channel.onopen = () => { sendControl(CTRL_QUALITY, settingsRef.current.quality); sendControl(CTRL_FPS, settingsRef.current.fps) }
        wire()
      }
    }
    pc.onicecandidate = (e) => { if (e.candidate) ws.send(JSON.stringify({ type: 'candidate', data: e.candidate })) }
    pc.onconnectionstatechange = () => {
      setStatus(pc.connectionState)
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) disconnect()
    }
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room: r, role: 'viewer', token: c }))
    ws.onerror = () => setStatus('signal error')
    ws.onmessage = async (ev) => {
      const m = JSON.parse(ev.data)
      if (m.type === 'offer') {
        await pc.setRemoteDescription(m.data)
        const ans = await pc.createAnswer(); await pc.setLocalDescription(ans)
        ws.send(JSON.stringify({ type: 'answer', data: ans }))
      } else if (m.type === 'candidate') { try { await pc.addIceCandidate(m.data) } catch { /* ignore */ } }
      else if (m.type === 'peer-left') setStatus('host offline')
      else if (m.type === 'error') setStatus(typeof m.data === 'string' ? m.data : 'error')
    }

    let lastBytes = 0, lastT = performance.now()
    const timer = window.setInterval(async () => {
      const now = performance.now(), dt = (now - lastT) / 1000; lastT = now
      const fps = S.frames / Math.max(dt, 0.001); S.frames = 0
      const dec = S.decN ? S.decSum / S.decN : 0; S.decSum = 0; S.decN = 0
      let rttMs: number | null = null, bps = 0, path = '–'
      try {
        const rep = await pc.getStats()
        let bytes: number | null = null, localType: string | null = null, remoteType: string | null = null
        rep.forEach((x: any) => {
          if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') {
            if (typeof x.currentRoundTripTime === 'number') rttMs = x.currentRoundTripTime * 1000
            bytes = (x.bytesReceived as number) ?? bytes
            rep.forEach((c2: any) => { if (c2.id === x.localCandidateId) localType = c2.candidateType; if (c2.id === x.remoteCandidateId) remoteType = c2.candidateType })
          }
          if (x.type === 'transport' && typeof x.bytesReceived === 'number') bytes = x.bytesReceived
        })
        if (bytes != null) { const d = bytes - lastBytes; lastBytes = bytes; if (d >= 0) bps = (d * 8) / Math.max(dt, 0.001) }
        if (localType) path = (localType === 'relay' || remoteType === 'relay') ? 'relay (TURN)' : (localType === 'host' && remoteType === 'host') ? 'LAN (direct)' : 'P2P (STUN)'
      } catch { /* ignore */ }
      const e2e = rttMs != null ? rttMs / 2 + dec + (fps > 0 ? 500 / fps : 0) : null
      setHud({ fps, rtt: rttMs, dec, bps, e2e, path })
    }, 1000)

    cleanupRef.current = () => {
      window.clearInterval(timer)
      canvas.removeEventListener('mousemove', onMove); canvas.removeEventListener('mousedown', onBtn); canvas.removeEventListener('mouseup', onBtn)
      canvas.removeEventListener('contextmenu', onCtx); canvas.removeEventListener('wheel', onWheel); canvas.removeEventListener('keydown', onKey); canvas.removeEventListener('keyup', onKey)
      try { pc.close() } catch { /* ignore */ }
      try { ws.close() } catch { /* ignore */ }
    }
  }, [disconnect, sendControl])

  const startSession = useCallback((r: string, c: string, nm: string) => {
    if (!r || !c) return
    rememberPc(r, c, nm)
    connect(r, c)
  }, [connect, rememberPc])

  // auto-connect from a host QR / link (?room=&code=)
  useEffect(() => {
    if (qp('room') && qp('code')) { const t = window.setTimeout(() => connect(qp('room'), qp('code')), 200); return () => window.clearTimeout(t) }
  }, [connect])
  useEffect(() => () => disconnect(), [disconnect])

  // fullscreen state sync
  useEffect(() => {
    const h = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  const toggleFullscreen = () => { const el = stageRef.current; if (!el) return; if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.() }

  const combo = (codes: string[]) => {
    const ch = inputRef.current; if (!ch || ch.readyState !== 'open') return
    const press = (code: string, down: boolean) => { const i = keyIndex[code]; if (i === undefined) return; const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, down ? 1 : 0); d.setUint32(2, i); ch.send(d.buffer) }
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

  // ===== SESSION VIEW =====
  if (connected) {
    const rtt = hud.rtt == null ? null : Math.round(hud.rtt)
    return (
      <div className="remote">
        <div ref={stageRef} className={`rd-session ${fullscreen ? 'rd-session--fs' : ''}`}>
          <div className="rd-toolbar">
            <button className="rd-icon" title="Disconnect" onClick={disconnect}>←</button>
            <span className="rd-pcname">{name || room}</span>
            <span className={`rd-pill ${hud.rtt == null ? '' : rtt! <= 50 ? 'ok' : rtt! <= 120 ? 'warn' : 'bad'}`}>
              <i /> {status}{rtt != null ? ` · ${rtt} ms` : ''}
            </span>
            <div className="rd-keys">
              <button onClick={() => combo(['ControlLeft', 'AltLeft', 'Delete'])}>Ctrl+Alt+Del</button>
              <button onClick={() => combo(['Escape'])}>Esc</button>
              <button onClick={() => combo(['MetaLeft'])}>⌘/Win</button>
              <button onClick={() => combo(['AltLeft', 'Tab'])}>Alt+Tab</button>
            </div>
            <div className="rd-spacer" />
            <button className="rd-icon" title="Fullscreen" onClick={toggleFullscreen}>{fullscreen ? '⤡' : '⤢'}</button>
            <button className={`rd-icon ${showSettings ? 'on' : ''}`} title="Settings" onClick={() => setShowSettings((s) => !s)}>⚙</button>
          </div>

          <div className="rd-stage">
            <canvas
              ref={canvasRef}
              className={`rd-screen rd-screen--${settings.fit}`}
              width={1280}
              height={720}
              tabIndex={0}
              style={{ cursor: cursorCss[settings.cursor] }}
            />
            {settings.hud && (
              <div className="rd-hud">
                <div><span>fps</span><b className={hud.fps >= 25 ? 'good' : hud.fps >= 15 ? 'ok' : 'bad'}>{hud.fps.toFixed(0)}</b></div>
                <div><span>latency</span><b className={hud.rtt == null ? '' : hud.rtt <= 40 ? 'good' : hud.rtt <= 100 ? 'ok' : 'bad'}>{hud.rtt == null ? '–' : `${hud.rtt.toFixed(0)} ms`}</b></div>
                <div><span>decode</span><b className={hud.dec <= 5 ? 'good' : hud.dec <= 12 ? 'ok' : 'bad'}>{hud.dec.toFixed(1)} ms</b></div>
                <div><span>bitrate</span><b>{fmtBps(hud.bps)}</b></div>
                <div className="rd-hud-sep" />
                <div><span>est e2e</span><b className={hud.e2e == null ? '' : hud.e2e <= 50 ? 'good' : hud.e2e <= 120 ? 'ok' : 'bad'}>{hud.e2e == null ? '–' : `~${hud.e2e.toFixed(0)} ms`}</b></div>
                <div><span>path</span><b>{hud.path}</b></div>
              </div>
            )}

            {showSettings && (
              <div className="rd-settings" onClick={(e) => e.stopPropagation()}>
                <h3>Settings</h3>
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
                      <button key={f} className={settings.fit === f ? 'on' : ''} onClick={() => setSettings((s) => ({ ...s, fit: f }))}>{f}</button>
                    ))}
                  </div>
                </div>
                <div className="rd-row">
                  <span>Cursor</span>
                  <div className="rd-seg">
                    {(['crosshair', 'dot', 'hidden'] as CursorMode[]).map((c) => (
                      <button key={c} className={settings.cursor === c ? 'on' : ''} onClick={() => setSettings((s) => ({ ...s, cursor: c }))}>{c}</button>
                    ))}
                  </div>
                </div>
                <label className="rd-row rd-row--toggle">
                  <span>Show stats overlay</span>
                  <input type="checkbox" checked={settings.hud} onChange={(e) => setSettings((s) => ({ ...s, hud: e.target.checked }))} />
                </label>
                <button className="rd-reconnect" onClick={() => connect(room, code)}>Reconnect</button>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  // ===== HOME (device manager) =====
  const steps = ['Download', 'Pair', 'Start']
  return (
    <div className="remote">
      <div className="rd-wrap">
        {pcs.length > 0 && (
          <section className="rd-saved">
            <div className="rd-saved__label">Your PCs</div>
            <div className="rd-saved__grid">
              {pcs.map((p) => (
                <button key={p.id} className="rd-savedcard" onClick={() => startSession(p.room, p.code, p.name)}>
                  <span className="rd-savedcard__mon">🖥</span>
                  <span className="rd-savedcard__name">{p.name}</span>
                  <span className="rd-savedcard__room">{p.room}</span>
                  <span className="rd-savedcard__x" title="Remove" onClick={(e) => { e.stopPropagation(); removePc(p.id) }}>✕</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="rd-add">
          <h1>Add a PC</h1>
          <p className="rd-sub">Once per computer. After that it’s one code away, from any device you sign in on.</p>

          <div className="rd-steps">
            {steps.map((s, i) => (
              <div key={s} className={`rd-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}>
                <span className="rd-step__n">{i < step ? '✓' : i + 1}</span>
                <span className="rd-step__t">{s}</span>
                {i < steps.length - 1 && <span className="rd-step__line" />}
              </div>
            ))}
          </div>

          <div className="rd-panel">
            {step === 0 && (
              <>
                <h3 className="rd-panel__h">Get the host on the PC</h3>
                <p className="rd-panel__p">Download it on the computer you want to reach, then open it — it shows a Room and Code. It only shares while it’s running.</p>
                <div className="rd-cards">
                  <DownloadCard os="macOS" note="11+ · Apple Silicon or Intel" href="/downloads/rd-macos.dmg" />
                  <DownloadCard os="Linux" note="X11 session" href="/downloads/rd-linux.tar.gz" />
                  <DownloadCard os="Windows" note="Coming soon" />
                </div>
                <button className="rd-link" onClick={() => setStep(1)}>I already have it →</button>
              </>
            )}

            {step === 1 && (
              <>
                <h3 className="rd-panel__h">Pair with the host</h3>
                <p className="rd-panel__p">Type the Room and Code shown in the host window (or scan its QR).</p>
                <div className="rd-form">
                  <label>Room<input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="e.g. guitest" autoFocus /></label>
                  <label>Code<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. GUICODE99" /></label>
                  <label>Name <em>(optional)</em><input value={name} onChange={(e) => setName(e.target.value)} placeholder="My desktop" /></label>
                </div>
                <div className="rd-actions">
                  <button className="rd-ghost" onClick={() => setStep(0)}>Back</button>
                  <button className="rd-primary" disabled={!room || !code} onClick={() => setStep(2)}>Continue</button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <h3 className="rd-panel__h">Start the session</h3>
                <p className="rd-panel__p">Make sure the host window is open and showing “waiting for viewer”, then connect.</p>
                <div className="rd-summary">
                  <div><span>PC</span><b>{name || room}</b></div>
                  <div><span>Room</span><b className="mono">{room}</b></div>
                  <div><span>Code</span><b className="mono">{code}</b></div>
                </div>
                <div className="rd-actions">
                  <button className="rd-ghost" onClick={() => setStep(1)}>Back</button>
                  <button className="rd-primary rd-primary--go" onClick={() => startSession(room, code, name)}>Connect ⟶</button>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

function DownloadCard({ os, note, href }: { os: string; note: string; href?: string }) {
  return (
    <div className={`rd-card ${href ? '' : 'rd-card--soon'}`}>
      <div className="rd-card__icon">🖥</div>
      <div className="rd-card__os">{os}</div>
      <div className="rd-card__note">{note}</div>
      {href
        ? <a className="rd-card__dl" href={href} download>⬇ Download</a>
        : <span className="rd-card__dl rd-card__dl--off">Soon</span>}
    </div>
  )
}
