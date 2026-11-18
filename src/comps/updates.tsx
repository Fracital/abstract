import { useEffect, useState } from 'react'
import './updates.css'

// Bump VERSION whenever the list changes to re-show the popup once per visitor.
const VERSION = '2026-11-18'
const STORAGE_KEY = 'abstract:updates-seen'

const UPDATES: { title: string; body: string }[] = [
  { title: 'AI with no account needed', body: 'Jump straight into the AI assistant. No sign-up, no login, just ask.' },
  { title: 'More models to choose from', body: 'Switch between several AI models right from the chat.' },
  { title: 'Bigger daily limits', body: 'A generous daily token allowance that resets every day.' },
  { title: 'Bring your own domain', body: 'Point your own domain at Abstract and serve it as your own.' },
]

const read = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export default function Updates() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (read() !== VERSION) {
      const timer = window.setTimeout(() => setOpen(true), 700)
      return () => window.clearTimeout(timer)
    }
  }, [])

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, VERSION)
    } catch {}
    setOpen(false)
  }

  if (!open) return null

  return (
    <div className="updates" role="dialog" aria-modal="true" aria-label="What's new">
      <div className="updates_backdrop" onClick={dismiss} />
      <div className="updates_card">
        <header className="updates_head">
          <span className="updates_badge">What's new</span>
          <button type="button" className="updates_x" onClick={dismiss} aria-label="Close">
            ✕
          </button>
        </header>
        <h2 className="updates_title">Fresh updates on Abstract</h2>
        <ul className="updates_list">
          {UPDATES.map((update) => (
            <li className="updates_item" key={update.title}>
              <div className="updates_dot" aria-hidden="true" />
              <div>
                <div className="updates_item-title">{update.title}</div>
                <div className="updates_item-body">{update.body}</div>
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className="updates_cta" onClick={dismiss}>
          Got it
        </button>
      </div>
    </div>
  )
}
