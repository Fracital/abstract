import { ArrowUpRight, Gamepad2, Globe, MessageSquare, Send, Sparkles, User } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import './Pages.css'

export function BrowserPage() {
  const [url, setUrl] = useState('')
  const [current, setCurrent] = useState<string | null>(null)

  const go = (e: FormEvent) => {
    e.preventDefault()
    const raw = url.trim()
    if (!raw) return
    const target = /^https?:\/\//i.test(raw)
      ? raw
      : /^[\w-]+(\.[\w-]+)+/.test(raw)
        ? `https://${raw}`
        : `https://www.google.com/search?q=${encodeURIComponent(raw)}`
    setCurrent(target)
  }

  return (
    <section className="v3-page" aria-label="Browser">
      <div className="v3-page__head">
        <Globe size={20} strokeWidth={1.9} />
        <h1>Browser</h1>
      </div>
      <form className="v3-bar" onSubmit={go}>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Enter a URL or search..."
          spellCheck={false}
        />
        <button type="submit" className="v3-bar__btn">
          Go
        </button>
      </form>
      <div className="v3-surface v3-surface--tall">
        {current ? (
          <div className="v3-empty">
            <p className="v3-empty__title">Ready to open</p>
            <p className="v3-empty__sub">{current}</p>
            <a className="v3-action" href={current} target="_blank" rel="noopener noreferrer">
              <span>Open in new tab</span>
              <ArrowUpRight size={15} />
            </a>
          </div>
        ) : (
          <div className="v3-empty">
            <p className="v3-empty__title">Clean monochrome browser shell</p>
            <p className="v3-empty__sub">Type any URL above — proxy engine ready to wire in.</p>
          </div>
        )}
      </div>
    </section>
  )
}

const SAMPLE_GAMES = [
  { name: 'Slope', tag: 'Arcade' },
  { name: '2048', tag: 'Puzzle' },
  { name: 'Drift Hunters', tag: 'Racing' },
  { name: 'Retro Bowl', tag: 'Sports' },
  { name: 'Geometry Dash', tag: 'Rhythm' },
  { name: 'Subway Surfers', tag: 'Runner' },
]

export function GamesPage() {
  const [filter, setFilter] = useState('')
  const items = SAMPLE_GAMES.filter((g) => g.name.toLowerCase().includes(filter.toLowerCase()))

  return (
    <section className="v3-page" aria-label="Games">
      <div className="v3-page__head">
        <Gamepad2 size={20} strokeWidth={1.9} />
        <h1>Games</h1>
      </div>
      <div className="v3-bar">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search games..."
        />
      </div>
      <div className="v3-grid">
        {items.map((g) => (
          <button key={g.name} type="button" className="v3-card">
            <span className="v3-card__title">{g.name}</span>
            <span className="v3-card__tag">{g.tag}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function AiPage() {
  const [prompt, setPrompt] = useState('')
  const [messages, setMessages] = useState<{ role: 'user' | 'ai'; text: string }[]>([
    { role: 'ai', text: 'Abstract AI is ready. Connect your backend endpoint to start streaming.' },
  ])

  const send = (e: FormEvent) => {
    e.preventDefault()
    const text = prompt.trim()
    if (!text) return
    setMessages((m) => [
      ...m,
      { role: 'user', text },
      { role: 'ai', text: `Received: "${text}" (wire /api/ai/chat to enable live replies).` },
    ])
    setPrompt('')
  }

  return (
    <section className="v3-page" aria-label="AI">
      <div className="v3-page__head">
        <Sparkles size={20} strokeWidth={1.9} />
        <h1>AI</h1>
      </div>
      <div className="v3-surface v3-chat">
        <div className="v3-chat__list">
          {messages.map((m, i) => (
            <div key={i} className={`v3-bubble v3-bubble--${m.role}`}>
              {m.text}
            </div>
          ))}
        </div>
        <form className="v3-bar" onSubmit={send}>
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask anything..."
          />
          <button type="submit" className="v3-bar__btn" aria-label="Send">
            <Send size={15} />
          </button>
        </form>
      </div>
    </section>
  )
}

export function ChatPage() {
  return (
    <section className="v3-page" aria-label="Chat">
      <div className="v3-page__head">
        <MessageSquare size={20} strokeWidth={1.9} />
        <h1>Chat</h1>
      </div>
      <div className="v3-surface v3-surface--tall">
        <div className="v3-empty">
          <p className="v3-empty__title">Community Chat</p>
          <p className="v3-empty__sub">Monochrome v3 chat view — ready to connect to /api/chat.</p>
        </div>
      </div>
    </section>
  )
}

export function AccountPage() {
  const [name, setName] = useState('Guest')

  return (
    <section className="v3-page" aria-label="Account">
      <div className="v3-page__head">
        <User size={20} strokeWidth={1.9} />
        <h1>Account</h1>
      </div>
      <div className="v3-surface v3-account">
        <div className="v3-account__avatar">{name.slice(0, 1).toUpperCase() || 'A'}</div>
        <div className="v3-account__info">
          <p className="v3-empty__title">{name}</p>
          <p className="v3-empty__sub">Local profile · Abstract v3</p>
        </div>
        <div className="v3-bar">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Display name"
            maxLength={24}
          />
        </div>
      </div>
    </section>
  )
}
