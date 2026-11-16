import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { chatApi, messageOf, type ChatProfile, type ChatSession } from '../chat-api'
import { robloxApi, type RobloxGame, type RobloxLiteProfile } from '../roblox-api'
import type { createRobloxEmbed, EmbedFailure, RobloxEmbed } from '../vendor/refract-roblox-embed'
import { useHCaptcha } from './hcaptcha'
import { CheckIcon, CloseIcon, PlayIcon, RobloxIcon, SearchIcon, UserIcon } from './icons'
import './roblox.css'

const EMBED_PATH = '/refract/refract-roblox-embed.min.js'
const PLAY_PAGE = '/blox/blox.html'

// The embed is a prebuilt ES module served from /public, so load it at runtime by a full URL
// (a literal path would make Vite try to bundle a public file and fail).
const loadEmbed = () =>
  import(/* @vite-ignore */ new URL(EMBED_PATH, window.location.origin).href) as Promise<{
    createRobloxEmbed: typeof createRobloxEmbed
  }>

const POPULAR_PLACE_IDS = [
  4924922222, 2753915549, 920587237, 142823291, 8737899170, 1537690962, 1962086868, 6516141723, 189707, 735030788,
  606849621, 4623386862, 192800, 286090429,
]

const FAILURES: Record<EmbedFailure, string> = {
  'not-playing': "that game didn't start, try again",
  unreachable: "couldn't reach the game servers, try again in a bit",
  unsupported: "this browser can't run roblox here, try Chrome",
  'popup-blocked': 'your browser blocked the game window, allow pop-ups for this site and try again',
  'mint-failed': "couldn't start a game session, try again",
}

const order = (index: number) => ({ '--order': index }) as CSSProperties

