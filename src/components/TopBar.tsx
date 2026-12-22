import { ChevronDown, ChevronUp, Settings, User } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'
import { useV3Settings } from '../store/settings'
import { BrowserBar } from './BrowserBar'
import { MusicSearch } from './MusicSearch'
import type { SettingsTab } from './SettingsPage'
import './TopBar.css'

const QUOTES = ['discord.gg/wasm', 'abstract v3, now here']

function greetingOf(hour: number) {
  if (hour < 5) return 'late night'
  if (hour < 12) return 'good morning'
  if (hour < 18) return 'good afternoon'
  return 'good evening'
}

export function TopBar({ hidden, onToggleHidden, onOpenModal, browserMode = false, musicSearch }: {
  hidden: boolean
  onToggleHidden: () => void
  onOpenModal: (tab: SettingsTab) => void
  browserMode?: boolean
  musicSearch?: ComponentProps<typeof MusicSearch>
}) {
  const settings = useV3Settings()
  const [now, setNow] = useState(() => new Date())
  const [quoteIndex, setQuoteIndex] = useState(0)
  const mode = hidden || browserMode || musicSearch ? 'hidden' : settings.widgetMode

  useEffect(() => {
    if (mode === 'hidden' || mode === 'status') return
    setNow(new Date())
    const id = window.setInterval(() => {
      setNow(new Date())
      if (mode === 'quotes') setQuoteIndex((index) => (index + 1) % (QUOTES.length + 1))
    }, mode === 'quotes' ? 8000 : 1000)
    return () => window.clearInterval(id)
  }, [mode])

  const time = now.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: settings.showSeconds ? '2-digit' : undefined,
    hour12: !settings.clock24h,
  })
  const greeting = greetingOf(now.getHours())
  const label = {
    clock: time,
    greeting,
    quotes: QUOTES[quoteIndex] ?? greeting,
    status: settings.customStatus || 'abstract',
    hidden: '',
  }[mode]
  const detail = mode === 'clock' && settings.showDate
    ? now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    : mode === 'greeting' ? time : undefined
  const account = settings.account?.displayName || 'Account'

  const islandOn = settings.dynamicIsland

  if (hidden) {
    if (islandOn) return null
    return (
      <button type="button" className="topbar__reveal" onClick={onToggleHidden} aria-label="Show top bar" title="Show top bar">
        <ChevronDown size={16} />
      </button>
    )
  }

  return (
    <>
      {browserMode ? (
        <div className={`topbar__clock topbar__clock--url${islandOn ? ' topbar__clock--below-island' : ''}`}><BrowserBar /></div>
      ) : musicSearch ? (
        <div className={`topbar__clock topbar__clock--search${islandOn ? ' topbar__clock--below-island' : ''}`}><MusicSearch {...musicSearch} /></div>
      ) : !islandOn && mode !== 'hidden' && (
        <button type="button" className="topbar__clock topbar__clock-inner" onClick={() => onOpenModal('general')} title="Customize widget in Settings">
          <span className={`topbar__time${mode === 'quotes' ? ' topbar__quote' : ''}`} key={mode === 'quotes' ? quoteIndex : mode}>{label}</span>
          {detail && <span className="topbar__date">{detail}</span>}
        </button>
      )}
      <div className={`topbar__actions${browserMode ? ' topbar__actions--browser' : ''}`}>
        <button type="button" className="topbar__icon topbar__hide" onClick={onToggleHidden} aria-label="Hide top bar" title="Hide top bar">
          <ChevronUp size={16} />
        </button>
        <button type="button" className="topbar__pill" onClick={() => onOpenModal('general')} aria-label="Settings">
          <Settings size={18} aria-hidden="true" /><span>Settings</span>
        </button>
        <button type="button" className="topbar__pill" onClick={() => onOpenModal('account')} aria-label={account}>
          <User size={18} aria-hidden="true" /><span>{account}</span>
        </button>
      </div>
    </>
  )
}
