import { createRoot } from 'react-dom/client'
import { BACKGROUND_PROPS, DEFAULT_BACKGROUND, loadBackground } from './backgrounds'
import './background.css'

const params = new URLSearchParams(location.search)
const id = params.get('bg') ?? DEFAULT_BACKGROUND
const still = params.has('still')

const matchMedia = window.matchMedia.bind(window)
window.matchMedia = (query: string) => {
  if (!query.includes('prefers-reduced-motion')) return matchMedia(query)
  const matches = query.includes('no-preference') ? !still : still
  return Object.assign(new EventTarget(), {
    media: query,
    matches,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
  }) as MediaQueryList
}

loadBackground(id)?.then(({ default: Background }) => {
  createRoot(document.getElementById('root')!).render(<Background {...BACKGROUND_PROPS[id]} />)
})
