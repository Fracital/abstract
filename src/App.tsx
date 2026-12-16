import { useState } from 'react'
import { BrowserView } from './components/BrowserView'
import { DuckAiView } from './components/DuckAiView'
import { GamesView } from './components/GamesView'
import { HomePage } from './components/HomePage'
import { MiniPlayer, MusicView } from './components/MusicView'
import { ChatPage } from './components/Pages'
import { SettingsPage, type SettingsTab } from './components/SettingsPage'
import { Sidebar, type NavId } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { useV3Settings } from './store/settings'

export default function App() {
  const settings = useV3Settings()
  const [active, setActive] = useState<NavId>('home')
  const [modalTab, setModalTab] = useState<SettingsTab | null>(null)
  const [topBarHidden, setTopBarHidden] = useState(false)
  const browserVisible = active === 'browser' && !modalTab

  return (
    <div className="app">
      {!topBarHidden && (
        <Sidebar active={active} onSelect={(id) => {
            setModalTab(null)
            setActive(id)
          }} />
      )}
      {(active !== 'ai' || modalTab) && (
        <TopBar
          hidden={topBarHidden}
          onToggleHidden={() => setTopBarHidden((v) => !v)}
          onOpenModal={setModalTab}
          browserMode={browserVisible}
        />
      )}
      <main className="canvas">
        {(browserVisible || settings.holdTabs) && (
          <div hidden={!browserVisible}>
            <BrowserView topBarHidden={topBarHidden} visible={browserVisible} />
          </div>
        )}
        {modalTab ? (
          <SettingsPage initialTab={modalTab} onClose={() => setModalTab(null)} />
        ) : (
          <>
            {active === 'home' && <HomePage />}
            {active === 'games' && <GamesView />}
            {active === 'music' && <MusicView topBarHidden={topBarHidden} />}
            {active === 'ai' && <DuckAiView />}
            {active === 'chat' && <ChatPage />}
          </>
        )}
      </main>
      {active !== 'music' && settings.musicPlayer && (
        <MiniPlayer onOpenMusic={() => setActive('music')} />
      )}
    </div>
  )
}
