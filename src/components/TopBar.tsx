import { ChevronDown, ChevronUp, Settings, User } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useV3Settings } from '../store/settings'
import { BrowserBar } from './BrowserBar'
import type { SettingsTab } from './SettingsPage'
import './TopBar.css'

function greetingOf(hour: number) {
  if (hour < 5) return 'late night'
  if (hour < 12) return 'good morning'
  if (hour < 18) return 'good afternoon'
  return 'good evening'
}

export function TopBar({
  hidden,
  onToggleHidden,
  onOpenModal,
  browserMode = false,
}: {
  hidden: boolean
  onToggleHidden: () => void
  onOpenModal: (tab: SettingsTab) => void
  browserMode?: boolean
}) {
  const settings = useV3Settings()
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const time = now.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: settings.showSeconds ? '2-digit' : undefined,
    hour12: !settings.clock24h,
  })
  const day = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })

  if (hidden) {
    return (
      <button
        type="button"
        className="topbar__reveal"
        onClick={onToggleHidden}
        aria-label="Show top bar"
        title="Show top bar"
      >
        <ChevronDown size={15} />
      </button>
    )
  }

  return (
    <>
      {(settings.widgetMode !== 'hidden' || browserMode) && (
        <div className={`topbar__clock ${browserMode ? 'topbar__clock--url' : ''}`}>
          {browserMode ? (
            <BrowserBar />
          ) : (
            <button
              type="button"
              className="topbar__clock-inner"
              onClick={() => onOpenModal('general')}
              title="Customize widget in Settings"
            >
          {settings.widgetMode === 'clock' && (
            <>
              <span className="topbar__time">{time}</span>
              {settings.showDate && (
                <>
                  <span className="topbar__dot" aria-hidden="true" />
                  <span className="topbar__date">{day}</span>
                </>
              )}
            </>
          )}
          {settings.widgetMode === 'greeting' && (
            <>
              <span className="topbar__time">{greetingOf(now.getHours())}</span>
              <span className="topbar__dot" aria-hidden="true" />
              <span className="topbar__date">{time}</span>
            </>
          )}
          {settings.widgetMode === 'status' && (
            <span className="topbar__time">{settings.customStatus || 'abstract'}</span>
          )}
            </button>
          )}
        </div>
      )}

      <div className="topbar__actions">
        <button
          type="button"
          className="topbar__icon"
          onClick={onToggleHidden}
          aria-label="Hide top bar"
          title="Hide top bar"
        >
          <ChevronUp size={16} />
        </button>

        <button type="button" className="topbar__pill" onClick={() => onOpenModal('general')}>
          <Settings size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>Settings</span>
        </button>

        <button type="button" className="topbar__pill" onClick={() => onOpenModal('account')}>
          <User size={16} strokeWidth={1.9} aria-hidden="true" />
          <span>{settings.account ? settings.account.displayName : 'Account'}</span>
        </button>
      </div>
    </>
  )
}