const compact = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}K` : String(value))

const chromiumVersion = () => {
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string; version: string }[] } })
    .userAgentData?.brands
  const version = brands?.find((item) => item.brand === 'Chromium')?.version ?? navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/)?.[1]
  return Number(version ?? 0)
}

// --- the site's own account form, themed for this page (not a Roblox login) ---

type Mode = 'login' | 'register' | 'recover'

const AUTH_COPY: Record<Mode, { title: string; submit: string }> = {
  login: { title: 'sign in to play', submit: 'sign in' },
  register: { title: 'make an account to play', submit: 'create account' },
  recover: { title: 'reset your password', submit: 'reset password' },
}

function RobloxAuth({ onSignedIn }: { onSignedIn: (session: ChatSession) => void }) {
  const [mode, setMode] = useState<Mode>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [siteKey, setSiteKey] = useState<string | null>(null)
  const { container, getToken } = useHCaptcha(siteKey)

  useEffect(() => {
    chatApi.authConfig()
      .then(({ hcaptchaSiteKey }) => setSiteKey(hcaptchaSiteKey))
      .catch(() => setSiteKey(null))
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    const password = String(form.get('password') ?? '')
    const code = String(form.get('code') ?? '')
    setBusy(true)
    setError('')
    try {
      const token = siteKey && mode !== 'recover' ? await getToken() : ''
      const session =
        mode === 'login'
          ? await chatApi.login(name, password, token)
          : mode === 'register'
            ? await chatApi.register(name, password, token)
            : await chatApi.recover(name, code, password)
      onSignedIn(session)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="roblox-auth">
      <form className="roblox-auth__card" onSubmit={submit}>
        <RobloxIcon className="roblox-auth__logo" />
        <h1 className="roblox-auth__title">{AUTH_COPY[mode].title}</h1>
        <p className="roblox-auth__text">this is your abstract account, the same one you use for chat.</p>

        {mode !== 'recover' && (
          <div className="roblox-auth__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`roblox-auth__tab ${mode === 'login' ? 'roblox-auth__tab--on' : ''}`}
              onClick={() => (setMode('login'), setError(''))}
            >
              sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`roblox-auth__tab ${mode === 'register' ? 'roblox-auth__tab--on' : ''}`}
              onClick={() => (setMode('register'), setError(''))}
            >
              sign up
            </button>
          </div>
        )}

        <input className="roblox-auth__input" name="name" placeholder="username" autoComplete="username" autoCapitalize="none" required />
        {mode === 'recover' && (
          <input className="roblox-auth__input" name="code" placeholder="recovery code" autoComplete="one-time-code" required />
        )}
        <input
          className="roblox-auth__input"
          name="password"
          type="password"
          placeholder={mode === 'recover' ? 'new password' : 'password'}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
        />

        <div ref={container} />
        {error && <p className="roblox-auth__error">{error}</p>}

        <button type="submit" className="roblox-auth__submit" disabled={busy}>
          {busy ? 'one sec…' : AUTH_COPY[mode].submit}
        </button>

        <button type="button" className="roblox-auth__link" onClick={() => (setMode(mode === 'recover' ? 'login' : 'recover'), setError(''))}>
          {mode === 'recover' ? 'back to sign in' : 'forgot your password?'}
        </button>
      </form>
    </main>
  )
}

// --- public Roblox profile lookup (read-only; Roblox's own public data) ---

function ProfileLookup() {
  const [term, setTerm] = useState('')
  const [profiles, setProfiles] = useState<RobloxLiteProfile[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [message, setMessage] = useState('')

  const look = async (event: FormEvent) => {
    event.preventDefault()
    const query = term.trim()
    if (!query) return
    setState('loading')
    setMessage('')
    try {
      setProfiles((await robloxApi.users(query)).profiles)
      setState('idle')
    } catch (reason) {
      setProfiles([])
      setState('error')
      setMessage(messageOf(reason))
    }
  }

  return (
    <section className="roblox-profile">
      <h2 className="roblox__section">look up roblox players</h2>
      <form className="roblox-profile__search" onSubmit={look}>
        <UserIcon className="roblox-profile__icon" />
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="usernames or ids, separated by commas"
          aria-label="roblox usernames or ids"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="roblox-profile__go" disabled={!term.trim() || state === 'loading'}>
          {state === 'loading' ? '…' : 'look up'}
        </button>
      </form>

      {state === 'error' && <p className="roblox-profile__error">{message}</p>}

      {profiles.length > 0 && (
        <div className="roblox-profile__grid">
          {profiles.map((profile) => (
            <a
              key={profile.id}
              className="roblox-profile__card"
              href={profile.profileUrl}
              target="_blank"
              rel="noreferrer"
              title={`open ${profile.name} on roblox.com`}
            >
              <span className="roblox-profile__avatar">
                {profile.avatar ? <img src={profile.avatar} alt="" loading="lazy" /> : <UserIcon className="roblox-profile__avatar-icon" />}
              </span>
              <div className="roblox-profile__body">
                <h3 className="roblox-profile__name">
                  {profile.displayName}
                  {profile.verified && <CheckIcon className="roblox-profile__verified" />}
                </h3>
                <p className="roblox-profile__handle">@{profile.name}</p>
                <p className="roblox-profile__meta">id {profile.id}</p>
              </div>
            </a>
          ))}
        </div>
      )}
    </section>
  )
}

// --- the game launcher ---

function GameCard({ game, index, disabled, onPlay }: { game: RobloxGame; index: number; disabled: boolean; onPlay: () => void }) {
  const [broken, setBroken] = useState(false)
  return (
    <button type="button" className="roblox-card" style={order(index)} onClick={onPlay} disabled={disabled}>
      <span className="roblox-card__cover">
        {game.icon && !broken ? (
          <img className="roblox-card__image" src={game.icon} alt="" loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className="roblox-card__letter">{game.name.charAt(0)}</span>
        )}
        <span className="roblox-card__play">
          <PlayIcon className="roblox-card__play-icon" />
        </span>
        {game.playing > 0 && <span className="roblox-card__count">{compact(game.playing)} playing</span>}
      </span>
      <span className="roblox-card__name">{game.name}</span>
    </button>
  )
}

function RobloxPlay() {
  const [embed, setEmbed] = useState<RobloxEmbed | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [popular, setPopular] = useState<RobloxGame[]>([])
  const [results, setResults] = useState<RobloxGame[] | null>(null)
  const [searching, setSearching] = useState(false)
  const mintError = useRef('')

  useEffect(() => {
    let created: RobloxEmbed | null = null
    let alive = true
    loadEmbed()
      .then((module) => {
        if (!alive) return
        created = module.createRobloxEmbed({
          playPage: PLAY_PAGE,
          surface: chromiumVersion() >= 137 ? 'iframe' : 'popup',
          ManagedPlugin: class LaunchPlugin {},
          unrewrite: (_client, url) => url,
          exportCookies: async () => ({}),
          mint: async () => {
            mintError.current = ''
            const response = await fetch('/api/refract-mint', { method: 'POST', credentials: 'same-origin' })
            const isJson = response.headers.get('content-type')?.includes('application/json')
            const data = isJson ? ((await response.json().catch(() => null)) as { token?: unknown; error?: unknown } | null) : null
            if (response.ok && typeof data?.token === 'string') return data.token
            mintError.current = !isJson
              ? "this server isn't running the roblox update yet"
              : response.status === 401
                ? 'your session expired, sign in again'
                : response.status === 403
                  ? 'roblox games only run on the main abstract site, not this address'
                  : response.status === 503
                    ? 'roblox is not set up on this server yet (missing partner key)'
                    : typeof data?.error === 'string'
                      ? data.error
                      : 'the game session could not be started'
            throw new Error(mintError.current)
          },
          onFailure: (failure) => {
            const reason = failure === 'mint-failed' && mintError.current ? mintError.current : FAILURES[failure]
            setNotice(reason ?? "the game couldn't start")
          },
        })
        setEmbed(created)
      })
      .catch(() => alive && setLoadError(true))
    return () => {
      alive = false
      created?.dispose()
    }
  }, [])

  useEffect(() => {
    let alive = true
    robloxApi.games(POPULAR_PLACE_IDS).then(
      ({ games }) => alive && setPopular(games),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const term = query.trim()
    if (term.length < 2) {
      setResults(null)
      setSearching(false)
      return
    }
    setSearching(true)
    const timer = window.setTimeout(() => {
      robloxApi.search(term).then(
        ({ games }) => {
          setResults(games)
          setSearching(false)
        },
        () => {
          setResults([])
          setSearching(false)
        },
      )
    }, 350)
    return () => window.clearTimeout(timer)
  }, [query])

  const play = (placeId: number) => {
    if (!embed) return
    setNotice('')
    embed.open(`?placeId=${placeId}`)
  }

  const shown = results ?? popular
  const status = loadError
    ? "the roblox player didn't load, refresh the page to try again"
    : notice || (embed ? 'pick a game or search. games run as a guest.' : 'getting the player ready…')

  return (
    <main className="roblox">
      <header className="roblox__header">
        <h1 className="roblox__title">
          <RobloxIcon className="roblox__title-icon" />
          roblox
        </h1>
        <label className="roblox__search">
          <SearchIcon className="roblox__search-icon" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="search roblox games"
            aria-label="search roblox games"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button type="button" className="roblox__clear" onClick={() => setQuery('')} aria-label="clear search">
              <CloseIcon className="roblox__clear-icon" />
            </button>
          )}
        </label>
      </header>

      <p className={`roblox__status ${notice || loadError ? 'roblox__status--alert' : ''}`} role={notice || loadError ? 'alert' : undefined}>
        {status}
      </p>

      <h2 className="roblox__section">{results ? (searching ? 'searching…' : `results for "${query.trim()}"`) : 'popular games'}</h2>
      {shown.length === 0 && !searching && (
        <p className="roblox__empty">{results ? 'no games matched that' : 'loading games…'}</p>
      )}
      <div className="roblox__grid">
        {shown.map((game, index) => (
          <GameCard key={game.universeId} game={game} index={index} disabled={!embed} onPlay={() => play(game.placeId)} />
        ))}
      </div>

      <ProfileLookup />
    </main>
  )
}

function Roblox() {
  const [me, setMe] = useState<ChatProfile | null | undefined>(undefined)

  useEffect(() => {
    chatApi.me().then(
      ({ profile }) => setMe(profile),
      () => setMe(null),
    )
  }, [])

  if (me === undefined) {
    return (
      <main className="roblox-auth">
        <img className="roblox-auth__waiting" src="/logo.png" alt="loading roblox" />
      </main>
    )
  }
  if (!me) return <RobloxAuth onSignedIn={(session) => setMe(session.profile)} />
  return <RobloxPlay />
}

export default Roblox
