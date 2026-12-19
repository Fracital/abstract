import { AtSign, Hash, Inbox, Menu, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { chatApi, ChatError, type Channel, type ChatUser, type Contact } from './api'
import { Conversation } from './Conversation'
import { Friends } from './Friends'
import './chat.css'

type Page = { kind: 'friends' } | { kind: 'direct' | 'channel'; id: string; title: string }
const initialChannels: Channel[] = ['general', 'off-topic', 'projects'].map(id => ({ id, name: id }))

export function ChatView({ topBarHidden, onAccount }: { topBarHidden: boolean; onAccount: () => void }) {
  const [page, setPage] = useState<Page>({ kind: 'friends' })
  const [user, setUser] = useState<ChatUser | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [channels, setChannels] = useState<Channel[]>(initialChannels)
  const [rail, setRail] = useState(false)
  const [error, setError] = useState('')
  const session = useRef<ChatUser | null>(null)
  const version = useRef(0)
  const expire = useCallback(() => {
    session.current = null; version.current++
    setUser(null); setContacts([]); setPage({ kind: 'friends' })
  }, [])
  useEffect(() => {
    let active = true
    chatApi<ChatUser>('/me').then(me => { if (active) { session.current = me; setUser(me) } })
      .catch(e => { if (active && !(e instanceof ChatError && e.status === 401)) setError(e.message) })
    return () => { active = false; session.current = null; version.current++ }
  }, [])

  const refresh = useCallback(async () => {
    const me = session.current
    if (!me) return
    const request = ++version.current
    try {
      const list = await chatApi<Contact[]>('/contacts')
      if (request !== version.current) return
      setContacts(list); setError('')
      setPage(current => current.kind === 'direct' && !list.some(c => c.id === current.id && c.status === 'friend') ? {kind:'friends'} : current)
    } catch (e) {
      if (request !== version.current) return
      if (e instanceof ChatError && e.status === 401) expire()
      else setError((e as Error).message)
    }
  }, [expire])
  useEffect(() => {
    if (!user) return
    let active = true
    chatApi<Channel[]>('/channels').then(items => { if (active) setChannels(items) }).catch(e => { if (active) setError(e.message) })
    void refresh()
    const visibleRefresh = () => { if (!document.hidden) void refresh() }
    const t = setInterval(visibleRefresh, 15000)
    document.addEventListener('visibilitychange', visibleRefresh)
    return () => { active = false; clearInterval(t); document.removeEventListener('visibilitychange', visibleRefresh) }
  }, [user, refresh])
  function open(next: Page) { setPage(next); setRail(false) }
  const inbox = page.kind !== 'channel'
  const friends = contacts.filter(c => c.status === 'friend')
  return <section className={'workspace-shell chat-view' + (topBarHidden ? ' workspace-shell--compact' : '')} aria-label="Abstract Chat">
    <div className="chat-shell" data-rail={rail}>
      <nav aria-label="Chat spaces" className="chat-spaces">
        <button aria-label="Direct messages" title="Direct messages" aria-pressed={inbox} onClick={() => { open({kind:'friends'}); setRail(true) }}><AtSign size={20}/></button>
        <button aria-label="Abstract channels" title="Abstract channels" aria-pressed={!inbox} onClick={() => {
          const c = channels[0]; if (c) { open({kind:'channel',id:c.id,title:c.name}); setRail(true) }
        }}><Hash size={20}/></button>
      </nav>
      <aside className="chat-rail" aria-label={inbox ? 'Direct messages' : 'Channels'}>
        <header><h2>{inbox ? 'Direct messages' : 'Abstract'}</h2><button className="chat-tool chat-mobile" aria-label="Close chat navigation" onClick={() => setRail(false)}><X size={17}/></button></header>
        <nav aria-label="Conversations">
          {inbox ? <>
            <button aria-current={page.kind === 'friends' ? 'page' : undefined} onClick={() => open({kind:'friends'})}><Users size={16}/>Friends</button>
            <h3>Conversations</h3>
            {!friends.length && <p className="chat-rail-empty">Your conversations appear here.</p>}
            {friends.map(c => <button key={c.id} aria-current={page.kind==='direct' && page.id===c.id ? 'page' : undefined} onClick={() => open({kind:'direct', id:c.id,title:c.username})}><Inbox size={16}/>{c.username}</button>)}
          </> : <><h3>Channels</h3>{channels.map(c => <button key={c.id} aria-current={page.kind==='channel' && page.id===c.id ? 'page' : undefined} onClick={() => open({kind:'channel',id:c.id,title:c.name})}><Hash size={16}/>{c.name}</button>)}</>}
        </nav>
        <div className="chat-rail-footer">
          <button className="chat-profile" onClick={onAccount}>
            <span className="chat-avatar">{(user?.username || 'G').slice(0, 1).toUpperCase()}</span>
            <span className="chat-profile-text">
              <strong>{user?.username || 'Guest'}</strong>
              <small>{user ? 'Chat account' : 'Sign in'}</small>
            </span>
          </button>
        </div>
      </aside>
      <div className="chat-content">
        <button className="chat-mobile chat-text-btn" onClick={() => setRail(true)}><Menu size={16}/>Conversations</button>
        {error && <p className="chat-error" role="alert">{error}</p>}
        {page.kind === 'friends' ? <Friends user={user} contacts={contacts} refresh={refresh} onMessage={c => open({kind:'direct', id:c.id,title:c.username})} onAccount={onAccount}/> :
          <Conversation key={page.kind+page.id+(user?.id || '')} user={user} id={page.id} title={page.title} direct={page.kind==='direct'} onAccount={onAccount} onExpired={expire}/>}
      </div>
    </div>
  </section>
}
