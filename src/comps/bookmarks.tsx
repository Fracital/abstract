import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  ClaudeIcon,
  CloseIcon,
  CloudIcon,
  DiscordIcon,
  GamesIcon,
  InstagramIcon,
  MediaIcon,
  PlusIcon,
  RedditIcon,
  SparklesIcon,
  TikTokIcon,
  YouTubeIcon,
} from './icons'
import './bookmarks.css'

type Bookmark = {
  id: string
  label: string
  // A web address, or #section to open a sidebar section
  url: string
}

const DEFAULT_BOOKMARKS: Bookmark[] = [
  { id: 'discord', label: 'discord', url: 'https://discord.com/' },
  { id: 'reddit', label: 'reddit', url: 'https://www.reddit.com/' },
  { id: 'instagram', label: 'instagram', url: 'https://www.instagram.com/' },
  { id: 'tiktok', label: 'tiktok', url: 'https://www.tiktok.com/' },
  { id: 'youtube', label: 'youtube', url: 'https://www.youtube.com/' },
  { id: 'claude', label: 'claude', url: 'https://claude.ai/' },
  { id: 'games', label: 'games', url: '#games' },
  { id: 'movies', label: 'movies', url: '#media' },
  { id: 'ai', label: 'ai', url: '#ai' },
  { id: 'cloud', label: 'cloud', url: '#cloud' },
]

// Built-in icons for known sites (hostname without www.) and sidebar sections
const KNOWN_ICONS: Record<string, { icon: ReactNode; color?: string }> = {
  'discord.com': { icon: <DiscordIcon className="bookmark__icon" />, color: '#5865f2' },
  'reddit.com': { icon: <RedditIcon className="bookmark__icon" />, color: '#ff4500' },
  'instagram.com': { icon: <InstagramIcon className="bookmark__icon" />, color: '#ff0069' },
  'tiktok.com': { icon: <TikTokIcon className="bookmark__icon" /> },
  'youtube.com': { icon: <YouTubeIcon className="bookmark__icon" />, color: '#ff0000' },
  'claude.ai': { icon: <ClaudeIcon className="bookmark__icon" />, color: '#d97757' },
  '#games': { icon: <GamesIcon className="bookmark__icon" /> },
  '#media': { icon: <MediaIcon className="bookmark__icon" /> },
  '#ai': { icon: <SparklesIcon className="bookmark__icon" /> },
  '#cloud': { icon: <CloudIcon className="bookmark__icon" /> },
}

const STORAGE_KEY = 'abstract:bookmarks'

const isBookmark = (value: unknown): value is Bookmark =>
  typeof value === 'object' &&
  value !== null &&
  ['id', 'label', 'url'].every((key) => typeof (value as Record<string, unknown>)[key] === 'string')

function loadBookmarks(): Bookmark[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(saved) && saved.every(isBookmark)) return saved
  } catch {
    // Blocked or corrupt storage falls back to the defaults
  }
  return DEFAULT_BOOKMARKS
}

