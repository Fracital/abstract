import { useState } from 'react'
import { Sidebar, type NavId } from './components/Sidebar'
import { TopBar } from './components/TopBar'

export default function App() {
  const [active, setActive] = useState<NavId>('home')

  return (
    <div className="app">
      <Sidebar active={active} onSelect={setActive} />
      <TopBar active={active} onSelect={setActive} />
      <main className="canvas" />
    </div>
  )
}
