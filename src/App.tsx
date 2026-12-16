import { useState } from 'react'
import { BackgroundLayer } from './components/Backgrounds'
import { BrowserView } from './components/BrowserView'
import { GamesView } from './components/GamesView'
import { HomePage } from './components/HomePage'
import { AiPage, ChatPage } from './components/Pages'
import { SettingsModal, type SettingsTab } from './components/SettingsModal'
import { Sidebar, type NavId } from './components/Sidebar'
import { TopBar } from './components/TopBar'

export default function App() {
  const [active, setActive] = useState<NavId>('home')
  const [modalTab, setModalTab] = useState<SettingsTab | null>(null)
  const [topBarHidden, setTopBarHidden] = useState(false)

  return (
    <div className="app">
      <BackgroundLayer />
      {!topBarHidden && <Sidebar active={active} onSelect={setActive} />}
      <TopBar
        hidden={topBarHidden}
        onToggleHidden={() => setTopBarHidden((v) => !v)}
        onOpenModal={setModalTab}
      />
      <main className="canvas">
        {active === 'home' && <HomePage />}
        {active === 'browser' && <BrowserView topBarHidden={topBarHidden} />}
        {active === 'games' && <GamesView />}
        {active === 'ai' && <AiPage />}
        {active === 'chat' && <ChatPage />}
      </main>
      {modalTab && <SettingsModal initialTab={modalTab} onClose={() => setModalTab(null)} />}
    </div>
  )
}
