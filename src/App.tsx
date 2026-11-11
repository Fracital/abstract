import { useState } from 'react'
import Browser from './comps/browser'
import Home from './comps/home'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import { useSettings } from './settings-store'
import './App.css'

function App() {
  const { background, openSites } = useSettings()
  const [section, setSection] = useState('home')
  const [site, setSite] = useState<string | null>(null)

  const select = (id: string) => {
    setSection(id)
    setSite(null)
  }

  const openSite = (url: string) => {
    if (openSites === 'tab') window.open(url, '_blank', 'noopener')
    else setSite(url)
  }

  return (
    <div className="app">
      <Sidebar active={section} onSelect={select} />

      <iframe
        key={background}
        className="app__background"
        src={`/background.html?bg=${background}`}
        title="background"
        tabIndex={-1}
        aria-hidden="true"
        hidden={site !== null}
      />
      <div className="app__tint" />
      <div className="app__dim" />

      {section === 'settings' ? <Settings /> : <Home onOpen={setSection} onNavigate={openSite} />}

      {site && <Browser key={site} url={site} onClose={() => setSite(null)} />}
    </div>
  )
}

export default App
