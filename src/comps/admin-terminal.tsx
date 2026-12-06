import { useEffect, useRef, useState } from 'react'
import { loadScript } from '../proxy'

// Owner-only root shell on the server host. xterm.js is loaded from a CDN only when
// this panel opens, so it adds nothing to the main bundle. Output arrives over SSE;
// keystrokes are POSTed back. The server enforces owner auth, a session cap, and an
// idle timeout — this component only draws the terminal and relays bytes.

const XTERM_VERSION = '5.3.0'
const XTERM_JS = `https://cdnjs.cloudflare.com/ajax/libs/xterm/${XTERM_VERSION}/xterm.min.js`
const XTERM_CSS = `https://cdnjs.cloudflare.com/ajax/libs/xterm/${XTERM_VERSION}/css/xterm.min.css`

type XTerm = {
  open: (el: HTMLElement) => void
  write: (data: Uint8Array | string) => void
  onData: (cb: (data: string) => void) => void
  focus: () => void
  dispose: () => void
}

function loadCss(href: string) {
  if (document.querySelector(`link[href="${href}"]`)) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  document.head.append(link)
}

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fromBase64(b64: string) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function AdminTerminal() {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'closed'>('idle')
  const [error, setError] = useState('')
  const sidRef = useRef<string | null>(null)
  const termRef = useRef<XTerm | null>(null)
  const esRef = useRef<EventSource | null>(null)

  const teardown = () => {
    esRef.current?.close()
    esRef.current = null
    if (sidRef.current) {
      navigator.sendBeacon?.(`/api/admin/ops/terminal/stop?sid=${sidRef.current}`) ||
        fetch(`/api/admin/ops/terminal/stop?sid=${sidRef.current}`, { method: 'POST' }).catch(() => {})
    }
    sidRef.current = null
    termRef.current?.dispose()
    termRef.current = null
  }

  useEffect(() => () => teardown(), [])

  const connect = async () => {
    setError('')
    setStatus('connecting')
    try {
      loadCss(XTERM_CSS)
      await loadScript(XTERM_JS)
      const Ctor = (window as unknown as { Terminal?: new (opts?: unknown) => XTerm }).Terminal
      if (!Ctor) throw new Error('could not load the terminal library')
      const started = await fetch('/api/admin/ops/terminal/start', { method: 'POST' })
      const payload = await started.json().catch(() => null)
      if (!started.ok) throw new Error(payload?.error ?? `server answered ${started.status}`)
      const sid = payload.id as string
      sidRef.current = sid

      const term = new Ctor({ fontSize: 13, fontFamily: 'JetBrains Mono, ui-monospace, monospace', cursorBlink: true, theme: { background: '#0b0b0d' } })
      termRef.current = term
      if (host.current) {
        host.current.innerHTML = ''
        term.open(host.current)
        term.focus()
      }
      term.onData((data) => {
        fetch(`/api/admin/ops/terminal/input?sid=${sid}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ data: toBase64(data) }),
        }).catch(() => {})
      })

      const es = new EventSource(`/api/admin/ops/terminal/stream?sid=${sid}`)
      esRef.current = es
      es.onmessage = (event) => term.write(fromBase64(event.data))
      es.addEventListener('exit', (event) => {
        term.write(`\r\n\x1b[90m— ${JSON.parse((event as MessageEvent).data)} —\x1b[0m\r\n`)
        setStatus('closed')
        es.close()
      })
      es.onerror = () => { if (status !== 'closed') setStatus('closed') }
      setStatus('live')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'could not open the shell')
      setStatus('idle')
      teardown()
    }
  }

  const disconnect = () => {
    teardown()
    setStatus('closed')
  }

  return (
    <div className="admin-ops">
      <section className="settings__card admin-ops__panel">
        <div className="admin-ops__panel-head">
          <div>
            <h2 className="settings__card-header">VPS terminal</h2>
            <p className="admin-ops__subtext">A live root shell on the server host. Owner only. Sessions close on idle (10&nbsp;min) and when you leave this tab.</p>
          </div>
          {status === 'live'
            ? <button type="button" className="admin__chip" onClick={disconnect}>Close shell</button>
            : <button type="button" className="admin__chip" onClick={connect} disabled={status === 'connecting'}>{status === 'connecting' ? 'Opening…' : 'Open shell'}</button>}
        </div>
        {error && <p className="admin__error">{error}</p>}
        <div className={`admin-terminal${status === 'live' ? ' admin-terminal--live' : ''}`} ref={host}>
          {status !== 'live' && <p className="admin__empty">{status === 'closed' ? 'Shell closed. Open a new one to continue.' : 'Open a shell to get a root terminal on the server.'}</p>}
        </div>
        <p className="admin__hint">Warning: this runs commands as root on the live server. There is no undo.</p>
      </section>
    </div>
  )
}
