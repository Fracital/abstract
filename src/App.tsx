import MoltenMetal from './comps/MoltenMetal'
import Sidebar from './comps/sidebar'
import './App.css'

function App() {
  return (
    <div className="app">
      <Sidebar />

      <MoltenMetal
        colors={['#2b2f33', '#5c6368', '#9aa0a6']}
        coreColor="#d4d8dc"
        backgroundColor="#09090a"
        brightness={1.15}
        swirl={1.1}
      />

      <div className="overlay">
        <h1>abstract</h1>
      </div>
    </div>
  )
}

export default App
