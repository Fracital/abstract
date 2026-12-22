import { useState } from 'react'
import { ChatView } from './components/chat/ChatView'
import { BrowserView } from './components/BrowserView'
import { DuckAiView } from './components/DuckAiView'
import { DynamicIsland } from './components/DynamicIsland'
import { GamesView } from './components/GamesView'
import { HomePage } from './components/HomePage'
import { MiniPlayer, MusicView } from './components/MusicView'
import { SettingsPage, type SettingsTab } from './components/SettingsPage'
import { Sidebar, type NavId } from './components/Sidebar'
import { SilkBackground } from './components/SilkBackground'
import { TopBar } from './components/TopBar'
import { browserActions } from './store/browser'
import { ACCENTS, useV3Settings } from './store/settings'

export default function App() {
  const settings = useV3Settings()
  const [active, setActive] = useState<NavId>('home')
  const [modalTab, setModalTab] = useState<SettingsTab | null>(null)
  const [topBarHidden, setTopBarHidden] = useState(false)
  const [musicQuery, setMusicQuery] = useState('')
  const browserVisible = active === 'browser' && !modalTab
  const musicVisible = active === 'music' && !modalTab
  const lightMode = document.documentElement.dataset.theme === 'light'
  const reduceMotion = settings.reduceMotion || !settings.animations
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
          </>
        )}
      </main>
      {!settings.dynamicIsland && active !== 'music' && settings.musicPlayer && (
        <MiniPlayer onOpenMusic={() => selectPage('music')} />
      )}
    </div>
  )
}
