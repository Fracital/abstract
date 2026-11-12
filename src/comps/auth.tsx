import { useState, type FormEvent } from 'react'
import { chatApi, messageOf, type ChatSession } from '../chat-api'
import './auth.css'

type Mode = 'login' | 'register' | 'recover'

const COPY: Record<Mode, { title: string; text: string; submit: string }> = {
  login: { title: 'welcome back', text: 'sign in to chat and edit your profile', submit: 'sign in' },
  register: { title: 'join abstract', text: "pick a username, it's how people find you", submit: 'create account' },
  recover: { title: 'forgot your password?', text: 'use your recovery code to set a new one', submit: 'reset password' },
}

function AuthCard({ onSignedIn }: { onSignedIn: (session: ChatSession) => void }) {
  const [mode, setMode] = useState<Mode>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    const password = String(form.get('password') ?? '')
    const code = String(form.get('code') ?? '')
    setBusy(true)
    setError('')
    try {
      const session =
        mode === 'login'
          ? await chatApi.login(name, password)
          : mode === 'register'
            ? await chatApi.register(name, password)
            : await chatApi.recover(name, code, password)
      onSignedIn(session)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (next: Mode) => {
    setMode(next)
    setError('')
  }

  return (
    <main className="auth">
      <form className="auth_card" onSubmit={submit}>
        <img className="auth_logo" src="/logo.png" alt="" />
        <h1 className="auth_title">{COPY[mode].title}</h1>
        <p className="auth_text">{COPY[mode].text}</p>

        {mode !== 'recover' && (
          <div className="auth_tabs" data-mode={mode} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className="auth_tab"
              onClick={() => switchTo('login')}
            >
              sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className="auth_tab"
              onClick={() => switchTo('register')}
            >
              create account
            </button>
          </div>
        )}

        <label className="auth_field">
          username
          <input name="name" autoComplete="username" required minLength={3} maxLength={20} spellCheck={false} autoFocus />
        </label>

        {mode === 'recover' && (
          <label className="auth_field">
            recovery code
            <input
              name="code"
              required
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="one-time-code"
              spellCheck={false}
              className="auth_code"
            />
          </label>
        )}

        <label className="auth_field">
          {mode === 'recover' ? 'new password' : 'password'}
          <input
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'login' ? 1 : 8}
            maxLength={200}
          />
        </label>

        {mode === 'register' && (
          <p className="auth_hint">3-20 letters, numbers, dots, dashes or underscores. passwords need 8+ characters.</p>
        )}
        {error && (
          <p className="auth_error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="auth_submit" disabled={busy}>
          {busy ? 'one sec…' : COPY[mode].submit}
        </button>

        {mode === 'login' && (
          <button type="button" className="auth_link" onClick={() => switchTo('recover')}>
            forgot password?
          </button>
        )}
        {mode === 'recover' && (
          <button type="button" className="auth_link" onClick={() => switchTo('login')}>
            back to sign in
          </button>
        )}
      </form>
    </main>
  )
}

export default AuthCard
