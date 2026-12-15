import { Gamepad2, Globe, Home, MessageSquare, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import './Sidebar.css'

export type NavId = 'home' | 'browser' | 'games' | 'ai' | 'chat' | 'settings' | 'account'

type NavItem = {
  id: 'browser' | 'games' | 'ai' | 'chat'
  label: string
  icon: ReactNode
}

const ITEMS: NavItem[] = [
  { id: 'browser', label: 'Browser', icon: <Globe size={16} strokeWidth={1.9} /> },
  { id: 'games', label: 'Games', icon: <Gamepad2 size={16} strokeWidth={1.9} /> },
  { id: 'ai', label: 'AI', icon: <Sparkles size={16} strokeWidth={1.9} /> },
  { id: 'chat', label: 'Chat', icon: <MessageSquare size={16} strokeWidth={1.9} /> },
]

export function Sidebar({ active, onSelect }: { active: NavId; onSelect: (id: NavId) => void }) {
  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <button
        type="button"
        className={`sidebar__orb ${active === 'home' ? 'sidebar__orb--active' : ''}`}
        onClick={() => onSelect('home')}
        aria-label="Home"
        aria-current={active === 'home' ? 'page' : undefined}
      >
        <Home size={19} strokeWidth={1.9} />
      </button>

      <nav className="sidebar__nav">
        {ITEMS.map((item, index) => {
          const isActive = active === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={`sidebar__pill ${isActive ? 'sidebar__pill--active' : ''}`}
              style={{ transitionDelay: `${index * 30}ms` }}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
            >
              <span className="sidebar__icon" aria-hidden="true">
                {item.icon}
              </span>
              <span className="sidebar__label">{item.label}</span>
            </button>
          )
        })}
      </nav>
    </aside>
  )
}
