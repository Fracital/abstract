import { useState, type FormEvent } from 'react'
import { LinkIcon, PlayIcon, RobloxIcon, UserIcon } from './icons'
import './roblox.css'

// A running robloxWebport (e.g. https://localhost:9989). Without it there's nowhere to launch.
const WEBPORT = (import.meta.env.VITE_ROBLOX_URL ?? '').replace(/\/+$/, '')

const POPULAR = [
  { id: 189707, name: 'Natural Disaster Survival' },
  { id: 1962086868, name: 'Tower of Hell' },
  { id: 142823291, name: 'Murder Mystery 2' },
  { id: 192800, name: 'Work at a Pizza Place' },
  { id: 286090429, name: 'Arsenal' },
  { id: 606849621, name: 'Jailbreak' },
]

const placeIdOf = (input: string) => {
  const text = input.trim()
  if (/^\d{1,19}$/.test(text)) return text
  return text.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i)?.[1] ?? text.match(/[?&](?:placeId|gid|id)=(\d+)/i)?.[1] ?? null
}

// Scramjet keeps the cookies it captured (including HttpOnly ones like .ROBLOSECURITY) in
// IndexedDB: db "$scramjet", store "cookies", key "cookies" -> a map of `domain@path@name`.
// After the user signs into roblox.com through the proxy, their cookie is in there.
async function robloxCookie(): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open('$scramjet')
    } catch {
      return resolve(null)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
  })
  if (!db) return null
  try {
    const jar = await new Promise<Record<string, { name?: string; value?: string }> | null>((resolve) => {
      let tx: IDBTransaction
      try {
        tx = db.transaction('cookies', 'readonly')
      } catch {
        return resolve(null)
      }
      const request = tx.objectStore('cookies').get('cookies')
      request.onsuccess = () => resolve(request.result ?? null)
      request.onerror = () => resolve(null)
    })
    if (!jar || typeof jar !== 'object') return null
    for (const key of Object.keys(jar)) {
      const cookie = jar[key]
      if ((cookie?.name === '.ROBLOSECURITY' || key.endsWith('@.ROBLOSECURITY')) && cookie?.value) return cookie.value
    }
    return null
  } finally {
    db.close()
  }
}

function Roblox({ onNavigate }: { onNavigate: (url: string) => void }) {
  const [game, setGame] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const signIn = () => onNavigate('https://www.roblox.com/login')

  const launch = async (placeId: string) => {
    if (!WEBPORT) {
      setStatus('the roblox player isn’t set up yet (set VITE_ROBLOX_URL to your webport).')
      return
    }
    setBusy(true)
    setStatus('checking your roblox sign-in…')
    try {
      const token = await robloxCookie()
      if (!token) {
        setStatus('you’re not signed in. click “sign in to roblox”, log in there, then come back and play.')
        return
      }
      setStatus('starting your game…')
      const response = await fetch(`${WEBPORT}/pg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, placeId: Number(placeId) }),
      })
      const data = (await response.json().catch(() => null)) as { url?: string } | null
      if (!response.ok || !data?.url) {
        setStatus('couldn’t start the game session — is the webport running?')
        return
      }
      window.open(`${WEBPORT}${data.url}`, '_blank', 'noopener,noreferrer')
      setStatus('opened your game in a new tab — you’re playing as yourself. it may take a bit to load.')
    } catch {
      setStatus('something went wrong starting the game.')
    } finally {
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const placeId = placeIdOf(game)
    if (!placeId) return setStatus('paste a roblox game link (roblox.com/games/…) or its id.')
    void launch(placeId)
  }

  return (
    <main className="roblox">
      <header className="roblox__header">
        <h1 className="roblox__title">
          <RobloxIcon className="roblox__title-icon" />
          roblox
        </h1>
      </header>

      <section className="roblox__step">
        <span className="roblox__step-num">1</span>
        <div className="roblox__step-body">
          <h2 className="roblox__step-title">sign into roblox</h2>
          <p className="roblox__step-text">
            open roblox.com through the proxy and log into your own account. you stay signed in here, and you play as
            yourself — your login never leaves your browser except to start your own game.
          </p>
          <button type="button" className="roblox__signin" onClick={signIn}>
            <UserIcon className="roblox__signin-icon" />
            sign in to roblox
          </button>
        </div>
      </section>

      <section className="roblox__step">
        <span className="roblox__step-num">2</span>
        <div className="roblox__step-body">
          <h2 className="roblox__step-title">pick a game</h2>
          <form className="roblox__search" onSubmit={submit}>
            <LinkIcon className="roblox__search-icon" />
            <input
              value={game}
              onChange={(event) => setGame(event.target.value)}
              placeholder="paste a roblox game link or id"
              aria-label="roblox game link or id"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="roblox__go" disabled={busy || !game.trim()}>
              {busy ? '…' : 'play'}
            </button>
          </form>
          <div className="roblox__popular">
            {POPULAR.map((item) => (
              <button
                key={item.id}
                type="button"
                className="roblox__chip"
                disabled={busy}
                onClick={() => void launch(String(item.id))}
              >
                <PlayIcon className="roblox__chip-icon" />
                {item.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      {status && (
        <p className="roblox__status" role="status">
          {status}
        </p>
      )}
      {!WEBPORT && (
        <p className="roblox__note">
          no webport configured. set <code>VITE_ROBLOX_URL</code> to a running robloxWebport and restart the dev server.
        </p>
      )}
    </main>
  )
}

export default Roblox
