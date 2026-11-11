import { createRoot } from 'react-dom/client'
import { BACKGROUND_PROPS, DEFAULT_BACKGROUND, loadBackground } from './backgrounds'
import './background.css'

const id = new URLSearchParams(location.search).get('bg') ?? DEFAULT_BACKGROUND

loadBackground(id)?.then(({ default: Background }) => {
  createRoot(document.getElementById('root')!).render(<Background {...BACKGROUND_PROPS[id]} />)
})
