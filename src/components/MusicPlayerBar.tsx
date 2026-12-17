import { Disc3, Heart, ListMusic, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { useState } from 'react'
import { artUrl, formatTime, getCurrentTrack, musicActions, trackKey, useMusicStore } from '../store/music'
import './MusicPlayerBar.css'

export function TrackArt({ src, className = '' }: { src: string; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <div className={`mv-art ${className}`}>
      {src && !broken ? (
        <img src={artUrl(src)} alt="" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <Disc3 size={20} className="mv-art__fallback" />
      )}
    </div>
  )
}

export function EqBars() {
  return (
    <span className="mv-eq" aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  )
}

export function PlayerDock({ queueOpen, onToggleQueue }: { queueOpen: boolean; onToggleQueue: () => void }) {
  const store = useMusicStore()
  const current = getCurrentTrack(store)
  const activeKey = current ? trackKey(current) : ''
  const likedKeys = new Set(store.liked.map(trackKey))
  const isLiveStream = current?.source === 'radio'
  return (
      <footer className="mv-dock">
        <div className="mv-dock__track">
          {current ? (
            <>
              <TrackArt src={current.artwork} className="mv-dock__art" />
              <div className="mv-dock__meta">
                <span className="mv-dock__title">{current.title}</span>
                <span className="mv-dock__artist">{current.artist}</span>
              </div>
              <button
                type="button"
                className={`mv-icon-btn ${likedKeys.has(activeKey) ? 'mv-icon-btn--liked' : ''}`}
                onClick={() => musicActions.toggleLike(current)}
                aria-label="Like track"
              >
                <Heart size={15} fill={likedKeys.has(activeKey) ? 'currentColor' : 'none'} />
              </button>
            </>
          ) : (
            <div className="mv-dock__idle">
              <Radio size={16} />
              <span>{store.source === 'deezer' ? 'Select a song to play its 30-second preview' : 'Select a song to play'}</span>
            </div>
          )}
        </div>

        <div className="mv-dock__center">
          <div className="mv-dock__transport">
            <button
              type="button"
              className={`mv-icon-btn ${store.shuffle ? 'mv-icon-btn--on' : ''}`}
              onClick={() => musicActions.toggleShuffle()}
              aria-label="Shuffle"
            >
              <Shuffle size={15} />
            </button>
            <button
              type="button"
              className="mv-icon-btn"
              onClick={() => musicActions.prev()}
              disabled={!current}
              aria-label="Previous"
            >
              <SkipBack size={16} />
            </button>
            <button
              type="button"
              className="mv-play-fab"
              onClick={() => musicActions.toggle()}
              disabled={!current}
              aria-label={store.playing ? 'Pause' : 'Play'}
            >
              {store.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
            </button>
            <button
              type="button"
              className="mv-icon-btn"
              onClick={() => musicActions.next()}
              disabled={!current}
              aria-label="Next"
            >
              <SkipForward size={16} />
            </button>
            <button
              type="button"
              className={`mv-icon-btn ${store.repeat !== 'off' ? 'mv-icon-btn--on' : ''}`}
              onClick={() => musicActions.cycleRepeat()}
              aria-label="Repeat"
            >
              {store.repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
            </button>
          </div>

          <div className="mv-dock__timeline">
            <span className="mv-dock__clock">{formatTime(store.currentTime)}</span>
            <input
              type="range"
              className="mv-slider"
              min={0}
              max={store.duration > 0 ? store.duration : 100}
              step={0.5}
              disabled={!current || Boolean(isLiveStream)}
              value={isLiveStream ? 100 : Math.min(store.currentTime, store.duration || 100)}
              onChange={(e) => musicActions.seek(Number(e.target.value))}
              aria-label="Seek"
            />
            <span className="mv-dock__clock">
              {current?.source === 'radio' ? 'LIVE' : formatTime(store.duration)}
            </span>
          </div>
        </div>

        <div className="mv-dock__right">
          <button
            type="button"
            className={`mv-icon-btn ${queueOpen ? 'mv-icon-btn--on' : ''}`}
            onClick={() => onToggleQueue()}
            aria-label="Toggle queue"
          >
            <ListMusic size={16} />
          </button>
          <button
            type="button"
            className="mv-icon-btn"
            onClick={() => musicActions.toggleMute()}
            aria-label="Mute"
          >
            {store.muted || store.volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            className="mv-slider mv-slider--vol"
            min={0}
            max={1}
            step={0.02}
            value={store.muted ? 0 : store.volume}
            onChange={(e) => musicActions.setVolume(Number(e.target.value))}
            aria-label="Volume"
          />
        </div>
      </footer>
  )
}

export function MiniPlayer({ onOpenMusic }: { onOpenMusic: () => void }) {
  const store = useMusicStore()
  const current = getCurrentTrack(store)
  if (!current) return null

  return (
    <div className="mv-mini" role="region" aria-label="Mini music player">
      <button type="button" className="mv-mini__lead" onClick={onOpenMusic} title="Open Music">
        <TrackArt src={current.artwork} className="mv-mini__art" />
        <div className="mv-mini__meta">
          <span className="mv-mini__title">{current.title}</span>
          <span className="mv-mini__artist">{current.artist}</span>
        </div>
      </button>
      <button
        type="button"
        className="mv-mini__btn"
        onClick={() => musicActions.toggle()}
        aria-label={store.playing ? 'Pause' : 'Play'}
      >
        {store.playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
      </button>
      <button
        type="button"
        className="mv-mini__btn"
        onClick={() => musicActions.next()}
        aria-label="Next track"
      >
        <SkipForward size={14} />
      </button>
    </div>
  )
}
