import type { ReactNode } from 'react'
import { CloudIcon, GamesIcon, Icon, MediaIcon, SparklesIcon } from './icons'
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
    id: 'games',
    label: 'Games',
    icon: <GamesIcon className="nav__icon" />,
  },
  {
    id: 'media',
    label: 'Media',
    icon: <MediaIcon className="nav__icon" />,
  },
  {
    id: 'ai',
    label: 'Create',
    icon: <SparklesIcon className="nav__icon" />,
  },
  {
    id: 'play',
    label: 'Arcade',
    icon: (
      <Icon className="nav__icon">
        <path d="M18 11c-1.5 0-2.5.5-3 2" />
        <path d="M4 6a2 2 0 0 0-2 2v4a5 5 0 0 0 5 5 8 8 0 0 0 5-2 8 8 0 0 0 5 2 5 5 0 0 0 5-5V8a2 2 0 0 0-2-2h-3a8 8 0 0 0-5 2 8 8 0 0 0-5-2z" />
        <path d="M6 11c1.5 0 2.5.5 3 2" />
      </Icon>
    ),
  },
  {
    id: 'cloud',
    label: 'Cloud',
    icon: <CloudIcon className="nav__icon" />,
  },
]

type SidebarProps = {
  active: string
  onSelect: (id: string) => void
}

function Sidebar({ active, onSelect }: SidebarProps) {
  return (
    <aside className="nav">
      <nav className="nav__items">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav__item ${active === item.id ? 'nav__item--active' : ''}`}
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
        onClick={() => onSelect('settings')}
        title="Settings"
        aria-label="Settings"
      >
        <Icon className="nav__icon">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </Icon>
      </button>
    </aside>
  )
}

export default Sidebar
