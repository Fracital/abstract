import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { chatApi, RANK } from '../chat-api'
import { ChatIcon, GamesIcon, GlobeIcon, Icon, MusicIcon, PuzzleIcon, SparklesIcon, UserIcon } from './icons'
import './sidebar.css'

type NavItem = {
  id: string
  label: string
  icon: ReactNode
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'home',
    label: 'Home',
    icon: <img className="nav__logo" src="/logo.png" alt="" aria-hidden="true" />,
  },
  {
    id: 'browser',
    label: 'Browser',
    icon: <GlobeIcon className="nav__icon" />,
  },
  {
    id: 'extensions',
    label: 'Extensions',
    icon: <PuzzleIcon className="nav__icon" />,
  },
  {
    id: 'games',
    label: 'Games',
    icon: <GamesIcon className="nav__icon" />,
  },
  {
    id: 'cloud',
    label: 'Cloud',
    icon: (
      <Icon className="nav__icon">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      </Icon>
    ),
  },
  {
    id: 'profile',
    label: 'Profile',
    icon: <UserIcon className="nav__icon" />,
  },
  {
    id: 'ai',
    label: 'ai (free!!!)',
    icon: <SparklesIcon className="nav__icon" />,
  },
  {
    id: 'music',
    label: 'Music',
    icon: <MusicIcon className="nav__icon" />,
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: <ChatIcon className="nav__icon" />,
  },
  {
    id: 'remote',
    label: 'Remote',
    icon: (
      <Icon className="nav__icon">
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </Icon>
    ),
  },
]

// Remote Desktop is not ready for the public yet: show it only on staging and on
// local dev, and hide it on the production domains.
function remoteVisible() {
  if (typeof location === 'undefined') return false
  const host = location.hostname.toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || host.startsWith('staging.')
}

const order = (index: number) => ({ '--order': index }) as CSSProperties

type SidebarProps = {
  active: string
  onSelect: (id: string) => void
}

function Sidebar({ active, onSelect }: SidebarProps) {
  const [canAdmin, setCanAdmin] = useState(false)

  useEffect(() => {
    let current = true
    const checkRole = () => {
      chatApi.me()
        .then(({ profile }) => {
          if (current) setCanAdmin(Boolean(profile && RANK[profile.role] >= RANK.admin))
        })
        .catch(() => {
          if (current) setCanAdmin(false)
        })
    }
    checkRole()
    window.addEventListener('abstract:session-change', checkRole)
    return () => {
      current = false
      window.removeEventListener('abstract:session-change', checkRole)
    }
  }, [])

  const base = remoteVisible() ? NAV_ITEMS : NAV_ITEMS.filter((item) => item.id !== 'remote')
  const items = canAdmin
    ? [...base, { id: 'admin', label: 'Admin', icon: <AdminIcon className="nav__icon" /> }]
    : base

  return (
    <aside className="nav" aria-label="Sidebar">
      <nav className="nav__items" aria-label="Primary">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={`nav__item ${active === item.id ? 'nav__item--active' : ''}`}
            style={order(index)}
            onClick={() => onSelect(item.id)}
            title={item.label}
            aria-label={item.label}
            aria-current={active === item.id ? 'page' : undefined}
          >
            {item.icon}
          </button>
        ))}
      </nav>

      <button
        type="button"
        className={`nav__item nav__settings ${active === 'settings' ? 'nav__item--active' : ''}`}
        style={order(items.length + 1)}
        onClick={() => onSelect('settings')}
        title="Settings"
        aria-label="Settings"
        aria-current={active === 'settings' ? 'page' : undefined}
      >
        <Icon className="nav__icon">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </Icon>
      </button>
    </aside>
  )
}

function AdminIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  )
}

export default Sidebar
