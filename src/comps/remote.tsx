import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeft, ArrowRight, Check, Download, Eye, EyeOff, Gamepad2, Keyboard, Laptop, Maximize2, Minimize2, Monitor, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Terminal, Trash2, X } from 'lucide-react'
import './remote.css'
import { connectGamepad, type GamepadActions, type GamepadKey } from './remote/gamepad'
import { RemoteWisp, type WispDescription } from './remote/wisp'
import { createRoundTripProbe } from './remote/rtt'

// Signaling endpoint — same-origin so the viewer reaches it with the page's own
// session (incl. Cloudflare Access). The native host uses the open apex path;
// both front the same signaling service. Signaling overrides are intentionally
// not accepted from page URLs, which must never select a credential recipient.
const DEFAULT_SIGNAL =
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/rd-signal`

// Keep in sync with internal/host/keymap.go CanonicalKeys.
const CANON = ['KeyA','KeyB','KeyC','KeyD','KeyE','KeyF','KeyG','KeyH','KeyI','KeyJ','KeyK','KeyL','KeyM','KeyN','KeyO','KeyP','KeyQ','KeyR','KeyS','KeyT','KeyU','KeyV','KeyW','KeyX','KeyY','KeyZ','Digit0','Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9','Enter','Space','Backspace','Tab','Escape','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','ShiftLeft','ShiftRight','ControlLeft','ControlRight','AltLeft','AltRight','MetaLeft','MetaRight','CapsLock','Minus','Equal','BracketLeft','BracketRight','Backslash','Semicolon','Quote','Backquote','Comma','Period','Slash','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12']
const keyIndex: Record<string, number> = Object.fromEntries(CANON.map((k, i) => [k, i]))

// control sub-types (match internal/host/protocol.go)
const CTRL_QUALITY = 1
const CTRL_FPS = 2

type Hud = { fps: number; rtt: number | null; dec: number; bps: number; path: string }
type ConnectionState = 'pairing' | 'connected' | 'degraded'
const ZERO_HUD: Hud = { fps: 0, rtt: null, dec: 0, bps: 0, path: '–' }

type Pc = { id: string; name: string; room: string; lastUsed: number }
type Fit = 'fit' | 'actual' | 'stretch'
type CursorMode = 'remote' | 'crosshair' | 'dot' | 'hidden'
type Settings = { quality: number; fps: number; fit: Fit; cursor: CursorMode; hud: boolean }
const DEFAULT_SETTINGS: Settings = { quality: 70, fps: 60, fit: 'fit', cursor: 'dot', hud: true }

const INITIAL_QUERY = new URLSearchParams(window.location.search)
const qp = (name: string) => INITIAL_QUERY.get(name) ?? ''
const load = <T,>(k: string, fallback: T): T => {
  try { const v = localStorage.getItem(k); return v ? { ...fallback, ...JSON.parse(v) } : fallback } catch (error) { console.warn('Could not read desktop preferences:', error); return fallback }
}
const loadPcs = (): Pc[] => {
  try {
    const saved = JSON.parse(localStorage.getItem('rd-pcs') || '[]')
    if (!Array.isArray(saved)) return []
    const pcs = saved.filter((p): p is Pc => typeof p?.id === 'string' && typeof p?.name === 'string' && typeof p?.room === 'string' && typeof p?.lastUsed === 'number')
      .map(({ name, room, lastUsed }) => ({ id: room, name, room, lastUsed }))
    save('rd-pcs', pcs)
    return pcs
  } catch (error) { console.warn('Could not read saved computers:', error); return [] }
}
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (error) { console.warn('Could not save desktop preferences:', error) } }

export default function Remote() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const inputRef = useRef<RTCDataChannel | null>(null)
  const wispRef = useRef<RemoteWisp | null>(null)
  const routeRef = useRef<'direct' | 'wisp'>('direct')
  const cleanupRef = useRef<(() => void) | null>(null)
  const gamepadActionsRef = useRef<GamepadActions | null>(null)
  const connectedRef = useRef(false)
  const [gamepadAvailable, setGamepadAvailable] = useState(false)
  const [gamepadCursor, setGamepadCursor] = useState({ x: 50, y: 50, active: false })
  const [settings, setSettings] = useState<Settings>(() => load('rd-settings', DEFAULT_SETTINGS))

  const [pcs, setPcs] = useState<Pc[]>(loadPcs)
  const [step, setStep] = useState(() => qp('room') ? (qp('code') ? 2 : 1) : 0) // 0 download · 1 pair · 2 start
  const [room, setRoom] = useState(() => qp('room'))
  const [code, setCode] = useState(() => qp('code'))
  const [name, setName] = useState('')
  const [connected, setConnected] = useState(false)
  const [hud, setHud] = useState<Hud>(ZERO_HUD)
  const [showSettings, setShowSettings] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [hasFrame, setHasFrame] = useState(false)
  const [connectionState, setConnectionState] = useState<ConnectionState>('pairing')
  const [showCode, setShowCode] = useState(false)
  const [useRelay, setUseRelay] = useState(() => qp('transport') !== 'direct')
  const relayRef = useRef(useRelay)
  relayRef.current = useRelay

  const updateSettings = useCallback((update: (settings: Settings) => Settings) => {
    setSettings((current) => {
      const next = update(current)
      save('rd-settings', next)
      return next
    })
  }, [])

  const sendControlPacket = useCallback((buffer: ArrayBuffer) => {
    const ch = inputRef.current
    if (routeRef.current === 'wisp') wispRef.current?.sendInput(new Uint8Array(buffer))
    else if (ch && ch.readyState === 'open') ch.send(buffer)
  }, [])

  const sendControl = useCallback((sub: number, value: number) => {
    const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 5); d.setUint8(1, sub); d.setUint32(2, value)
    sendControlPacket(d.buffer)
  }, [sendControlPacket])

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
    connectedRef.current = false
    setConnected(false); setHud(ZERO_HUD); setError(''); setNotice(''); setHasFrame(false); setConnectionState('pairing')
  }, [])

  const rememberPc = useCallback((r: string, nm: string) => {
    setPcs((prev) => {
      const id = r
      const next = [{ id, name: nm || r, room: r, lastUsed: Date.now() }, ...prev.filter((p) => p.id !== id)].slice(0, 12)
      save('rd-pcs', next)
      return next
    })
  }, [])

  const connectRef = useRef<(r: string, c: string) => void>(() => {})
  const autoFlipRef = useRef(false)

  const connect = useCallback((r: string, c: string) => {
    const canvas = canvasRef.current
    if (!canvas || !r.trim() || !c.trim()) { setError('Enter the room and code shown in the desktop app.'); return }
    const preferRelay = relayRef.current
    if (preferRelay && typeof WebTransport === 'undefined' && typeof WebSocket === 'undefined') { setError('This browser does not support the relay transports. Use direct WebRTC instead.'); return }
    disconnect()
    const signal = qp('signal') || DEFAULT_SIGNAL
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
    if (!ctx) { setError('This browser could not create the desktop display.'); return }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const ws = new WebSocket(signal)
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    connectedRef.current = true
    setConnected(true)
    setConnectionState('pairing')
    const roundTrip = createRoundTripProbe(performance.now.bind(performance))
    let disposed = false, decodeWarning = false, receivedFrame = false
    let hostJoined = false
    let waitingTimeout = window.setTimeout(() => {
      if (!disposed && !hostJoined) fail('No computer answered. Check that the desktop app is open on this room, then retry.')
    }, 15000)
    let relay: RemoteWisp | undefined
    let relayActive = false
    let relayRtt: number | null = null
    let directRtt: number | null = null
    let relayBytes = 0
    let wired = false
    const fail = (message: string) => {
      if (disposed) return
      setError(message); setHud(ZERO_HUD)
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
    let bitmapOptionsSupported = true
    const BITMAP_OPTS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
    const decodeBitmap = async (blob: Blob): Promise<ImageBitmap> => {
      if (bitmapOptionsSupported) {
        try { return await createImageBitmap(blob, BITMAP_OPTS) } catch { bitmapOptionsSupported = false }
      }
      return createImageBitmap(blob)
    }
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
          try { bmp = await decodeBitmap(blob) } catch (error) { if (!decodeWarning) { console.warn('Could not decode desktop frame:', error); decodeWarning = true }; continue }
          if (disposed) { bmp.close(); return }
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
            canvas.width = bmp.width; canvas.height = bmp.height
            ctx.imageSmoothingEnabled = false
            cachedRect = null
          }
          ctx.drawImage(bmp, 0, 0); bmp.close()
          S.decSum += performance.now() - t0; S.decN++; S.frames++
          if (!receivedFrame) { receivedFrame = true; setHasFrame(true); setConnectionState('connected') }
        }
      } finally { decoding = false }
    }

    let cachedRect: DOMRect | null = null
    const invalidateRect = () => { cachedRect = null }
    const norm = (e: MouseEvent): [number, number] => {
      const rr = cachedRect ?? (cachedRect = canvas.getBoundingClientRect())
      const w = rr.width || 1, h = rr.height || 1
      const x = Math.max(0, Math.min(65535, Math.round(((e.clientX - rr.left) / w) * 65535)))
      const y = Math.max(0, Math.min(65535, Math.round(((e.clientY - rr.top) / h) * 65535)))
      return [x, y]
    }
    const send = (buf: ArrayBuffer) => {
      const ch = inputRef.current
      if (routeRef.current === 'wisp') wispRef.current?.sendInput(new Uint8Array(buf))
      else if (ch && ch.readyState === 'open') ch.send(buf)
    }
    const moveBuf = new ArrayBuffer(5)
    const moveView = new DataView(moveBuf)
    moveView.setUint8(0, 1)
    let pendingMove: [number, number] | null = null
    let lastSentX = -1, lastSentY = -1
    let moveRaf = 0
    const flushMove = () => {
      if (moveRaf) { window.cancelAnimationFrame(moveRaf); moveRaf = 0 }
      if (!pendingMove) return
      const [x, y] = pendingMove
      pendingMove = null
      if (x === lastSentX && y === lastSentY) return
      lastSentX = x; lastSentY = y
      moveView.setUint16(1, x); moveView.setUint16(3, y)
      send(moveBuf)
    }
    const onMove = (e: MouseEvent) => {
      pendingMove = norm(e)
      if (!moveRaf) moveRaf = window.requestAnimationFrame(flushMove)
    }
    const onBtn = (e: MouseEvent) => {
      canvas.focus()
      const down = e.type === 'mousedown'
      if (down) pointerDown |= 1 << e.button; else pointerDown &= ~(1 << e.button)
      const [x, y] = norm(e)
      pendingMove = null
      if (moveRaf) { window.cancelAnimationFrame(moveRaf); moveRaf = 0 }
      lastSentX = x; lastSentY = y
      const d = new DataView(new ArrayBuffer(7)); d.setUint8(0, 2); d.setUint8(1, e.button); d.setUint8(2, down ? 1 : 0); d.setUint16(3, x); d.setUint16(5, y); send(d.buffer)
      e.preventDefault()
    }
    const onCtx = (e: Event) => e.preventDefault()
    const onWheel = (e: WheelEvent) => { flushMove(); const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 3); d.setInt16(1, -Math.sign(e.deltaX)); d.setInt16(3, -Math.sign(e.deltaY)); send(d.buffer); e.preventDefault() }
    const onKey = (e: KeyboardEvent) => { const i = keyIndex[e.code]; if (i === undefined) return; const down = e.type === 'keydown'; if (down) pressedKeys.add(i); else pressedKeys.delete(i); const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, down ? 1 : 0); d.setUint32(2, i); send(d.buffer); e.preventDefault() }
    let pointerDown = 0
    const pressedKeys = new Set<number>()
    const releaseInput = () => {
      if (pointerDown || pressedKeys.size) {
        const release = new DataView(new ArrayBuffer(7))
        release.setUint8(0, 2)
        for (let button = 0; button < 3; button++) {
          if (pointerDown & (1 << button)) {
            release.setUint8(1, button)
            send(release.buffer)
          }
        }
        const key = new DataView(new ArrayBuffer(6))
        key.setUint8(0, 4)
        for (const index of pressedKeys) {
          key.setUint32(2, index)
          send(key.buffer)
        }
      }
      pointerDown = 0
      pressedKeys.clear()
    }
    const wire = () => {
      if (wired) return
      wired = true
      canvas.addEventListener('mousemove', onMove)
      canvas.addEventListener('mousedown', onBtn)
      canvas.addEventListener('mouseup', onBtn)
      canvas.addEventListener('mouseleave', releaseInput)
      canvas.addEventListener('contextmenu', onCtx)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      canvas.addEventListener('keydown', onKey)
      canvas.addEventListener('keyup', onKey)
      window.addEventListener('blur', releaseInput)
      window.addEventListener('resize', invalidateRect)
      window.addEventListener('scroll', invalidateRect, true)
      document.addEventListener('fullscreenchange', invalidateRect)
      document.addEventListener('visibilitychange', releaseInput)
      canvas.focus()
    }

    const startWisp = async (description: WispDescription) => {
      if (!preferRelay || relay || disposed) return
      try {
        relay = new RemoteWisp(description, {
          onVideo: (data) => {
            if (data[0] === 255) return
            relayBytes += data.length
            onVideoBytes(data)
          },
          onInput: () => {},
          onOpen: () => {
            if (disposed) return
            relayActive = true
            routeRef.current = 'wisp'
            hostJoined = true
            window.clearTimeout(waitingTimeout)
            setNotice(`Using the secure relay on this network (${relay?.transport ?? 'WebTransport'}).`)
            wire(); sendControl(CTRL_QUALITY, settings.quality); sendControl(CTRL_FPS, settings.fps)
            relay?.ping()
          },
          onError: fail,
        })
        relay.onRoundTrip = (milliseconds) => { relayRtt = milliseconds }
        wispRef.current = relay
        await relay.connect()
      } catch (error) {
        fail(error instanceof Error ? error.message : 'Secure relay could not start.')
      }
    }

    pc.ondatachannel = (e) => {
      if (disposed || preferRelay) { e.channel.close(); return }
      if (e.channel.label === 'video' && !relayActive) { e.channel.binaryType = 'arraybuffer'; e.channel.onmessage = onVideo }
      if (e.channel.label === 'input' && !relayActive) {
        inputRef.current = e.channel
        e.channel.binaryType = 'arraybuffer'
        e.channel.onmessage = (event) => {
          if (!(event.data instanceof ArrayBuffer)) return
          const sample = roundTrip.receive(new Uint8Array(event.data))
          if (sample !== null) directRtt = sample
        }
        e.channel.onopen = () => {
          if (disposed) return
          hostJoined = true
          window.clearTimeout(waitingTimeout)
          routeRef.current = 'direct'
          if (relayActive) {
            relayActive = false
            relay?.close(); relay = undefined; wispRef.current = null
          }
          sendControl(CTRL_QUALITY, settings.quality); sendControl(CTRL_FPS, settings.fps)
          send(roundTrip.packet().buffer as ArrayBuffer)
        }
        wire()
      }
    }
    pc.onicecandidate = (e) => { if (e.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'candidate', data: e.candidate })) }
    pc.onconnectionstatechange = () => {
      if (disposed || preferRelay) return
      if (pc.connectionState === 'connected') setConnectionState('connected')
      if (pc.connectionState === 'disconnected') setConnectionState('degraded')
      if (pc.connectionState === 'failed') fail('The connection was interrupted. Check that the desktop app is still open, then try again.')
    }
    ws.onopen = () => { ws.send(JSON.stringify({ type: 'join', room: r, role: 'viewer', token: c, relay: preferRelay })) }
    ws.onerror = () => fail('Could not reach the signaling service. Check your connection and try again.')
    ws.onclose = () => {
      if (!relayActive && (!inputRef.current || inputRef.current.readyState !== 'open')) fail('The signaling connection closed. Reconnect to pair with your computer.')
    }
    const signalingKeepalive = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'keepalive' }))
    }, 20000)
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
        } else if (m.type === 'peer-joined') {
          hostJoined = true
          window.clearTimeout(waitingTimeout)
        }
        else if (m.type === 'peer-left') fail('The host went offline. Open the desktop app on your computer to reconnect.')
        else if (m.type === 'error') {
          const detail = typeof m.data === 'string' ? m.data : 'Pairing failed. Check your room and code.'
          // Transport mismatch: the computer uses a different mode. Match it once, automatically.
          if (/mismatch|transport/i.test(detail) && !autoFlipRef.current) {
            autoFlipRef.current = true
            const flipped = !relayRef.current
            relayRef.current = flipped
            setUseRelay(flipped)
            setNotice('Matching your computer’s connection…')
            window.setTimeout(() => connectRef.current(r, c), 200)
          } else fail(detail)
        }
      } catch (error) { console.error('Desktop pairing failed:', error); fail('Pairing failed. Check your room and code, then try again.') }
    }

    let lastBytes = 0, lastT = performance.now()
    const timer = window.setInterval(async () => {
      const now = performance.now(), dt = (now - lastT) / 1000; lastT = now
      const fps = S.frames / Math.max(dt, 0.001); S.frames = 0
      const dec = S.decN ? S.decSum / S.decN : 0; S.decSum = 0; S.decN = 0
      let rttMs: number | null = null, bps = 0, path = '–'
      roundTrip.expire(5000)
      if (!relayActive && inputRef.current?.readyState === 'open') send(roundTrip.packet().buffer as ArrayBuffer)
      if (relayActive) {
        rttMs = relayRtt
        bps = relayBytes * 8 / Math.max(dt, 0.001)
        relayBytes = 0
        path = `Relay (${relay?.transport ?? 'WebTransport'})`
        relay?.ping()
      } else try {
        rttMs = directRtt
        const rep = await pc.getStats()
        let bytes: number | null = null, localType: string | null = null, remoteType: string | null = null
        rep.forEach((x) => {
          if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') {
            if (typeof x.bytesReceived === 'number') bytes = x.bytesReceived
            rep.forEach((c2) => { if (c2.id === x.localCandidateId) localType = c2.candidateType; if (c2.id === x.remoteCandidateId) remoteType = c2.candidateType })
          }
          if (x.type === 'transport' && typeof x.bytesReceived === 'number') bytes = x.bytesReceived
        })
        if (bytes != null) { const d = bytes - lastBytes; lastBytes = bytes; if (d >= 0) bps = (d * 8) / Math.max(dt, 0.001) }
        if (localType) path = (localType === 'relay' || remoteType === 'relay') ? 'relay (TURN)' : (localType === 'host' && remoteType === 'host') ? 'LAN (direct)' : 'P2P (STUN)'
      } catch (error) { if (!disposed) console.warn('Desktop statistics unavailable:', error) }
      if (!disposed) setHud({ fps, rtt: rttMs, dec, bps, path })
    }, 1000)

    const closeSession = () => {
      if (disposed) return
      disposed = true
      window.clearTimeout(waitingTimeout)
      window.clearInterval(timer)
      window.clearInterval(signalingKeepalive)
      if (moveRaf) { window.cancelAnimationFrame(moveRaf); moveRaf = 0 }
      pendingMove = null
      canvas.removeEventListener('mousemove', onMove); canvas.removeEventListener('mousedown', onBtn); canvas.removeEventListener('mouseup', onBtn)
      releaseInput()
      canvas.removeEventListener('mouseleave', releaseInput)
      canvas.removeEventListener('contextmenu', onCtx); canvas.removeEventListener('wheel', onWheel); canvas.removeEventListener('keydown', onKey); canvas.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', releaseInput)
      window.removeEventListener('resize', invalidateRect)
      window.removeEventListener('scroll', invalidateRect, true)
      document.removeEventListener('fullscreenchange', invalidateRect)
      document.removeEventListener('visibilitychange', releaseInput)
      roundTrip.clear()
      pc.onconnectionstatechange = null; pc.onicecandidate = null; pc.ondatachannel = null
      ws.onmessage = null; ws.onclose = null; ws.onerror = null; ws.onopen = null
      inputRef.current = null
      relay?.close(); relay = undefined; wispRef.current = null
      pc.close(); ws.close()
    }
    cleanupRef.current = closeSession
  }, [disconnect, sendControl, settings.fps, settings.quality])

  connectRef.current = connect

  const startSession = useCallback((r: string, c: string, nm: string) => {
    r = r.trim(); c = c.trim()
    if (!r || !c) { setError('Enter the room and code shown in the desktop app.'); return }
    autoFlipRef.current = false // allow one automatic transport match per user-initiated connect
    setRoom(r); setCode(c); setName(nm.trim())
    rememberPc(r, nm.trim())
    connect(r, c)
  }, [connect, rememberPc])

  // auto-connect from a host QR / link (?room=&code=)
  useEffect(() => {
    if (qp('room')) {
      if (qp('code')) connect(qp('room'), qp('code'))
      const url = new URL(window.location.href)
      url.searchParams.delete('code')
      history.replaceState(null, '', url)
    }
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
    codes.forEach((code) => gamepadActionsRef.current?.key(code as GamepadKey, true))
    setTimeout(() => [...codes].reverse().forEach((code) => gamepadActionsRef.current?.key(code as GamepadKey, false)), 60)
  }

  useEffect(() => {
    const root = stageRef.current?.closest('.remote')
    if (!(root instanceof HTMLElement)) return
    const pointer = { x: 32768, y: 32768 }
    const position = (x: number, y: number): [number, number] => [Math.max(0, Math.min(65535, Math.round(x))), Math.max(0, Math.min(65535, Math.round(y)))]
    gamepadActionsRef.current = {
      connected: () => connectedRef.current,
      pointer: (x, y, scrollX, scrollY) => {
        const next = position(pointer.x + x * 65.535, pointer.y + y * 65.535)
        pointer.x = next[0]; pointer.y = next[1]
        setGamepadCursor({ x: next[0] / 655.35, y: next[1] / 655.35, active: true })
        const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, 1); d.setUint16(1, next[0]); d.setUint16(3, next[1]); sendControlPacket(d.buffer)
        if (scrollX || scrollY) {
          const scroll = new DataView(new ArrayBuffer(5)); scroll.setUint8(0, 3); scroll.setInt16(1, -Math.sign(scrollX)); scroll.setInt16(3, -Math.sign(scrollY)); sendControlPacket(scroll.buffer)
        }
      },
      click: (right, down) => {
        const d = new DataView(new ArrayBuffer(7)); d.setUint8(0, 2); d.setUint8(1, right ? 1 : 0); d.setUint8(2, down ? 1 : 0); d.setUint16(3, pointer.x); d.setUint16(5, pointer.y); sendControlPacket(d.buffer)
      },
      key: (key, down) => {
        const index = keyIndex[key]; if (index === undefined) return
        const d = new DataView(new ArrayBuffer(6)); d.setUint8(0, 4); d.setUint8(1, down ? 1 : 0); d.setUint32(2, index); sendControlPacket(d.buffer)
      },
      back: () => { if (connectedRef.current) disconnect(); else setStep((current) => Math.max(0, current - 1)) },
      fullscreen: () => { void toggleFullscreen() },
      settings: () => setShowSettings((current) => !current),
      available: setGamepadAvailable,
    }
    const stop = connectGamepad(root, gamepadActionsRef.current)
    return () => { stop(); gamepadActionsRef.current = null }
  }, [disconnect, sendControlPacket])

  const removePc = (id: string) => setPcs((prev) => { const n = prev.filter((p) => p.id !== id); save('rd-pcs', n); return n })
  const fmtBps = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} Mbps` : `${(b / 1e3).toFixed(0)} kbps`)
  const cursorCss: Record<CursorMode, string> = {
    remote: 'none',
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
            <div className="rd-session-name"><strong>{name || room}</strong></div>
            <details className="rd-keys">
              <summary><Keyboard aria-hidden="true" /> Send keys</summary>
              <div className="rd-keys__menu">
              <button onClick={() => combo(['ControlLeft', 'AltLeft', 'Delete'])} title="Secure attention prompts may require physical input on the host">Ctrl+Alt+Del</button>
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
            {gamepadAvailable && gamepadCursor.active && <span className="rd-gamepad-cursor" aria-hidden="true" style={{ left: `${gamepadCursor.x}%`, top: `${gamepadCursor.y}%` }} />}
            <canvas
              ref={canvasRef}
              className={`rd-screen rd-screen--${settings.fit}`}
              width={1280}
              height={720}
              tabIndex={0}
              aria-label="Remote computer screen"
              style={{ cursor: cursorCss[settings.cursor] }}
            />
            {(!hasFrame || error || connectionState === 'degraded') && (
              <div className="rd-session-empty" role={error ? 'alert' : 'status'}>
                <div className="rd-hero-icon"><Monitor aria-hidden="true" /></div>
                <h2>{error ? 'Connection needs attention' : connectionState === 'degraded' ? 'Reconnecting' : 'Connecting to your computer'}</h2>
                <p>{error || connectionState === 'degraded' ? error || 'The network connection was interrupted. Waiting for it to recover.' : 'Keep the desktop app open. Your screen will appear here once pairing is complete.'}</p>
                <button className="rd-ghost" onClick={() => connect(room, code)}><RefreshCw aria-hidden="true" /> {error ? 'Try again' : 'Retry connection'}</button>
              </div>
            )}
            {settings.hud && (
              <details className="rd-hud">
                <summary><Activity aria-hidden="true" /><span>{hud.fps.toFixed(0)} fps</span><span>{hud.rtt == null ? 'RTT —' : `${hud.rtt.toFixed(0)} ms RTT`}</span></summary>
                <dl>
                  <div><dt>Decode</dt><dd>{hud.dec.toFixed(1)} ms</dd></div>
                  <div><dt>Received</dt><dd>{fmtBps(hud.bps)}</dd></div>
                  <div><dt>Host round trip</dt><dd>{hud.rtt == null ? 'No response' : `${hud.rtt.toFixed(1)} ms`}</dd></div>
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
                    onChange={(e) => { const v = +e.target.value; updateSettings((s) => ({ ...s, quality: v })); sendControl(CTRL_QUALITY, v) }} />
                </label>
                <label className="rd-row">
                  <span>Frame rate <em>{settings.fps} fps</em></span>
                  <input type="range" min={10} max={60} step={5} value={settings.fps}
                    onChange={(e) => { const v = +e.target.value; updateSettings((s) => ({ ...s, fps: v })); sendControl(CTRL_FPS, v) }} />
                </label>
                <div className="rd-row">
                  <span>Fit</span>
                  <div className="rd-seg">
                    {(['fit', 'actual', 'stretch'] as Fit[]).map((f) => (
                      <button key={f} aria-pressed={settings.fit === f} className={settings.fit === f ? 'on' : ''} onClick={() => updateSettings((s) => ({ ...s, fit: f }))}>{f}</button>
                    ))}
                  </div>
                </div>
                <div className="rd-row">
                  <span>Cursor</span>
                  <div className="rd-seg">
                    {(['remote', 'crosshair', 'dot', 'hidden'] as CursorMode[]).map((c) => (
                      <button key={c} aria-pressed={settings.cursor === c} className={settings.cursor === c ? 'on' : ''} onClick={() => updateSettings((s) => ({ ...s, cursor: c }))}>{c === 'remote' ? 'Remote OS' : c}</button>
                    ))}
                  </div>
                </div>
                <div className="rd-row rd-row--toggle">
                  <span id="rd-hud-label">Show stats overlay</span>
                  <button type="button" role="switch" aria-checked={settings.hud} aria-labelledby="rd-hud-label" className={`rd-toggle ${settings.hud ? 'on' : ''}`} onClick={() => updateSettings((s) => ({ ...s, hud: !s.hud }))}><span /></button>
                </div>
                <button className="rd-reconnect" onClick={() => connect(room, code)}><RefreshCw aria-hidden="true" /> Reconnect</button>
              </aside>
            )}
          </div>
        </section>
  )

  // ===== HOME (device manager) =====
  const steps = ['Download', 'Pair', 'Start']
  return (
    <main className="remote">
      {sessionView}
      <div className="rd-wrap" hidden={connected}>
        <header className="rd-header">
          <div className="rd-breadcrumb"><Monitor aria-hidden="true" /><strong>Remote desktop</strong></div>
          <span className="rd-badge"><ShieldCheck aria-hidden="true" /> Host approval required</span>
          {gamepadAvailable && <span className="rd-badge"><Gamepad2 aria-hidden="true" /> Controller ready</span>}
        </header>
        {error && <p className="rd-error" role="alert">{error}</p>}
        {pcs.length > 0 && (
          <section className="rd-saved">
            <div className="rd-section-heading"><h2>Your computers</h2><span>Access codes are never saved</span></div>
            <div className="rd-saved__grid">
              {pcs.map((p) => (
                <div key={p.id} className="rd-savedcard">
                  <button className="rd-savedcard__connect" onClick={() => { setRoom(p.room); setName(p.name); setCode(''); setStep(1) }}>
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
                <p className="rd-xbox-note"><Gamepad2 aria-hidden="true" /><span><strong>Using Xbox?</strong> Open this page in Microsoft Edge, or build the x64 UWP viewer from the <a href="/downloads/abstract-xbox-viewer.zip" download>Xbox viewer project</a>. Left stick moves, right stick scrolls, A clicks, X right-clicks, and Y opens settings.</span></p>
                <p className="rd-panel__p">Install Abstract Remote on the computer you want to control. Keep it open while you connect.</p>
                <div className="rd-cards">
                  <DownloadCard os="macOS" note="Apple Silicon · macOS 11+" href="/downloads/rd-macos.dmg" />
                  <DownloadCard os="Linux" note="x86-64 · X11 desktop" href="/downloads/rd-linux.tar.gz" />
                  <DownloadCard os="Windows" note="x86-64 · Windows 10+" href="/downloads/rd-windows.zip" />
                </div>
                <p className="rd-firstrun">
                  <ShieldCheck aria-hidden="true" />
                  <span><strong>First launch</strong> — the apps aren’t code-signed yet, so your OS may warn you.
                    {' '}<strong>macOS:</strong> if it says “damaged”, right-click the app → <em>Open</em> (or run <code>xattr -cr "/Applications/Abstract Remote.app"</code>).
                    {' '}<strong>Windows:</strong> on the SmartScreen prompt, click <em>More info</em> → <em>Run anyway</em>.</span>
                </p>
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
                  <label className="rd-row rd-row--toggle"><span id="rd-relay-label">Use secure relay</span><button type="button" role="switch" aria-checked={useRelay} aria-labelledby="rd-relay-label" className={`rd-toggle ${useRelay ? 'on' : ''}`} onClick={() => setUseRelay((current) => !current)}><span /></button></label>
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
