import { Check, MessageCircle, Search, UserPlus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { chatApi, type ChatUser, type Contact } from './api'

const filters = ['Online', 'All', 'Pending', 'Blocked'] as const
type Filter = typeof filters[number]

export function Friends({ user, contacts, refresh, onMessage, onAccount }: {
  user: ChatUser | null; contacts: Contact[]; refresh: () => Promise<void>
  onMessage: (contact: Contact) => void; onAccount: () => void
}) {
  const [filter, setFilter] = useState<Filter>('Online')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const shown = contacts.filter(c => c.username.includes(search.trim().toLowerCase()) && (
    filter === 'Pending' ? c.status === 'incoming' || c.status === 'outgoing' :
    filter === 'Blocked' ? c.status === 'blocked' : c.status === 'friend' && (filter !== 'Online' || c.online)
  ))
  async function change(username: string, action: string) {
    if (busy) return
    setBusy(true); setNotice('')
    try {
      await chatApi('/contacts', { username, action })
      await refresh()
      if (action === 'request') { setAdding(false); setName(''); setFilter('Pending'); setSearch(''); setNotice('Friend request sent.') }
    } catch (e) { setNotice((e as Error).message) }
    finally { setBusy(false) }
  }
  function add(e: FormEvent) { e.preventDefault(); void change(name.trim(), 'request') }

  return <div className="chat-friends">
    <header className="chat-heading"><h1>Friends</h1><button className="chat-action" onClick={() => {
      if (!user) { onAccount(); return }
      setAdding(!adding); setNotice('')
    }}><UserPlus size={16} />Add friend</button></header>
    {adding && <form className="chat-add" onSubmit={add}><label htmlFor="chat-friend">Chat username</label>
      <div><input id="chat-friend" autoFocus value={name} maxLength={32} required onChange={e => setName(e.target.value)} />
        <button className="chat-action" disabled={!name.trim() || busy}>Send request</button>
        <button type="button" className="chat-tool" aria-label="Cancel request form" onClick={() => setAdding(false)}><X size={16}/></button></div></form>}
    <div className="chat-switches" aria-label="Filter friends">{filters.map(f =>
      <button key={f} aria-pressed={filter === f} onClick={() => { setFilter(f); setNotice('') }}>{f}</button>)}</div>
    <label className="chat-search"><Search size={16}/><input aria-label="Search friends" placeholder="Search friends" value={search} onChange={e => setSearch(e.target.value)}/></label>
    {notice && <p role="status">{notice}</p>}
    <h2 className="chat-list-heading">{filter} <span>{shown.length}</span></h2>
    {!shown.length && <p className="chat-empty">{search ? 'No matching friends.' : ({
      Online: 'No friends online right now.', All: 'Your friends will appear here.', Pending: 'No pending requests.', Blocked: 'No blocked users.',
    })[filter]}</p>}
    <ul className="chat-contact-list">{shown.map(c => <li key={c.id}>
      <span className="chat-avatar">{c.username.slice(0, 2).toUpperCase()}</span>
      <div className="chat-contact-name"><strong>{c.username}</strong><small>{c.status === 'friend' ? c.online ? 'Online' : 'Offline' :
        c.status === 'incoming' ? 'Incoming request' : c.status === 'outgoing' ? 'Request sent' : 'Blocked'}</small></div>
      {c.status === 'friend' && <button aria-label={'Message ' + c.username} className="chat-tool" onClick={() => onMessage(c)}><MessageCircle size={17}/></button>}
      {c.status === 'incoming' && <button aria-label={'Accept ' + c.username} disabled={busy} className="chat-tool" onClick={() => void change(c.username,'accept')}><Check size={17}/></button>}
      {c.status === 'incoming' || c.status === 'outgoing' ? <button className="chat-text-btn" disabled={busy} onClick={() => void change(c.username,'remove')}>{c.status === 'incoming' ? 'Decline' : 'Cancel'}</button> : null}
      {c.status !== 'outgoing' && <button className="chat-text-btn" disabled={busy} onClick={() => void change(c.username,c.status === 'blocked' ? 'unblock' : 'block')}>{c.status === 'blocked' ? 'Unblock' : 'Block'}</button>}
    </li>)}</ul>
  </div>
}
