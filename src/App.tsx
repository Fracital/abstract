import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { chatApi } from './chat-api'
import { usePlayer } from './music-player'
import type { BrowserLaunch } from './comps/browser'
import DecoyGate, { shouldSkipDecoy } from './comps/decoy-gate'
import Home from './comps/home'
import Pet from './comps/pet'
import RevAds from './comps/rev-ads'
import Sidebar from './comps/sidebar'
import Updates from './comps/updates'
import { useForwardPointer } from './forward-pointer'
import { useBackgroundSrc } from './background-src'
import { useSettings } from './settings-store'
import './App.css'

const Admin = lazy(() => import('./comps/admin'))
const Ai = lazy(() => import('./comps/ai'))
const Browser = lazy(() => import('./comps/browser'))
const Chat = lazy(() => import('./comps/chat'))
const ExtensionsPage = lazy(() => import('./comps/extensions-page'))
const Games = lazy(() => import('./comps/games'))
const Luna = lazy(() => import('./comps/luna'))
const Music = lazy(() => import('./comps/music'))
const MiniPlayer = lazy(() => import('./comps/music').then((mod) => ({ default: mod.MiniPlayer })))
const Plans = lazy(() => import('./comps/plans'))
const Profile = lazy(() => import('./comps/profile'))
const Remote = lazy(() => import('./comps/remote'))
const Settings = lazy(() => import('./comps/settings'))

const LAZY_SECTIONS = new Set([
  'settings',
  'admin',
  'games',
  'cloud',
  'ai',
  'chat',
  'profile',
  'music',
  'extensions',
  'remote',
  'plans',
])

function AppShell() {
  const { interactiveBackground } = useSettings()
  const backgroundSrc = useBackgroundSrc()
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState(() => {
    const params = new URL(window.location.href).searchParams
    return params.get('section') || (params.has('room') ? 'remote' : 'home')
  })
  const [launch, setLaunch] = useState<BrowserLaunch | null>(null)
  const [browserShown, setBrowserShown] = useState(false)

  const openBrowser = useCallback((url: string | null) => {
    setLaunch((previous) => ({ url, n: (previous?.n ?? 0) + 1 }))
    setBrowserShown(true)
  }, [])
  const minimizeBrowser = useCallback(() => setBrowserShown(false), [])
  const closeBrowser = useCallback(() => {
    setBrowserShown(false)
    setLaunch(null)
  }, [])
  const openSection = useCallback(
    (id: string) => {
      if (id === 'browser') return openBrowser(null)
      setSection(id)
      setBrowserShown(false)
    },
    [openBrowser],
  )

  const player = usePlayer()
  const track = player.queue[player.index] ?? null
  let activity = 'online'
  let detail = ''
  if (browserShown) activity = 'browsing'
  else if (section === 'games') activity = 'games'
  else if (section === 'ai') activity = 'ai'
  else if (section === 'chat') activity = 'chat'
  else if (section === 'music') activity = 'music'
  if (player.playing && track) {
    activity = section === 'music' ? 'music' : 'listening'
    detail = track.artist ? `${track.title} — ${track.artist}` : track.title
  }

  const [canReport, setCanReport] = useState(false)
  useEffect(() => {
    document.title = 'abstract'
  }, [])
  useEffect(() => {
    chatApi.me().then(({ profile }) => setCanReport(Boolean(profile))).catch(() => {})
  }, [])
  useEffect(() => {
    if (!canReport) return
    const report = () => chatApi.presence(activity, detail).catch(() => {})
    report()
    const timer = window.setInterval(report, 30_000)
    return () => window.clearInterval(timer)
  }, [canReport, activity, detail])

  useForwardPointer(backgroundRef, interactiveBackground && !browserShown, backgroundSrc)

  return (
    <div className="app">
      <Sidebar active={browserShown ? 'browser' : section} onSelect={openSection} />

      <iframe
        key={backgroundSrc}
        ref={backgroundRef}
        className="app_background"
        src={backgroundSrc}
        title="background"
        tabIndex={-1}
        aria-hidden="true"
        hidden={browserShown}
      />
      <div className="app_dim" />

      {!LAZY_SECTIONS.has(section) ? (
        <Home onOpen={openSection} onNavigate={openBrowser} />
      ) : (
        <Suspense fallback={null}>
          {section === 'settings' && <Settings onOpenPlans={() => setSection('plans')} />}
          {section === 'admin' && <Admin />}
          {section === 'games' && <Games />}
          {section === 'cloud' && <Luna />}
          {section === 'ai' && <Ai onNavigate={openBrowser} />}
          {section === 'chat' && <Chat onNavigate={openBrowser} onOpenProfile={() => setSection('profile')} />}
          {section === 'profile' && <Profile />}
          {section === 'music' && <Music />}
          {section === 'extensions' && <ExtensionsPage onOpenInBrowser={openBrowser} />}
          {section === 'remote' && <Remote />}
          {section === 'plans' && <Plans />}
        </Suspense>
      )}

      {launch && (
        <Suspense fallback={null}>
          <Browser
            launch={launch}
            visible={browserShown}
            onMinimize={minimizeBrowser}
            onClose={closeBrowser}
            onOpenSection={openSection}
          />
        </Suspense>
      )}
      {section !== 'music' && track && (
        <Suspense fallback={null}>
          <MiniPlayer onOpen={() => openSection('music')} />
        </Suspense>
      )}
      <RevAds hidden={browserShown} section={section} />
      <Updates />
      {section !== 'remote' && <Pet />}
    </div>
  )
}

function App() {
  const [ready, setReady] = useState(shouldSkipDecoy)
  if (!ready) return <DecoyGate onDone={() => setReady(true)} />
  return <AppShell />
}

export default App
