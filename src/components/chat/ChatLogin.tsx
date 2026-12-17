import { useState, type FormEvent } from 'react'
import { chatApi, type ChatUser } from './api'

export function ChatLogin({ onLogin }: { onLogin: (user: ChatUser) => void }) {
  const [register, setRegister] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      onLogin(await chatApi<ChatUser>(register ? '/register' : '/login', {
        username: data.get('username'), password: data.get('password'),
      }))
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="chat-login">
    <h1>Abstract Chat</h1>
    <form onSubmit={submit}>
      <h2>{register ? 'Create a chat account' : 'Welcome back'}</h2>
      <label>Username<input name="username" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9_\-]+" autoComplete="username" /></label>
      <label>Password<input name="password" type="password" required minLength={register ? 10 : 1} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
      {error && <p role="alert" className="chat-error">{error}</p>}
      <button className="workspace-control chat-primary" disabled={busy}>{busy ? 'Connecting…' : register ? 'Create account' : 'Sign in'}</button>
      <button type="button" disabled={busy} className="workspace-control" onClick={() => { setRegister(!register); setError('') }}>{register ? 'Already have an account? Sign in' : 'New here? Create an account'}</button>
    </form>
    <small>Separate from your Abstract profile. All registered users share the public channels.</small>
  </div>
}