// "#games" for sections, otherwise the hostname without www.
function siteKey(url: string) {
  if (url.startsWith('#')) return url
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

// Accepts "example.com", full http(s) addresses, or #section; null for anything else
function normalizeUrl(input: string) {
  const value = input.trim()
  if (/^#\w+$/.test(value)) return value
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    return url.hostname.includes('.') ? url.href : null
  } catch {
    return null
  }
}

function faviconUrl(url: string) {
  try {
    return new URL('/favicon.ico', url).href
  } catch {
    return null
  }
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

// Known sites get their logo; others try the site's own favicon, then the first letter
function BookmarkIcon({ bookmark }: { bookmark: Bookmark }) {
  const [broken, setBroken] = useState(false)
  const known = KNOWN_ICONS[siteKey(bookmark.url)]
  const favicon = bookmark.url.startsWith('#') ? null : faviconUrl(bookmark.url)

  let icon: ReactNode = bookmark.label.charAt(0).toUpperCase()
  if (known) icon = known.icon
  else if (favicon && !broken) {
    icon = <img className="bookmark__favicon" src={favicon} alt="" onError={() => setBroken(true)} />
  }

  return (
    <span className="bookmark__badge" style={{ color: known?.color }}>
      {icon}
    </span>
  )
}

type BookmarksProps = {
  onOpen: (section: string) => void
}

function Bookmarks({ onOpen }: BookmarksProps) {
  const [bookmarks, setBookmarks] = useState(loadBookmarks)
  const [editing, setEditing] = useState(false)
  // The bookmark open in the dialog; an empty id means a new one
  const [draft, setDraft] = useState<Bookmark | null>(null)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (draft && dialog && !dialog.open) dialog.showModal()
  }, [draft])

  const save = (next: Bookmark[]) => {
    setBookmarks(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Blocked storage still keeps the change for this visit
    }
  }

  const edit = (bookmark: Bookmark) => {
    setError('')
    setDraft(bookmark)
  }

  const open = (event: MouseEvent<HTMLAnchorElement>, bookmark: Bookmark) => {
    if (editing) {
      event.preventDefault()
      edit(bookmark)
    } else if (bookmark.url.startsWith('#')) {
      event.preventDefault()
      onOpen(bookmark.url.slice(1))
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft) return
    const form = new FormData(event.currentTarget)
    const url = normalizeUrl(String(form.get('url') ?? ''))
    if (!url) {
      setError('enter a web address like example.com')
      return
    }
    const label =
      String(form.get('label') ?? '').trim() || siteKey(url).replace('#', '').split('.')[0]
    save(
      draft.id
        ? bookmarks.map((bookmark) => (bookmark.id === draft.id ? { ...bookmark, label, url } : bookmark))
        : [...bookmarks, { id: newId(), label, url }],
    )
    dialogRef.current?.close()
  }

  const remove = (id: string) => {
    save(bookmarks.filter((bookmark) => bookmark.id !== id))
    dialogRef.current?.close()
  }

  const reset = () => {
    if (window.confirm('reset bookmarks to the defaults?')) save(DEFAULT_BOOKMARKS)
  }

  return (
    <section
      className={`bookmarks ${editing ? 'bookmarks--editing' : ''}`}
      aria-labelledby="bookmarks-heading"
    >
      <div className="bookmarks__header">
        <h2 id="bookmarks-heading" className="bookmarks__heading">
          bookmarks
        </h2>
        <button type="button" className="pill" onClick={() => setEditing(!editing)}>
          {editing ? 'done' : 'edit'}
        </button>
        {editing && (
          <button type="button" className="pill" onClick={reset}>
            reset
          </button>
        )}
      </div>

      <ul className="bookmarks__grid">
        {bookmarks.map((bookmark) => (
          <li key={bookmark.id} className="bookmark">
            <a
              className="bookmark__tile"
              href={bookmark.url}
              onClick={(event) => open(event, bookmark)}
            >
              <BookmarkIcon key={bookmark.url} bookmark={bookmark} />
              <span className="bookmark__label">{bookmark.label}</span>
            </a>
            {editing && (
              <button
                type="button"
                className="bookmark__remove"
                onClick={() => remove(bookmark.id)}
                aria-label={`remove ${bookmark.label}`}
              >
                <CloseIcon className="bookmark__remove-icon" />
              </button>
            )}
          </li>
        ))}
        {editing && (
          <li className="bookmark">
            <button
              type="button"
              className="bookmark__tile"
              onClick={() => edit({ id: '', label: '', url: '' })}
            >
              <span className="bookmark__badge">
                <PlusIcon className="bookmark__icon" />
              </span>
              <span className="bookmark__label">add</span>
            </button>
          </li>
        )}
      </ul>

      <dialog ref={dialogRef} className="bookmark-dialog" onClose={() => setDraft(null)}>
        {draft && (
          <form onSubmit={submit} noValidate>
            <h3 className="bookmark-dialog__title">
              {draft.id ? 'edit bookmark' : 'add bookmark'}
            </h3>
            <label className="bookmark-dialog__field">
              name
              <input name="label" defaultValue={draft.label} placeholder="netflix" autoComplete="off" />
            </label>
            <label className="bookmark-dialog__field">
              address
              <input name="url" defaultValue={draft.url} placeholder="netflix.com" autoComplete="off" />
              <span className="bookmark-dialog__hint">
                a site like netflix.com, or #games, #media, #ai or #cloud for a section
              </span>
            </label>
            {error && (
              <p className="bookmark-dialog__error" role="alert">
                {error}
              </p>
            )}
            <div className="bookmark-dialog__actions">
              {draft.id && (
                <button
                  type="button"
                  className="pill pill--danger"
                  onClick={() => remove(draft.id)}
                >
                  delete
                </button>
              )}
              <button type="button" className="pill" onClick={() => dialogRef.current?.close()}>
                cancel
              </button>
              <button type="submit" className="pill pill--primary">
                save
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  )
}

export default Bookmarks
