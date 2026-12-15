import { Plus, Search, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import './HomePage.css'

type Shortcut = {
  id: string
  title: string
  url: string
}

const STORAGE_KEY = 'abstract-v4:shortcuts:v3'

const DEFAULT_SHORTCUTS: Shortcut[] = [
  { id: 'dc', title: 'Discord', url: 'https://discord.gg/wasm' },
  { id: 'ig', title: 'Instagram', url: 'https://instagram.com' },
  { id: 'tt', title: 'TikTok', url: 'https://tiktok.com' },
]

function loadShortcuts(): Shortcut[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SHORTCUTS
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) return parsed
  } catch {}
  return DEFAULT_SHORTCUTS
}

function faviconFor(url: string) {
  try {
    const host = new URL(url).hostname
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
  } catch {
    return ''
  }
}

function normalizeUrl(input: string) {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^[\w-]+(\.[\w-]+)+/.test(trimmed)) return `https://${trimmed}`
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`
}

export function HomePage() {
  const [query, setQuery] = useState('')
  const [shortcuts, setShortcuts] = useState<Shortcut[]>(loadShortcuts)
  const [adding, setAdding] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newUrl, setNewUrl] = useState('')

  const save = (next: Shortcut[]) => {
    setShortcuts(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {}
  }

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    window.open(normalizeUrl(query), '_blank', 'noopener,noreferrer')
  }

  const onAdd = (e: FormEvent) => {
    e.preventDefault()
    const title = newTitle.trim()
    const url = newUrl.trim()
    if (!title || !url) return
    const fullUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`
    save([...shortcuts, { id: `${Date.now()}`, title, url: fullUrl }])
    setNewTitle('')
    setNewUrl('')
    setAdding(false)
  }

  const onRemove = (id: string) => {
    save(shortcuts.filter((s) => s.id !== id))
  }

  return (
    <section className="home" aria-label="Home">
      <h1 className="home__brand">abstract</h1>

      <form className="home__search" onSubmit={onSearch} role="search">
        <Search size={18} strokeWidth={1.9} className="home__search-icon" aria-hidden="true" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the web or enter a URL"
          aria-label="Search the web or enter a URL"
          autoComplete="off"
          spellCheck={false}
        />
      </form>

      <div className="home__shortcuts">
        {shortcuts.map((item, idx) => (
          <div
            key={item.id}
            className="shortcut"
            style={{ animationDelay: `${idx * 35}ms` }}
          >
            <a
              className="shortcut__link"
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="shortcut__icon">
                <img src={faviconFor(item.url)} alt="" loading="lazy" />
              </span>
              <span className="shortcut__title">{item.title}</span>
            </a>
            <button
              type="button"
              className="shortcut__remove"
              aria-label={`Remove ${item.title}`}
              onClick={() => onRemove(item.id)}
            >
              <X size={12} strokeWidth={2.2} />
            </button>
          </div>
        ))}

        <button
          type="button"
          className="shortcut shortcut--add"
          onClick={() => setAdding((v) => !v)}
          aria-expanded={adding}
        >
          <span className="shortcut__icon shortcut__icon--add">
            <Plus size={16} strokeWidth={2} />
          </span>
          <span className="shortcut__title">Add</span>
        </button>
      </div>

      {adding && (
        <form className="home__add-form" onSubmit={onAdd}>
          <input
            type="text"
            placeholder="Name"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            required
          />
          <input
            type="text"
            placeholder="https://example.com"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            required
          />
          <button type="submit" className="home__add-submit">
            Save
          </button>
        </form>
      )}
    </section>
  )
}
