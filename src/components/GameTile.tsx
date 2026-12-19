import { Star } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { loadLuminCover, type LuminGame } from '../lib/lumin'

export function GameTile({ game, favourite, opening, onPlay, onFavourite }: {
  game: LuminGame
  favourite: boolean
  opening: boolean
  onPlay: () => void
  onFavourite: () => void
}) {
  const coverRef = useRef<HTMLSpanElement>(null)
  const [cover, setCover] = useState('')
  const [loadedCover, setLoadedCover] = useState('')
  const coverReady = !!cover && loadedCover === cover
  useEffect(() => {
    const token = game.image_token
    const element = coverRef.current
    if (!token || !element) return
    let alive = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void loadLuminCover(token).then((src) => { if (alive) setCover(src) }).catch(() => {})
    }, { rootMargin: '240px' })
    observer.observe(element)
    return () => { alive = false; observer.disconnect() }
  }, [game.image_token])

  return (
    <article className="gv__tile">
      <button type="button" className="gv__card" onClick={onPlay} aria-busy={opening}>
        <span className="gv__cover" ref={coverRef}>
          {!coverReady && <span className="gv__fallback" aria-hidden="true">{game.name.slice(0, 1).toUpperCase()}</span>}
          {cover && <img src={cover} alt="" decoding="async" data-loaded={coverReady} onLoad={() => setLoadedCover(cover)} onError={() => setCover('')} />}
          {opening ? (
            <span className="gv__opening">Opening…</span>
          ) : (
            <span className="gv__name">{game.name}</span>
          )}
        </span>
      </button>
      <button
        type="button" className="gv__favourite" aria-pressed={favourite}
        aria-label={`Favourite ${game.name}`} title={favourite ? 'Remove favourite' : 'Add to favourites'}
        onClick={onFavourite}
      >
        <Star size={17} fill={favourite ? 'currentColor' : 'none'} />
      </button>
    </article>
  )
}
