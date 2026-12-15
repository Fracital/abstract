import { Settings, User } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { NavId } from './Sidebar'
import './TopBar.css'

function formatClock(date: Date) {
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day = date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  return { time, day }
}

export function TopBar({ active, onSelect }: { active: NavId; onSelect: (id: NavId) => void }) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const { time, day } = formatClock(now)

  return (
    <>
      <div className="topbar__clock" aria-live="off">
        <span className="topbar__time">{time}</span>
        <span className="topbar__dot" aria-hidden="true" />
        <span className="topbar__date">{day}</span>
      </div>

      <div className="topbar__actions">
        <button
          type="button"
          className={`topbar__pill ${active === 'settings' ? 'topbar__pill--active' : ''}`}
          aria-current={active === 'settings' ? 'page' : undefined}
          onClick={() => onSelect('settings')}
        >
          <Settings size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>Settings</span>
        </button>

        <button
          type="button"
          className={`topbar__pill ${active === 'account' ? 'topbar__pill--active' : ''}`}
          aria-current={active === 'account' ? 'page' : undefined}
          onClick={() => onSelect('account')}
        >
          <User size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>Account</span>
        </button>
      </div>
    </>
  )
}
