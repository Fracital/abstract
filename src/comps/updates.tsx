import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './updates.css'

const STORAGE_KEY = 'abstract:updates-seen'

type Update = { title: string; body: string }

const read = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export default function Updates() {
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState('')
  const [items, setItems] = useState<Update[]>([])
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let alive = true
    let timer = 0
    fetch('/api/updates')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { version?: string; items?: Update[] } | null) => {
        if (!alive || !data || typeof data.version !== 'string' || !Array.isArray(data.items) || !data.items.length) return
        if (read() === data.version) return
        setVersion(data.version)
        setItems(data.items)
        timer = window.setTimeout(() => {
          if (alive) setOpen(true)
        }, 700)
      })
      .catch(() => {})
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [])

  const dismiss = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, version)
    } catch {}
    setOpen(false)
  }, [version])

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
      }
      if (event.key === 'Tab') {
        const buttons = [...document.querySelectorAll<HTMLButtonElement>('.updates button')]
        const first = buttons[0]
        const last = buttons.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); previous?.focus() }
  }, [dismiss, open])

  if (!open) return null

  return createPortal(
    <div className="updates" role="dialog" aria-modal="true" aria-label="What's new">
      <div className="updates_backdrop" onClick={dismiss} />
      <div className="updates_card">
        <header className="updates_head">
          <span className="updates_badge">What's new</span>
          <button ref={closeRef} type="button" className="updates_x" onClick={dismiss} aria-label="Close">
            ✕
          </button>
        </header>
        <h2 className="updates_title">Fresh updates on Abstract</h2>
        <ul className="updates_list">
          {items.map((update) => (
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
    </div>,
    document.body,
  )
}
