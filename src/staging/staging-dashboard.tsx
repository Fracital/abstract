import { useEffect, useRef, useState, type ReactElement } from 'react'
import { adminOps, type OperationsOverview, type RevPublisher } from '../admin-ops-api'
import { loadScript } from '../proxy'
import './staging.css'

// Staging runs as a management dashboard only (no proxy app). The shell is a
// shadcn-style dashboard-shell rebuilt in plain CSS. Routes are real paths and rely
// on the server's SPA fallback (findStaticFile): / overview, /demo showcase,
// /rev rev.iq, /terminal root shell.

type Route = { path: string; label: string; icon: ReactElement }

const ROUTES: Route[] = [
  { path: '/', label: 'Overview', icon: grid() },
  { path: '/rev', label: 'Rev.iq', icon: coins() },
  { path: '/terminal', label: 'Terminal', icon: term() },
  { path: '/demo', label: 'Demo', icon: spark() },
]

function useTheme() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return (localStorage.getItem('sd:theme') as 'dark' | 'light') || 'dark'
    } catch {
      return 'dark'
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('sd:theme', theme)
    } catch {}
  }, [theme])
  return [theme, setTheme] as const
}

function usePath() {
  const [path, setPath] = useState(() => window.location.pathname)
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = (next: string) => {
    if (next !== window.location.pathname) window.history.pushState(null, '', next)
    setPath(next)
  }
  return [path, go] as const
}

export default function StagingDashboard() {
  const [theme, setTheme] = useTheme()
  const [path, go] = usePath()
  const active = ROUTES.find((r) => r.path === path) ?? ROUTES[0]

  return (
    <div className="sd" data-theme={theme}>
      <aside className="sd__side">
        <div className="sd__brand">
          <span className="sd__brand-logo">A</span>
          <div>
            abstract
            <div className="sd__brand-sub">management · staging</div>
          </div>
        </div>
        <nav className="sd__nav">
          <div className="sd__nav-label">Platform</div>
          {ROUTES.map((r) => (
            <button
              key={r.path}
              type="button"
              className={`sd__nav-item${r.path === active.path ? ' sd__nav-item--active' : ''}`}
              onClick={() => go(r.path)}
            >
              {r.icon}
              {r.label}
            </button>
          ))}
        </nav>
        <div className="sd__side-foot">
          <span className="sd__dot" />
          staging · :8081
        </div>
      </aside>

      <div className="sd__main">
        <header className="sd__topbar">
          <span className="sd__crumb">
            Dashboard / <strong>{active.label}</strong>
          </span>
          <span className="sd__spacer" />
          <span className="sd__pill">
            <span className="sd__dot" /> live
          </span>
          <button
            type="button"
            className="sd__icon-btn"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? sun() : moon()}
          </button>
        </header>

        <main className="sd__content">
          {active.path === '/' && <Overview />}
          {active.path === '/rev' && <RevIq />}
          {active.path === '/terminal' && <Terminal />}
          {active.path === '/demo' && <Demo />}
        </main>
      </div>
    </div>
  )
}

function AuthHint({ error }: { error: string }) {
  const unauth = /sign in|owner|admin|401|403/i.test(error)
  return (
    <p className={unauth ? 'sd__note' : 'sd__error'}>
      {unauth ? 'Sign in with your owner account on this domain to load live data.' : error}
    </p>
  )
}

