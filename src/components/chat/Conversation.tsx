import { ArrowUp, Hash, MessageCircle, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { chatApi, ChatError, mergeMessages, type ChatUser, type Message } from './api'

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
    } catch (e) { report(e) }
    finally { setBusy(false) }
  }
  const authors = [...new Set([
    ...(direct && user ? [user.username, title] : []),
    ...messages.map(m => m.user.username),
  ])].sort()
  const Icon = direct ? MessageCircle : Hash
  return <div className="chat-convo-layout">
    <div className="chat-conversation">
      <header className="chat-heading"><h1><Icon size={20} />{title}</h1>
        {user && <button className="chat-tool" aria-label="Toggle participants" title="Participants" aria-expanded={people} onClick={() => setPeople(!people)}><Users size={17} /></button>}
      </header>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <div ref={log} className="chat-messages" role="log" aria-label="Messages" onScroll={e => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64
      }}>
        {older && messages.length > 0 && <button className="chat-text-btn" disabled={loading} onClick={loadOlder}>Load older messages</button>}
        {!user ? <p className="chat-empty">Connect your chat account to read and send messages.</p> :
          loading && !messages.length ? <p role="status">Loading messages…</p> :
          !error && !messages.length && <p className="chat-empty">No messages yet.</p>}
        {messages.map(m => <article key={m.id} className="chat-message"><span className="chat-avatar">{m.user.username.slice(0,2).toUpperCase()}</span>
          <div><strong>{m.user.username}</strong> <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'})}</time><p>{m.text}</p></div>
        </article>)}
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
            {authors.map(name => (
              <li key={name}>
                <span className="chat-avatar">{name.slice(0, 2).toUpperCase()}</span>
                <span className="chat-participant-name">{name}</span>
              </li>
            ))}
          </ul>
        )}
      </aside>
    )}
  </div>
}
