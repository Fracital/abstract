import { useRef, useState } from 'react'
import Browser from './comps/browser'
import Games from './comps/games'
import Home from './comps/home'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import { useForwardPointer } from './forward-pointer'
import { useSettings } from './settings-store'
import './App.css'

function App() {
  const { background, reduceMotion, interactiveBackground } = useSettings()
  const backgroundSrc = `/background.html?bg=${background}${reduceMotion ? '&still' : ''}`
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState('home')
  const [site, setSite] = useState<string | null>(null)

  useForwardPointer(backgroundRef, interactiveBackground && site === null, backgroundSrc)

  const select = (id: string) => {
    setSection(id)
    setSite(null)
  }

  return (
    <div className="app">
      <Sidebar active={section} onSelect={select} />

      <iframe
        key={backgroundSrc}
        ref={backgroundRef}
        className="app__background"
        src={backgroundSrc}
        title="background"
        tabIndex={-1}
        aria-hidden="true"
        hidden={site !== null}
      />
      <div className="app__tint" />
      <div className="app__dim" />

      {section === 'settings' && <Settings />}
      {section === 'games' && <Games />}
      {section !== 'settings' && section !== 'games' && (
        <Home onOpen={setSection} onNavigate={setSite} />
      )}

      {site && <Browser key={site} url={site} onClose={() => setSite(null)} />}
    </div>
  )
}

export default App
