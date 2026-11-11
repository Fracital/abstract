import { useState } from 'react'
import LiquidChrome from './comps/backgrounds/LiquidChrome'
import Home from './comps/home'
import Sidebar from './comps/sidebar'
import './App.css'

function App() {
  const [section, setSection] = useState('home')

  return (
    <div className="app">
      <Sidebar active={section} onSelect={setSection} />

      <LiquidChrome
        color="#9aa0a6"
        speed={0.12}
        amplitude={0.25}
        roughness={0.6}
        exposure={0.6}
        tilt={0.5}
        rippleStrength={0.6}
      />

      <Home onOpen={setSection} />
    </div>
  )
}

export default App
