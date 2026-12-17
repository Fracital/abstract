import { ArrowUp, Hash, LogOut, PanelLeft, Users } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { chatApi, mergeMessages, type Channel, type ChatUser, type Message } from './api'
import { ChatLogin } from './ChatLogin'
import './chat.css'

function ChatAvatar({ username }: { username: string }) {
  return <div className="chat-avatar" aria-hidden="true">{username.slice(0, 2).toUpperCase()}</div>
}

export function ChatView({ topBarHidden }: { topBarHidden: boolean }) {
  const [user, setUser] = useState<ChatUser | null>(null)
  const [checking, setChecking] = useState(true)
  const [channels, setChannels] = useState<Channel[]>([])
  const [selected, setSelected] = useState('general')
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [older, setOlder] = useState(true)
  const [loading, setLoading] = useState(false)
  const [panel, setPanel] = useState<'conversation' | 'channels' | 'people'>('conversation')
  const channelsId = useId()
  const participantsId = useId()
  const bottom = useRef<HTMLDivElement>(null)
  const currentChannel = useRef(selected)
  currentChannel.current = selected
  useEffect(() => {
    let cancelled = false
    chatApi<ChatUser>('/me').then(u => { if (!cancelled) setUser(u) }).catch(() => {}).finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!user) return
    let cancelled = false
    chatApi<Channel[]>('/channels').then(c => { if (!cancelled) setChannels(c) }).catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [user])
  useEffect(() => {
    if (!user) return
    let cancelled = false
    setMessages([]); setOlder(true); setError(''); setLoading(true)
    const refresh = async () => {
      try {
        const list = await chatApi<Message[]>(`/channels/${selected}/messages`)
        if (!cancelled) { setMessages(previous => mergeMessages(previous, list)); setOlder(list.length === 50); setError('') }
      } catch (e) { if (!cancelled) setError((e as Error).message) }
      finally { if (!cancelled) setLoading(false) }
    }
    const events = new EventSource('/chat-api/events')
    events.addEventListener('ready', () => { setLive(true); void refresh() })
    events.onerror = () => { setLive(false) }
    events.onmessage = event => {
      const message = JSON.parse(event.data) as Message
      if (message.channelId === selected) setMessages(previous => mergeMessages(previous, [message]))
    }
    void refresh()
    // PostgreSQL remains authoritative if a pub/sub event is missed during reconnect.
    const poll = window.setInterval(() => { void refresh() }, 15000)
    return () => { cancelled = true; clearInterval(poll); events.close(); setLive(false) }
  }, [user, selected])
  const latest = messages.at(-1)?.id
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [latest])
  async function send(event: FormEvent) {
    event.preventDefault(); if (!draft.trim() || busy) return
    const channel = selected
    setBusy(true); setError('')
    try {
      const message = await chatApi<Message>(`/channels/${channel}/messages`, { text: draft })
      if (currentChannel.current === channel) { setMessages(previous => mergeMessages(previous, [message])); setDraft('') }
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function loadOlder() {
    const channel = selected
    setLoading(true)
    try {
      const list = await chatApi<Message[]>(`/channels/${channel}/messages?before=${messages[0].id}`)
      if (currentChannel.current === channel) { setMessages(previous => mergeMessages(previous, list)); setOlder(list.length === 50) }
    } catch (e) { setError((e as Error).message) }
    finally { setLoading(false) }
  }
  async function logout() {
    try { await chatApi('/logout', {}); setUser(null); setMessages([]); setDraft(''); setError(''); setPanel('conversation') }
    catch (e) { setError((e as Error).message) }
  }

  const channelName = channels.find((channel) => channel.id === selected)?.name ?? selected
  const participants = new Map<string, ChatUser>()
  if (user) participants.set(user.id, user)
  for (const message of messages) participants.set(message.user.id, message.user)

  return (
    <section className={`chat-view workspace-shell${topBarHidden ? ' workspace-shell--compact' : ''}`} aria-label="Abstract Chat">
      {checking ? <p role="status">Connecting to chat…</p> : !user ? <ChatLogin onLogin={setUser} /> : (
        <div className="chat-shell" data-panel={panel}>
          <div className="chat-mobile">
            <button
              type="button" className="workspace-control chat-mobile__channels" aria-controls={channelsId}
              aria-expanded={panel === 'channels'} onClick={() => setPanel(panel === 'channels' ? 'conversation' : 'channels')}
            >
              <PanelLeft size={17} aria-hidden="true" /> {panel === 'channels' ? 'Back to chat' : 'Channels'}
            </button>
            <button
              type="button" className="workspace-control" aria-controls={participantsId}
              aria-expanded={panel === 'people'} onClick={() => setPanel(panel === 'people' ? 'conversation' : 'people')}
            >
              <Users size={17} aria-hidden="true" /> {panel === 'people' ? 'Back to chat' : 'Participants'}
            </button>
          </div>

          <aside className="chat-channels workspace-rail" id={channelsId} aria-label="Channels">
            <h2 className="chat-rail-title">Channels</h2>
            <nav aria-label="Chat channels">
              {channels.map((channel) => (
                <button
                  key={channel.id} type="button" aria-current={selected === channel.id ? 'page' : undefined} disabled={busy}
                  onClick={() => {
                    setSelected(channel.id)
                    setDraft('')
                    setPanel('conversation')
                  }}
                >
                  <Hash size={16} aria-hidden="true" /> <span>{channel.name}</span>
                </button>
              ))}
            </nav>
            <div className="chat-account">
              <ChatAvatar username={user.username} />
              <strong>{user.username}</strong>
              <button type="button" className="chat-icon" aria-label="Sign out" title="Sign out" onClick={() => void logout()}>
                <LogOut size={16} aria-hidden="true" />
              </button>
            </div>
          </aside>

          <div className="chat-conversation">
            <header className="chat-heading">
              <h1><Hash size={20} aria-hidden="true" /> {channelName}</h1>
              <span role="status" className="chat-status" data-live={live}>{live ? 'Live' : 'Reconnecting…'}</span>
            </header>
            {error && <p className="chat-error" role="alert">{error}</p>}
            <div className="chat-messages" role="log" aria-label="Messages">
              {older && messages.length > 0 && (
                <button type="button" className="workspace-control chat-secondary" disabled={loading} onClick={() => void loadOlder()}>
                  Load older messages
                </button>
              )}
              {loading && <p role="status">Loading messages…</p>}
              {!loading && messages.length === 0 && <p className="chat-empty">No messages in #{channelName} yet.</p>}
              {messages.map((message) => (
                <article key={message.id} className="chat-message">
                  <ChatAvatar username={message.user.username} />
                  <div className="chat-message__body">
                    <div className="chat-meta">
                      <strong>{message.user.username}</strong>
                      <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time>
                    </div>
                    <p>{message.text}</p>
                  </div>
                </article>
              ))}
              <div ref={bottom} />
            </div>
            <form className="chat-composer" onSubmit={send}>
              <textarea
                aria-label={`Message #${channelName}`} value={draft} maxLength={4000} disabled={busy}
                onChange={(e) => setDraft(e.target.value)} placeholder={`Message #${channelName}`} rows={2}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) void send(e)
                }}
              />
              <button type="submit" className="chat-send" disabled={busy || !draft.trim()} aria-label={busy ? 'Sending' : 'Send message'}>
                <ArrowUp size={18} aria-hidden="true" />
              </button>
            </form>
            <small className="chat-hint"><span>Enter to send · Shift + Enter for a new line</span><span>{draft.length}/4000</span></small>
          </div>

          <aside className="chat-people workspace-rail" id={participantsId} aria-label="Participants">
            <h2 className="chat-rail-title">Participants</h2>
            <ul>
              {Array.from(participants.values(), (person) => (
                <li key={person.id}>
                  <ChatAvatar username={person.username} />
                  <span>{person.username}</span>
                  {person.id === user.id && <small>You</small>}
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </section>
  )
}
