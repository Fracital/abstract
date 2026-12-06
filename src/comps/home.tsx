import { useEffect, useRef, useState, type FormEvent } from 'react'
import { searchUrl } from '../proxy'
import { useSettings } from '../settings-store'
import AdBanner from './ad-banner'
import { usePrivacyChoices } from '../privacy'
import Bookmarks from './bookmarks'
import { CloseIcon, SearchIcon } from './icons'
import './home.css'

const QUOTES = [
  'check out gme0.vip',
  'something cool',
  'search something here',
  'discord.gg/goguardian',
  '@abstractunblocker on tiktok',
  'v2 is now here',
  'abstract is abstract',
  'im abstracting it',
  'abstraction.',
  'ITS TIMEEEEEEEEEEEEE',
  'opsec is an illusion',
  'john doe',
  'i am a quote',
  'this is a quote',
  'this is another quote',
  'this is a third quote',
  'this is a fourth quote',
  'this is a fifth quote',
  'this is a sixth quote',
  'this is a seventh quote',
  'this is an eighth quote',
  'this is a ninth quote',
  'this is a tenth quote',
  'arnay kumar approved',
  'nanda kumar approved',
  'cody fazil approved',
  'I LOVE THIS SITE - FAIZ'
]

type HomeProps = {
  onOpen: (section: string) => void
  onNavigate: (url: string) => void
}

function Home({ onOpen, onNavigate }: HomeProps) {
  const { ads } = usePrivacyChoices()
  const { quotes, showBookmarks } = useSettings()
  const [quote, setQuote] = useState(() => Math.floor(Math.random() * QUOTES.length))
  const [fading, setFading] = useState(false)
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (document.querySelector('.browser:not([hidden]), .decoy-gate')) return

      const input = inputRef.current
      if (!input) return

      if (event.key === 'Escape' && document.activeElement === input) {
        event.preventDefault()
        setQuery('')
        input.blur()
        return
      }

      const target = event.target as HTMLElement | null
      const isTyping = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      )
      if (isTyping) return

      const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey
      const cmdK = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k'
      if (slash || cmdK) {
        event.preventDefault()
        input.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!quotes) return
    let swap = 0
    const timer = window.setInterval(() => {
      setFading(true)
      swap = window.setTimeout(() => {
        setQuote((current) => (current + 1) % QUOTES.length)
        setFading(false)
      }, 300)
    }, 4000)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(swap)
    }
  }, [quotes])

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = query.trim()
    if (trimmed) onNavigate(searchUrl(trimmed))
  }

  return (
    <main className="home">
      <header className="home__brand">
        <button
          type="button"
          className="home__logo-button"
          onClick={() => onNavigate('https://discord.gg/goguardian')}
          title="Join our Discord"
          aria-label="join our discord"
        >
          <img className="home__logo" src="/logo.png" alt="" />
        </button>
        <h1 className="home__title">abstract</h1>
      </header>

      <form
        className={`home__search ${fading ? 'home__search--fading' : ''}`}
        role="search"
        onSubmit={search}
      >
        <SearchIcon className="home__search-icon" />
        <input
          ref={inputRef}
          name="q"
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={quotes ? QUOTES[quote] : 'Enter website address'}
          aria-label="Search"
        />
        {!query && (
          <kbd className="home__search-hint" aria-hidden="true">
            /
          </kbd>
        )}
        {query && (
          <button
            type="button"
            className="home__search-clear"
            onClick={() => {
              setQuery('')
              inputRef.current?.focus()
            }}
            aria-label="Clear search"
            title="Clear search"
          >
            <CloseIcon className="home__search-clear-icon" />
          </button>
        )}
      </form>

      {showBookmarks && <Bookmarks onOpen={onOpen} onNavigate={onNavigate} />}

      {ads && <AdBanner />}
      <footer className="home__policies">
        <a href="/terms.html">Terms of Service</a>
        <a href="/privacy.html">Privacy &amp; cookie choices</a>
      </footer>
    </main>
  )
}

export default Home
