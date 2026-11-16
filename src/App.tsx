import { useRef, useState } from 'react'
import Ai from './comps/ai'
import Admin from './comps/admin'
import Browser from './comps/browser'
import Chat from './comps/chat'
import Games from './comps/games'
import Home from './comps/home'
import Music, { MiniPlayer } from './comps/music'
import Pet from './comps/pet'
import Profile from './comps/profile'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import { useForwardPointer } from './forward-pointer'
import { THEMES, useSettings } from './settings-store'
import './App.css'

function App() {
  const { background, reduceMotion, interactiveBackground, tintBackground, theme } = useSettings()
  const backgroundParams = new URLSearchParams({ bg: background })
  if (tintBackground) backgroundParams.set('accent', THEMES[theme].color)
  if (reduceMotion) backgroundParams.set('still', '')
  const backgroundSrc = `/background.html?${backgroundParams}`
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState('home')
  const [site, setSite] = useState<string | null>(null)

  useForwardPointer(backgroundRef, interactiveBackground && site === null, backgroundSrc)

  const select = (id: string) => {
    if (id === 'roblox') {
      // When a robloxWebport URL is configured, open it directly in a new tab — it uses
      // WebTransport/QUIC, which can't go through the Scramjet proxy. Otherwise fall back
      // to opening roblox.com in the proxy browser.
      const webport = import.meta.env.VITE_ROBLOX_URL
      if (webport) window.open(webport, '_blank', 'noopener,noreferrer')
      else setSite('https://www.roblox.com/')
      return
    }
    setSection(id)
    setSite(null)
  }

  return (
    <div className="app">
      <Sidebar active={section} onSelect={select} />

      <iframe
        key={backgroundSrc}
        ref={backgroundRef}
        className="app_background"
        src={backgroundSrc}
        title="background"
        tabIndex={-1}
        aria-hidden="true"
        hidden={site !== null}
      />
      <div className="app_dim" />

      {section === 'settings' && <Settings />}
      {section === 'admin' && <Admin />}
      {section === 'games' && <Games />}
      {section === 'ai' && <Ai onNavigate={setSite} />}
      {section === 'chat' && <Chat onNavigate={setSite} onOpenProfile={() => setSection('profile')} />}
      {section === 'profile' && <Profile />}
      {section === 'music' && <Music />}
      {!['settings', 'admin', 'games', 'ai', 'chat', 'profile', 'music'].includes(section) && (
        <Home onOpen={setSection} onNavigate={setSite} />
      )}

      {site && <Browser key={site} url={site} onClose={() => setSite(null)} />}
      {section !== 'music' && <MiniPlayer onOpen={() => select('music')} />}
      <Pet />
    </div>
  )
}

export default App