function Overview() {
  const [data, setData] = useState<OperationsOverview | null>(null)
  const [error, setError] = useState('')
  const load = () =>
    adminOps
      .overview()
      .then((d) => {
        setData(d)
        setError('')
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'failed to load'))
  useEffect(() => {
    load()
    const t = window.setInterval(load, 15_000)
    return () => window.clearInterval(t)
  }, [])

  const mem = data ? Math.round(data.server.memory.rss / 1024 / 1024) : 0
  const heap = data ? Math.round(data.server.memory.heapUsed / 1024 / 1024) : 0
  const uptime = data ? fmtUptime(data.server.uptimeSeconds) : '—'

  return (
    <>
      <div className="sd__page-head">
        <h1 className="sd__h1">Overview</h1>
        <p className="sd__sub">Live health of the staging application server.</p>
      </div>
      {error && <AuthHint error={error} />}
      <div className="sd__grid sd__grid--4">
        <Stat title="Uptime" value={uptime} sub={data ? `node ${data.server.node}` : ''} />
        <Stat title="Memory (RSS)" value={`${mem} MB`} sub={`${heap} MB heap`} />
        <Stat
          title="Wisp connections"
          value={data ? String(data.server.wisp.activeConnections) : '—'}
          sub={data ? `${data.server.wisp.totalConnections} total` : ''}
        />
        <Stat
          title="Providers"
          value={data ? `${Number(data.providers.cloudflare) + Number(data.providers.spaceship)}/2` : '—'}
          sub="Cloudflare · Spaceship"
        />
      </div>

      <div className="sd__grid sd__grid--2" style={{ marginTop: 16 }}>
        <div className="sd__card">
          <div className="sd__card-head">
            <span className="sd__card-title">Memory trend (sample)</span>
          </div>
          <AreaChart seed={mem || 42} />
        </div>
        <div className="sd__card">
          <div className="sd__card-head">
            <span className="sd__card-title">Services</span>
            <button type="button" className="sd__btn" onClick={load}>
              Refresh
            </button>
          </div>
          <table className="sd__table">
            <tbody>
              <ServiceRow name="Application server" ok detail={data ? 'listening :8081' : '…'} />
              <ServiceRow name="Cloudflare" ok={!!data?.providers.cloudflare} detail="DNS · cache" />
              <ServiceRow name="Spaceship" ok={!!data?.providers.spaceship} detail="domains" />
              <ServiceRow
                name="Wisp relay"
                ok={!!data?.server.wisp.enabled}
                detail={data?.server.wisp.enabled ? 'accepting' : 'paused'}
              />
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}

function ServiceRow({ name, ok, detail }: { name: string; ok: boolean; detail: string }) {
  return (
    <tr>
      <td style={{ fontWeight: 600 }}>{name}</td>
      <td className="sd__muted">{detail}</td>
      <td style={{ textAlign: 'right' }}>
        <span className={`sd__badge ${ok ? 'sd__badge--ok' : 'sd__badge--warn'}`}>{ok ? 'ok' : 'off'}</span>
      </td>
    </tr>
  )
}

function RevIq() {
  const [rows, setRows] = useState<RevPublisher[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    adminOps
      .revPublishers()
      .then(({ publishers }) => {
        setRows(publishers)
        setError('')
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'failed to load'))
  }, [])
  return (
    <>
      <div className="sd__page-head">
        <h1 className="sd__h1">Rev.iq publishers</h1>
        <p className="sd__sub">Domains serving the rev.iq ad tag. {rows.length ? `${rows.length} enrolled.` : ''}</p>
      </div>
      {error && <AuthHint error={error} />}
      <div className="sd__card">
        <table className="sd__table">
          <thead>
            <tr>
              <th>Domain</th>
              <th>ads.txt</th>
              <th style={{ textAlign: 'right' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.host}>
                <td style={{ fontWeight: 600 }}>{p.host}</td>
                <td>
                  <a className="sd__muted" href={p.adsTxt} target="_blank" rel="noreferrer">
                    ads.txt
                  </a>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <span className="sd__badge sd__badge--ok">enrolled</span>
                </td>
              </tr>
            ))}
            {!rows.length && !error && (
              <tr>
                <td colSpan={3} className="sd__muted">
                  Loading…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Terminal() {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'closed'>('idle')
  const [error, setError] = useState('')
  const sidRef = useRef<string | null>(null)
  const esRef = useRef<EventSource | null>(null)
  const termRef = useRef<{ write: (d: Uint8Array) => void; dispose: () => void } | null>(null)

  const teardown = () => {
    esRef.current?.close()
    esRef.current = null
    if (sidRef.current) fetch(`/api/admin/ops/terminal/stop?sid=${sidRef.current}`, { method: 'POST' }).catch(() => {})
    sidRef.current = null
    termRef.current?.dispose()
    termRef.current = null
  }
  useEffect(() => () => teardown(), [])

  const connect = async () => {
    setError('')
    setStatus('connecting')
    try {
      if (!document.querySelector('link[data-xterm]')) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = 'https://cdnjs.cloudflare.com/ajax/libs/xterm/5.3.0/css/xterm.min.css'
        link.dataset.xterm = '1'
        document.head.append(link)
      }
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xterm/5.3.0/xterm.min.js')
      const Ctor = (window as unknown as { Terminal?: new (o?: unknown) => any }).Terminal
      if (!Ctor) throw new Error('could not load terminal library')
      const res = await fetch('/api/admin/ops/terminal/start', { method: 'POST' })
      const payload = await res.json().catch(() => null)
      if (!res.ok) throw new Error(payload?.error ?? `server answered ${res.status}`)
      const sid = payload.id as string
      sidRef.current = sid
      const term = new Ctor({ fontSize: 13, fontFamily: 'JetBrains Mono, monospace', cursorBlink: true, theme: { background: '#0b0b0d' } })
      termRef.current = term
      if (host.current) {
        host.current.innerHTML = ''
        term.open(host.current)
        term.focus()
      }
      term.onData((d: string) => {
        const bytes = new TextEncoder().encode(d)
        let bin = ''
        for (const b of bytes) bin += String.fromCharCode(b)
        fetch(`/api/admin/ops/terminal/input?sid=${sid}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ data: btoa(bin) }),
        }).catch(() => {})
      })
      const es = new EventSource(`/api/admin/ops/terminal/stream?sid=${sid}`)
      esRef.current = es
      es.onmessage = (e) => {
        const bin = atob(e.data)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        term.write(bytes)
      }
      es.addEventListener('exit', () => {
        setStatus('closed')
        es.close()
      })
      setStatus('live')
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'could not open shell')
      setStatus('idle')
      teardown()
    }
  }

  return (
    <>
      <div className="sd__page-head">
        <h1 className="sd__h1">VPS terminal</h1>
        <p className="sd__sub">Owner-only root shell on the host. Sessions close on idle (10 min) or when you leave.</p>
      </div>
      <div className="sd__card">
        <div className="sd__card-head">
          <span className="sd__card-title">Shell</span>
          {status === 'live' ? (
            <button
              type="button"
              className="sd__btn"
              onClick={() => {
                teardown()
                setStatus('closed')
              }}
            >
              Close
            </button>
          ) : (
            <button type="button" className="sd__btn sd__btn--primary" onClick={connect} disabled={status === 'connecting'}>
              {status === 'connecting' ? 'Opening…' : 'Open shell'}
            </button>
          )}
        </div>
        {error && <AuthHint error={error} />}
        <div className="sd__term-host" ref={host}>
          {status !== 'live' && <p className="sd__muted">Open a shell to get a root terminal on the staging host.</p>}
        </div>
        <p className="sd__note">Warning: runs as root on the live staging server. There is no undo.</p>
      </div>
    </>
  )
}

// A static shadcn-style management showcase (the dashboard-shell demo).
function Demo() {
  const rows = [
    { id: 'INV-2043', who: 'arizonahealthcare…', plan: 'Pro', amount: '$96.00', status: 'paid' },
    { id: 'INV-2042', who: 'excellencelibrary…', plan: 'Basic', amount: '$48.00', status: 'paid' },
    { id: 'INV-2041', who: 'estheticsbyabby…', plan: 'Pro', amount: '$96.00', status: 'pending' },
    { id: 'INV-2040', who: 'honestmechanic…', plan: 'Free', amount: '$0.00', status: 'trial' },
    { id: 'INV-2039', who: 'mailfriends…', plan: 'Basic', amount: '$48.00', status: 'paid' },
  ]
  return (
    <>
      <div className="sd__page-head">
        <h1 className="sd__h1">Demo</h1>
        <p className="sd__sub">A sample management dashboard built from the shadcn dashboard-shell.</p>
      </div>
      <div className="sd__grid sd__grid--4">
        <Stat title="Revenue" value="$12,480" delta="+12.4%" up />
        <Stat title="Active sites" value="25" delta="+3" up />
        <Stat title="Sessions" value="48.2k" delta="+8.1%" up />
        <Stat title="Churn" value="1.9%" delta="-0.4%" up={false} />
      </div>
      <div className="sd__grid sd__grid--2" style={{ marginTop: 16 }}>
        <div className="sd__card">
          <div className="sd__card-head">
            <span className="sd__card-title">Traffic (14 days)</span>
            <span className="sd__delta sd__delta--up">+8.1%</span>
          </div>
          <AreaChart seed={63} />
        </div>
        <div className="sd__card">
          <div className="sd__card-head">
            <span className="sd__card-title">Plan mix</span>
          </div>
          <Bars />
        </div>
      </div>
      <div className="sd__card" style={{ marginTop: 16 }}>
        <div className="sd__card-head">
          <span className="sd__card-title">Recent invoices</span>
          <button type="button" className="sd__btn">
            Export
          </button>
        </div>
        <table className="sd__table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Account</th>
              <th>Plan</th>
              <th>Amount</th>
              <th style={{ textAlign: 'right' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ fontWeight: 600 }}>{r.id}</td>
                <td className="sd__muted">{r.who}</td>
                <td>{r.plan}</td>
                <td>{r.amount}</td>
                <td style={{ textAlign: 'right' }}>
                  <span
                    className={`sd__badge ${r.status === 'paid' ? 'sd__badge--ok' : r.status === 'pending' ? 'sd__badge--warn' : 'sd__badge--muted'}`}
                  >
                    {r.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Stat({ title, value, sub, delta, up }: { title: string; value: string; sub?: string; delta?: string; up?: boolean }) {
  return (
    <div className="sd__card">
      <div className="sd__card-head">
        <span className="sd__card-title">{title}</span>
        {delta && <span className={`sd__delta ${up ? 'sd__delta--up' : 'sd__delta--down'}`}>{delta}</span>}
      </div>
      <div className="sd__stat">{value}</div>
      {sub && <div className="sd__stat-sub">{sub}</div>}
    </div>
  )
}

function AreaChart({ seed }: { seed: number }) {
  const pts = Array.from({ length: 24 }, (_, i) => {
    const v = 0.5 + 0.35 * Math.sin(i / 2.3 + seed / 20) + 0.12 * Math.sin(i / 0.8 + seed)
    return Math.max(0.05, Math.min(0.95, v))
  })
  const w = 520
  const h = 180
  const step = w / (pts.length - 1)
  const line = pts.map((p, i) => `${i * step},${h - p * h}`).join(' ')
  const area = `0,${h} ${line} ${w},${h}`
  return (
    <svg className="sd__chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id="sdFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.22" />
          <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill="url(#sdFill)" />
      <polyline points={line} fill="none" stroke="hsl(var(--primary))" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Bars() {
  const data = [
    { label: 'Free', v: 0.42 },
    { label: 'Basic', v: 0.78 },
    { label: 'Pro', v: 1 },
  ]
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, height: 180, padding: '8px 4px' }}>
      {data.map((d) => (
        <div key={d.label} style={{ flex: 1, textAlign: 'center' }}>
          <div
            style={{
              height: `${d.v * 140}px`,
              background: 'hsl(var(--primary))',
              borderRadius: 'calc(var(--radius) - 3px)',
              opacity: 0.85,
            }}
          />
          <div className="sd__muted" style={{ marginTop: 8, fontSize: 12 }}>
            {d.label}
          </div>
        </div>
      ))}
    </div>
  )
}

function fmtUptime(seconds: number) {
  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}

/* icons */
function icon(children: ReactElement) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}
function grid() {
  return icon(
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>,
  )
}
function coins() {
  return icon(
    <>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </>,
  )
}
function term() {
  return icon(
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </>,
  )
}
function spark() {
  return icon(<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />)
}
function sun() {
  return icon(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19" />
    </>,
  )
}
function moon() {
  return icon(<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />)
}
