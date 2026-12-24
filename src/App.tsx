import { lazy, Suspense, useEffect, useState } from 'react'
import { DynamicIsland } from './components/DynamicIsland'
import { HomePage } from './components/HomePage'
import { type SettingsTab } from './components/SettingsPage'
import { Sidebar, type NavId } from './components/Sidebar'
import { SilkBackground } from './components/SilkBackground'
import { TopBar } from './components/TopBar'
import { TosGate } from './components/TosGate'
import { getForcedRole, isTeacherRole, type RoleAssessment } from './lib/role-categorizer'
import { browserActions } from './store/browser'
import { ACCENTS, useV3Settings } from './store/settings'

const BrowserView = lazy(() => import('./components/BrowserView').then((m) => ({ default: m.BrowserView })))
const GamesView = lazy(() => import('./components/GamesView').then((m) => ({ default: m.GamesView })))
const MusicView = lazy(() => import('./components/MusicView').then((m) => ({ default: m.MusicView })))
const MiniPlayer = lazy(() => import('./components/MusicPlayerBar').then((m) => ({ default: m.MiniPlayer })))
const ChatView = lazy(() => import('./components/chat/ChatView').then((m) => ({ default: m.ChatView })))
const DuckAiView = lazy(() => import('./components/DuckAiView').then((m) => ({ default: m.DuckAiView })))
const SettingsPage = lazy(() => import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const EduTutoringPage = lazy(() => import('./components/EduTutoringPage').then((m) => ({ default: m.EduTutoringPage })))
const DeskView = lazy(() => import('./components/DeskView').then((m) => ({ default: m.DeskView })))

export default function App() {
  const settings = useV3Settings()
  const [teacherMode, setTeacherMode] = useState(() => {
    const forced = getForcedRole()
    return forced ? isTeacherRole(forced) : false
  })
  const [active, setActive] = useState<NavId>('home')
  const [modalTab, setModalTab] = useState<SettingsTab | null>(null)
  const [topBarHidden, setTopBarHidden] = useState(false)
  const [musicQuery, setMusicQuery] = useState('')

  useEffect(() => {
    const onRole = (ev: Event) => {
      const detail = (ev as CustomEvent<RoleAssessment>).detail
      if (detail && isTeacherRole(detail.role)) setTeacherMode(true)
    }
    window.addEventListener('abstract:role-detected', onRole)
    return () => window.removeEventListener('abstract:role-detected', onRole)
  }, [])

  if (teacherMode) {
    return (
      <Suspense fallback={null}>
        <EduTutoringPage />
      </Suspense>
    )
  }

  const browserVisible = active === 'browser' && !modalTab
  const musicVisible = active === 'music' && !modalTab
  const lightMode = document.documentElement.dataset.theme === 'light'
  const reduceMotion = settings.reduceMotion || !settings.animations || settings.lowPowerMode
  const auroraColors = ACCENTS[settings.accent]?.aurora ?? ACCENTS.default.aurora

  function selectPage(page: NavId) {
    setModalTab(null)
    setActive(page)
    if (page !== 'music') setMusicQuery('')
  }

  function openInBrowser(input: string) {
    if (!input.trim()) return
    browserActions.open(input, settings.searchEngine)
    selectPage('browser')
  }

  return (
    <div className="app" data-island={settings.dynamicIsland ? '' : undefined}>
      <SilkBackground colors={auroraColors} lightMode={lightMode} paused={reduceMotion} />
      {settings.dynamicIsland && (
        <DynamicIsland
          activePage={active}
          topBarHidden={topBarHidden}
          onShowTopBar={() => setTopBarHidden(false)}
          onNavigate={selectPage}
          onOpenSettings={setModalTab}
        />
      )}
      {!topBarHidden && (
        <Sidebar active={active} onSelect={selectPage} />
      )}
      <TopBar
        hidden={topBarHidden}
        onToggleHidden={() => setTopBarHidden((v) => !v)}
        onOpenModal={setModalTab}
        browserMode={browserVisible}
        musicSearch={musicVisible ? { value: musicQuery, onChange: setMusicQuery } : undefined}
      />
      <main className="canvas">
        <Suspense fallback={null}>
          {(browserVisible || settings.holdTabs) && (
            <div hidden={!browserVisible}>
              <BrowserView topBarHidden={topBarHidden} visible={browserVisible} />
            </div>
          )}
          {modalTab ? (
            <SettingsPage initialTab={modalTab} onClose={() => setModalTab(null)} />
          ) : (
            <>
              {active === 'home' && <HomePage onBrowse={openInBrowser} />}
              {active === 'games' && <GamesView topBarHidden={topBarHidden} />}
              {active === 'music' && <MusicView topBarHidden={topBarHidden} query={musicQuery} onSearch={setMusicQuery} />}
              {active === 'chat' && <ChatView topBarHidden={topBarHidden} onAccount={() => setModalTab('account')} />}
              {active === 'ai' && <DuckAiView topBarHidden={topBarHidden} />}
              {active === 'desk' && <DeskView topBarHidden={topBarHidden} />}
            </>
          )}
        </Suspense>
      </main>
      {!settings.dynamicIsland && active !== 'music' && settings.musicPlayer && (
        <Suspense fallback={null}>
          <MiniPlayer onOpenMusic={() => selectPage('music')} />
        </Suspense>
      )}
      <TosGate />
    </div>
  )
}
