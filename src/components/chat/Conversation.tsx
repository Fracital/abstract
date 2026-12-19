import { ArrowUp, Hash, MessageCircle, Search, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { chatApi, ChatError, mergeMessages, type ChatUser, type Message } from './api'
import { findItem, shopActions, useShopStore, type ShopItem } from './shopData'

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥']
type ReactionsMap = Record<string, Record<string, number>>

function friendlyTime(iso: string): string {
  const d = new Date(iso)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return `today at ${t}`
  if (d.toDateString() === yesterday.toDateString()) return `yesterday at ${t}`
  return `${d.toLocaleDateString()} ${t}`
}

function shortClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })
}

function loadReactions(storageKey: string): ReactionsMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function Conversation({ user, direct, id, title, onAccount, onExpired }: {
  user: ChatUser | null; direct: boolean; id: string; title: string
  onAccount: () => void; onExpired: () => void
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [older, setOlder] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [people, setPeople] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const reactKey = `abstract-v4:chat:react:${direct ? 'dm' : 'ch'}:${id}`
  const [reactions, setReactions] = useState<ReactionsMap>(() => loadReactions(reactKey))
  const shop = useShopStore()
  const myDec = findItem(shop.equipped.avatar_decoration)
  const myCol = findItem(shop.equipped.username_color)
  const myTags = shop.equipped.name_tag.map(findItem).filter(Boolean) as ShopItem[]
  const myNameStyle: CSSProperties | undefined = myCol
    ? myCol.gradient
      ? { backgroundImage: myCol.gradient, WebkitBackgroundClip: 'text', color: 'transparent' }
      : { color: myCol.value }
    : undefined
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const endpoint = '/' + (direct ? 'direct' : 'channels') + '/' + encodeURIComponent(id) + '/messages'
  const report = useCallback((e: unknown) => {
    if (e instanceof ChatError && e.status === 401) onExpired()
    else setError((e as Error).message)
  }, [onExpired])

  useEffect(() => {
    if (!user) return
    let active = true
    let pending = false
    let first = true
    const refresh = async () => {
      if (pending || document.hidden) return
      pending = true
      try {
        const list = await chatApi<Message[]>(endpoint)
        if (!active) return
        setMessages(old => mergeMessages(old, list))
        if (first) { setOlder(list.length === 50); first = false }
        setError('')
      } catch (e) {
        if (active) {
          if (e instanceof ChatError && e.status === 403) setMessages([])
          report(e)
        }
      } finally { pending = false; if (active) setLoading(false) }
    }
    void refresh()
    const events = direct ? undefined : new EventSource('/chat-api/events')
    events?.addEventListener('ready', refresh)
    events?.addEventListener('message', e => {
      if (!active) return
      const message = JSON.parse(e.data) as Message
      if (message.channelId === id) setMessages(old => mergeMessages(old, [message]))
    })
    const timer = setInterval(refresh, direct ? 4000 : 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; events?.close(); clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [direct, endpoint, id, report, user])
  const last = messages.at(-1)?.id
  useEffect(() => { if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight }, [last])

  async function loadOlder() {
    setLoading(true)
    try {
      const list = await chatApi<Message[]>(endpoint + '?before=' + messages[0].id)
      setMessages(old => mergeMessages(old, list)); setOlder(list.length === 50)
    } catch (e) { report(e) }
    finally { setLoading(false) }
  }
  async function send(e: FormEvent) {
    e.preventDefault()
    if (!user) { onAccount(); return }
    if (!draft.trim() || busy) return
    setBusy(true); setError('')
    try {
      const message = await chatApi<Message>(endpoint, { text: draft.trim() })
      follow.current = true
      setMessages(old => mergeMessages(old, [message])); setDraft('')
      shopActions.awardCoins(5)
    } catch (e) { report(e) }
    finally { setBusy(false) }
  }
  function toggleReaction(msgId: string, emoji: string) {
    setReactions(prev => {
      const cur = { ...(prev[msgId] ?? {}) }
      cur[emoji] = (cur[emoji] ?? 0) + 1
      const next = { ...prev, [msgId]: cur }
      try { localStorage.setItem(reactKey, JSON.stringify(next)) } catch {}
      return next
    })
  }
  const filteredMessages = searchQuery.trim()
    ? messages.filter(m =>
        m.text.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        m.user.username.toLowerCase().includes(searchQuery.trim().toLowerCase()),
      )
    : messages
  const authors = [...new Set([
    ...(direct && user ? [user.username, title] : []),
    ...messages.map(m => m.user.username),
  ])].sort()
  const Icon = direct ? MessageCircle : Hash
  return <div className="chat-convo-layout">
    <div className="chat-conversation">
      <header className="chat-heading"><h1><Icon size={20} />{title}</h1>
        {user && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="chat-tool" aria-label="Search messages" title="Search messages" aria-expanded={searchOpen} onClick={() => setSearchOpen(v => !v)}><Search size={16} /></button>
            <button className="chat-tool" aria-label="Toggle participants" title="Participants" aria-expanded={people} onClick={() => setPeople(!people)}><Users size={17} /></button>
          </div>
        )}
      </header>
      {searchOpen && user && (
        <label className="chat-search">
          <Search size={15} />
          <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Filter messages in this conversation" autoFocus />
        </label>
      )}
      {error && <p className="chat-error" role="alert">{error}</p>}
      <div ref={log} className="chat-messages" role="log" aria-label="Messages" onScroll={e => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64
      }}>
        {older && messages.length > 0 && <button className="chat-text-btn" disabled={loading} onClick={loadOlder}>Load older messages</button>}
        {!user ? <p className="chat-empty">Connect your chat account to read and send messages.</p> :
          loading && !messages.length ? <p role="status">Loading messages…</p> :
          !error && !filteredMessages.length && <p className="chat-empty">{searchQuery.trim() ? 'No matching messages.' : 'No messages yet.'}</p>}
        {filteredMessages.map((m, idx) => {
          const prev = filteredMessages[idx - 1]
          const sameDay = prev && new Date(prev.createdAt).toDateString() === new Date(m.createdAt).toDateString()
          const grouped = Boolean(
            sameDay &&
            prev.user.username === m.user.username &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000,
          )
          const isMe = Boolean(user && m.user.username === user.username)
          const mentionsMe = Boolean(user && !isMe && m.text.toLowerCase().includes('@' + user.username.toLowerCase()))
          const msgReacts = reactions[m.id] ?? {}
          const reactEntries = Object.entries(msgReacts).filter(([, c]) => c > 0)
          return (
            <div key={m.id}>
              {!sameDay && (
                <div className="bz-divider" role="separator">
                  <span>{dayLabel(m.createdAt)}</span>
                </div>
              )}
              <article className={`bz-row ${grouped ? 'bz-row--grouped' : ''} ${mentionsMe ? 'bz-row--ping' : ''}`}>
                <div className="bz-gutter">
                  {grouped ? (
                    <time className="bz-gutter-time" dateTime={m.createdAt}>{shortClock(m.createdAt)}</time>
                  ) : (
                    <span className={`shop-avatar-wrap ${isMe && myDec ? `shop-dec--${myDec.value}` : ''}`}>
                      <span className="chat-avatar bz-avatar">{m.user.username.slice(0, 2).toUpperCase()}</span>
                    </span>
                  )}
                </div>
                <div className="bz-body">
                  {!grouped && (
                    <div className="bz-meta">
                      <strong style={isMe ? myNameStyle : undefined}>{m.user.username}</strong>
                      {isMe && myTags.map(t => <span key={t.id} className="shop-tag">{t.value}</span>)}
                      <time dateTime={m.createdAt}>{friendlyTime(m.createdAt)}</time>
                    </div>
                  )}
                  <p className="bz-text">{m.text}</p>
                  {reactEntries.length > 0 && (
                    <div className="chat-msg-reactions">
                      {reactEntries.map(([em, count]) => (
                        <button key={em} type="button" className="chat-react-pill" onClick={() => toggleReaction(m.id, em)}>
                          {em} <span>{count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="bz-toolbar" aria-label="Message actions">
                  {QUICK_REACTIONS.map(em => (
                    <button key={em} type="button" onClick={() => toggleReaction(m.id, em)} title={`React ${em}`}>{em}</button>
                  ))}
                </div>
              </article>
            </div>
          )
        })}
      </div>
      {user ? <form className="chat-composer" onSubmit={send}>
        <textarea aria-label={'Message ' + title} value={draft} maxLength={4000} rows={1} disabled={busy} onChange={e => setDraft(e.target.value)}
          placeholder={'Message ' + (direct ? '@' : '#') + title} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(e) } }}/>
        <button className="chat-action chat-send" disabled={!draft.trim() || busy} aria-label="Send message"><ArrowUp size={18}/></button>
      </form> : <button className="chat-action chat-connect" onClick={onAccount}>Connect chat account</button>}
    </div>
    {user && people && (
      <aside className="chat-participants" aria-label="Participants">
        <h2>Participants <span>{authors.length}</span></h2>
        {authors.length === 0 ? (
          <p className="chat-rail-empty">No participants yet.</p>
        ) : (
          <ul>
            {authors.map(name => {
              const isMe = user && name === user.username
              return (
                <li key={name}>
                  <span className={`shop-avatar-wrap ${isMe && myDec ? `shop-dec--${myDec.value}` : ''}`}>
                    <span className="chat-avatar">{name.slice(0, 2).toUpperCase()}</span>
                  </span>
                  <span className="chat-participant-name" style={isMe ? myNameStyle : undefined}>{name}</span>
                </li>
              )
            })}
          </ul>
        )}
      </aside>
    )}
  </div>
}
