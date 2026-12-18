import { useEffect, useState, type FormEvent } from 'react'
import { chatApi, ChatError, type ChatUser } from './api'
import './chat.css'

export function ChatAccountForm() {
  const [user, setUser] = useState<ChatUser | null>(null)
  const [mode, setMode] = useState<'closed' | 'login' | 'register'>('closed')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let active = true
    chatApi<ChatUser>('/me').then(u => { if (active) setUser(u) }).catch(e => {
      if (active && !(e instanceof ChatError && e.status === 401)) setError(e.message)
    }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      const next = await chatApi<ChatUser>(mode === 'register' ? '/register' : '/login', {
        username: data.get('username'), password: data.get('password'),
      })
      setUser(next); setMode('closed')
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function disconnect() {
    setBusy(true); setError('')
    try { await chatApi('/logout', {}); setUser(null) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  return <section className="sm-card chat-identity">
    <div><h2>Chat account</h2><p>{user ? '@' + user.username : 'Use your Abstract chat account for friends and messages.'}</p></div>
    {mode === 'closed' ? <button type="button" className="sm-pill-btn" disabled={busy}
      onClick={() => { if (user) void disconnect(); else { setError(''); setMode('login') } }}>
      {user ? 'Sign out of chat' : 'Connect account'}
    </button> : <form className="chat-account-form" onSubmit={submit}>
      <div className="chat-switches" aria-label="Chat account">
        {(['login', 'register'] as const).map(m => <button key={m} type="button" aria-pressed={mode === m}
          disabled={busy} onClick={() => { setMode(m); setError('') }}>{m === 'login' ? 'Sign in' : 'Create account'}</button>)}
      </div>
      <label>Username<input className="sm-field" name="username" required minLength={3} maxLength={32} autoComplete="username" /></label>
      <label>Password<input className="sm-field" name="password" type="password" required minLength={mode === 'register' ? 10 : 1}
        maxLength={128} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} /></label>
      <div className="sm-inline"><button className="sm-pill-btn sm-pill-btn--accent" disabled={busy}>{busy ? 'Connecting…' : mode === 'register' ? 'Create account' : 'Sign in'}</button>
        <button type="button" className="sm-pill-btn" disabled={busy} onClick={() => { setMode('closed'); setError('') }}>Cancel</button></div>
    </form>}
    {error && <p role="alert" className="chat-error">{error}</p>}
  </section>
}
