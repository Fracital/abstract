import {
  ChevronDown,
  ExternalLink,
  Gamepad2,
  Globe,
  Heart,
  Maximize2,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { activityActions, useActivityStore } from '../store/activity'
import { useBrowserStore } from '../store/browser'
import {
  formatTime,
  getCurrentTrack,
  musicActions,
  trackKey,
  useMusicStore,
} from '../store/music'
import { useV3Settings } from '../store/settings'
import { TrackArt } from './MusicPlayerBar'
import type { SettingsTab } from './SettingsPage'
import type { NavId } from './Sidebar'
import './DynamicIsland.css'

type IslandTab = 'music' | 'game' | 'browser' | 'status'

const QUOTES = ['discord.gg/wasm', 'abstract v4']

function greetingOf(hour: number) {
  if (hour < 5) return 'late night'
  if (hour < 12) return 'good morning'
  if (hour < 18) return 'good afternoon'
  return 'good evening'
}

function formatElapsed(startedAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000))
  const m = Math.floor(secs / 60)
  const s = String(secs % 60).padStart(2, '0')
  return `${m}:${s}`
}

export function DynamicIsland({
  activePage,
  topBarHidden,
  onShowTopBar,
  onNavigate,
  onOpenSettings,
}: {
  activePage: NavId
  topBarHidden: boolean
  onShowTopBar: () => void
  onNavigate: (page: NavId) => void
  onOpenSettings: (tab: SettingsTab) => void
}) {
  const settings = useV3Settings()
  const music = useMusicStore()
  const { activeGame } = useActivityStore()
  const browser = useBrowserStore()
  const currentTrack = getCurrentTrack(music)
  const activeBrowserTab = browser.tabs.find((t) => t.id === browser.activeId) ?? browser.tabs[0]
  const hasBrowserUrl = Boolean(activeBrowserTab?.url)

  const [expanded, setExpanded] = useState(false)
  const [pinnedTab, setPinnedTab] = useState<IslandTab | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [quoteIdx, setQuoteIdx] = useState(0)

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date())
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (settings.widgetMode !== 'quotes') return
    const id = window.setInterval(() => setQuoteIdx((n) => (n + 1) % (QUOTES.length + 1)), 8000)
    return () => window.clearInterval(id)
  }, [settings.widgetMode])

  // Automatically pick the most relevant live activity unless user clicked a specific tab
  const defaultTab: IslandTab = currentTrack && music.playing
    ? 'music'
    : activeGame
      ? 'game'
      : currentTrack
        ? 'music'
        : hasBrowserUrl && activePage === 'browser'
          ? 'browser'
          : 'status'

  const availableTabs: IslandTab[] = []
  if (currentTrack) availableTabs.push('music')
  if (activeGame) availableTabs.push('game')
  if (hasBrowserUrl) availableTabs.push('browser')
  availableTabs.push('status')

  const activeTab: IslandTab =
    pinnedTab && availableTabs.includes(pinnedTab) ? pinnedTab : defaultTab

  const liked = currentTrack
    ? music.liked.some((t) => trackKey(t) === trackKey(currentTrack))
    : false

  const timeStr = now.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: settings.showSeconds ? '2-digit' : undefined,
    hour12: !settings.clock24h,
  })
  const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
  const greeting = greetingOf(now.getHours())

  const idleLabel =
    settings.widgetMode === 'clock'
      ? timeStr
      : settings.widgetMode === 'greeting'
        ? greeting
        : settings.widgetMode === 'status'
          ? settings.customStatus || 'abstract'
          : QUOTES[quoteIdx] ?? greeting

  const reduceMotion = settings.reduceMotion || !settings.animations
  const compactWidth = currentTrack || activeGame ? 260 : 216
  const expandedWidth = 408
  const expandedHeight = activeTab === 'music' ? 168 : 138

  return (
    <div className="di-wrap" role="region" aria-label="Dynamic Island">
      <motion.div
        className={`di-notch ${expanded ? 'di-notch--expanded' : ''}`}
        initial={false}
        animate={{
          width: expanded ? expandedWidth : compactWidth,
          height: expanded ? expandedHeight : 36,
          borderBottomLeftRadius: expanded ? 28 : 18,
          borderBottomRightRadius: expanded ? 28 : 18,
        }}
        transition={
          reduceMotion
            ? { duration: 0.01 }
            : { type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }
        }
        onMouseEnter={() => setExpanded(true)}
        onMouseLeave={() => setExpanded(false)}
        onFocus={() => setExpanded(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setExpanded(false)
        }}
      >
        <div className="di-inner">
          {!expanded ? (
            <div
              className="di-compact"
              role="button"
              tabIndex={0}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setExpanded((v) => !v)
                }
              }}
            >
              {activeTab === 'music' && currentTrack ? (
                <>
                  <div className="di-compact__left">
                    <TrackArt src={currentTrack.artwork} className="di-compact__art" />
                    <span className="di-compact__title">{currentTrack.title}</span>
                  </div>
                  <div className="di-compact__right">
                    {activeGame && <Gamepad2 size={12} aria-label={activeGame.game.name} />}
                    <span className={`di-wave ${music.playing ? '' : 'di-wave--paused'}`} aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                </>
              ) : activeTab === 'game' && activeGame ? (
                <>
                  <div className="di-compact__left">
                    <span className="di-compact__art">
                      {activeGame.coverUrl ? (
                        <img src={activeGame.coverUrl} alt="" />
                      ) : (
                        <Gamepad2 size={12} />
                      )}
                    </span>
                    <span className="di-compact__title">{activeGame.game.name}</span>
                  </div>
                  <div className="di-compact__right">
                    <span>{formatElapsed(activeGame.startedAt, now.getTime())}</span>
                  </div>
                </>
              ) : activeTab === 'browser' && hasBrowserUrl ? (
                <>
                  <div className="di-compact__left">
                    <Globe size={13} />
                    <span className="di-compact__title">{activeBrowserTab.title}</span>
                  </div>
                  <div className="di-compact__right">
                    <span className="di-compact__sub">{timeStr}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="di-compact__left">
                    <span className="di-compact__title">{idleLabel}</span>
                  </div>
                  <div className="di-compact__right">
                    <span className="di-compact__sub">{settings.widgetMode === 'clock' ? dateStr : timeStr}</span>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="di-expanded">
              <div className="di-head">
                <div className="di-tabs" role="tablist" aria-label="Dynamic Island views">
                  {availableTabs.map((t) =>
                    t === 'status' ? (
                      <a
                        key="discord"
                        href="https://discord.gg/wasm"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`di-tab ${activeTab === 'status' ? 'di-tab--on' : ''}`}
                        title="Join Discord (discord.gg/wasm)"
                      >
                        <MessageCircle size={11} />
                        <span>Discord</span>
                        <ExternalLink size={10} />
                      </a>
                    ) : (
                      <button
                        key={t}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === t}
                        className={`di-tab ${activeTab === t ? 'di-tab--on' : ''}`}
                        onClick={() => setPinnedTab(t)}
                      >
                        {t === 'music' && <Music2 size={11} />}
                        {t === 'game' && <Gamepad2 size={11} />}
                        {t === 'browser' && <Globe size={11} />}
                        <span>{t[0].toUpperCase() + t.slice(1)}</span>
                      </button>
                    ),
                  )}
                </div>
                <div className="di-head__actions">
                  {topBarHidden && (
                    <button
                      type="button"
                      className="di-mini-btn"
                      onClick={onShowTopBar}
                      title="Show top bar"
                    >
                      <ChevronDown size={12} />
                      <span>Bar</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="di-mini-btn"
                    onClick={() => onOpenSettings('general')}
                    aria-label="Open settings"
                    title="Settings"
                  >
                    <Settings size={11} />
                  </button>
                </div>
              </div>

              {activeTab === 'music' && currentTrack && (
                <>
                  <div className="di-music__top">
                    <button
                      type="button"
                      className="di-music__art-btn"
                      onClick={() => onNavigate('music')}
                      title="Open Music"
                    >
                      <TrackArt src={currentTrack.artwork} />
                    </button>
                    <button
                      type="button"
                      className="di-music__meta"
                      onClick={() => onNavigate('music')}
                    >
                      <span className="di-music__title">{currentTrack.title}</span>
                      <span className="di-music__artist">
                        {music.playbackError || currentTrack.artist}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`di-ctrl ${liked ? 'di-ctrl--liked' : 'di-ctrl--muted'}`}
                      onClick={() => musicActions.toggleLike(currentTrack)}
                      aria-label={liked ? 'Unlike track' : 'Like track'}
                    >
                      <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
                    </button>
                  </div>

                  <div className="di-music__progress">
                    <span>{formatTime(music.currentTime)}</span>
                    <input
                      type="range"
                      className="di-range"
                      min={0}
                      max={music.duration > 0 ? music.duration : 100}
                      step={0.5}
                      value={Math.min(music.currentTime, music.duration || 100)}
                      onChange={(e) => musicActions.seek(Number(e.target.value))}
                      aria-label="Seek track"
                    />
                    <span>{formatTime(music.duration)}</span>
                  </div>

                  <div className="di-music__controls">
                    <button
                      type="button"
                      className="di-ctrl di-ctrl--muted"
                      onClick={() => musicActions.toggleMute()}
                      aria-label={music.muted ? 'Unmute' : 'Mute'}
                    >
                      {music.muted || music.volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <button
                      type="button"
                      className="di-ctrl"
                      onClick={() => musicActions.prev()}
                      aria-label="Previous track"
                    >
                      <SkipBack size={16} />
                    </button>
                    <button
                      type="button"
                      className="di-ctrl di-ctrl--play"
                      onClick={() => musicActions.toggle()}
                      aria-label={music.playing ? 'Pause' : 'Play'}
                    >
                      {music.playing ? (
                        <Pause size={15} fill="currentColor" />
                      ) : (
                        <Play size={15} fill="currentColor" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="di-ctrl"
                      onClick={() => musicActions.next()}
                      aria-label="Next track"
                    >
                      <SkipForward size={16} />
                    </button>
                    <button
                      type="button"
                      className="di-mini-btn"
                      onClick={() => onNavigate('music')}
                    >
                      Open
                    </button>
                  </div>
                </>
              )}

              {activeTab === 'game' && activeGame && (
                <>
                  <div className="di-card">
                    <div className="di-card__thumb">
                      {activeGame.coverUrl ? (
                        <img src={activeGame.coverUrl} alt="" />
                      ) : (
                        <Gamepad2 size={20} />
                      )}
                    </div>
                    <div className="di-card__info">
                      <span className="di-card__title">{activeGame.game.name}</span>
                      <span className="di-card__sub">
                        Playing · {formatElapsed(activeGame.startedAt, now.getTime())}
                      </span>
                    </div>
                  </div>
                  <div className="di-actions">
                    {activePage !== 'games' && (
                      <button
                        type="button"
                        className="di-btn di-btn--primary"
                        onClick={() => onNavigate('games')}
                      >
                        <Gamepad2 size={13} /> Return
                      </button>
                    )}
                    <button
                      type="button"
                      className="di-btn"
                      onClick={() => {
                        onNavigate('games')
                        activityActions.requestGameFullscreen()
                      }}
                    >
                      <Maximize2 size={13} /> Fullscreen
                    </button>
                    <button
                      type="button"
                      className="di-btn di-btn--danger"
                      onClick={() => activityActions.stopGame()}
                    >
                      <X size={13} /> Quit
                    </button>
                  </div>
                </>
              )}

              {activeTab === 'browser' && hasBrowserUrl && (
                <>
                  <div className="di-card">
                    <div className="di-card__thumb">
                      <Globe size={20} />
                    </div>
                    <div className="di-card__info">
                      <span className="di-card__title">{activeBrowserTab.title}</span>
                      <span className="di-card__sub">{activeBrowserTab.shown || activeBrowserTab.url}</span>
                    </div>
                  </div>
                  <div className="di-actions">
                    {activePage !== 'browser' && (
                      <button
                        type="button"
                        className="di-btn di-btn--primary"
                        onClick={() => onNavigate('browser')}
                      >
                        <Globe size={13} /> Focus Tab
                      </button>
                    )}
                    <button type="button" className="di-btn" onClick={() => onNavigate('games')}>
                      <Gamepad2 size={13} /> Games
                    </button>
                    <button type="button" className="di-btn" onClick={() => onNavigate('music')}>
                      <Music2 size={13} /> Music
                    </button>
                    <button type="button" className="di-btn" onClick={() => onOpenSettings('general')}>
                      <Settings size={13} /> Settings
                    </button>
                  </div>
                </>
              )}

              {activeTab === 'status' && (
                <>
                  <div className="di-card">
                    <div className="di-card__thumb">
                      <Sparkles size={18} />
                    </div>
                    <div className="di-card__info">
                      <span className="di-card__title">{timeStr} · {dateStr}</span>
                      <span className="di-card__sub">
                        {settings.widgetMode === 'status' ? (settings.customStatus || greeting) : greeting}
                      </span>
                    </div>
                  </div>
                  <div className="di-actions">
                    <button type="button" className="di-btn" onClick={() => onNavigate('games')}>
                      <Gamepad2 size={13} /> Games
                    </button>
                    <button type="button" className="di-btn" onClick={() => onNavigate('music')}>
                      <Music2 size={13} /> Music
                    </button>
                    <button type="button" className="di-btn" onClick={() => onOpenSettings('general')}>
                      <Settings size={13} /> Settings
                    </button>
                    <button type="button" className="di-btn" onClick={() => onNavigate('browser')}>
                      <Globe size={13} /> Browser
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  )
}
