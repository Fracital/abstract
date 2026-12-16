import { useState } from 'react'
import { BrowserView } from './components/BrowserView'
import { DuckAiView } from './components/DuckAiView'
import { GamesView } from './components/GamesView'
import { HomePage } from './components/HomePage'
import { MiniPlayer, MusicView } from './components/MusicView'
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

  function selectPage(page: NavId) {
    setModalTab(null)
    setActive(page)
  }

  return (
    <div className="app">
      {!topBarHidden && (
        <Sidebar active={active} onSelect={selectPage} />
      )}
      <TopBar
        hidden={topBarHidden}
        onToggleHidden={() => setTopBarHidden((v) => !v)}
        onOpenModal={setModalTab}
        browserMode={browserVisible}
        notchOnly={!modalTab && active === 'ai'}
      />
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
            {active === 'games' && <GamesView topBarHidden={topBarHidden} />}
            {active === 'music' && <MusicView topBarHidden={topBarHidden} />}
            {active === 'ai' && <DuckAiView />}
          </>
        )}
      </main>
      {active !== 'music' && settings.musicPlayer && (
        <MiniPlayer onOpenMusic={() => selectPage('music')} />
      )}
    </div>
  )
}
