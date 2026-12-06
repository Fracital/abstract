import { useEffect, useRef, useState } from 'react'
import { startProxy, type ProxyFrame } from '../proxy'
import { ReloadIcon } from './icons'
import './roblox.css'

const HOME = 'https://www.roblox.com/'

let robloxTabSeq = 95000

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

function Roblox() {
  const holderRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<ProxyFrame | null>(null)
  const [tabId] = useState(() => robloxTabSeq++)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    let cancelled = false
    let frame: ProxyFrame | null = null
    setLoaded(false)
    setError('')

    // Roblox must run under Scramjet specifically: the /blox/ player reads the
    // signed-in session from Scramjet's cookie jar on this origin, and the
    // launch plugin (frame option below) turns Play into /blox/?placeId=.
    startProxy('scramjet').then(
      (engine) => {
        if (cancelled) return
        frame = engine.createFrame(tabId, () => {}, { roblox: true })
        frameRef.current = frame
        const iframe = frame.iframe
        iframe.className = 'roblox__frame'
        iframe.title = 'Roblox'
        iframe.allow = 'autoplay; fullscreen; gamepad; microphone; clipboard-read; clipboard-write'
        iframe.addEventListener('load', () => {
          if (!cancelled) setLoaded(true)
        })
        holder.replaceChildren(iframe)
        frame.go(HOME)
      },
      (reason: unknown) => {
        if (!cancelled) setError(messageOf(reason))
      },
    )

    return () => {
      cancelled = true
      frameRef.current = null
      frame?.destroy()
      holder.replaceChildren()
    }
  }, [tabId, attempt])

  const reload = () => {
    if (frameRef.current) {
      setLoaded(false)
      frameRef.current.go(HOME)
    } else {
      setAttempt((current) => current + 1)
    }
  }

  return (
    <main className="roblox">
      <header className="roblox__bar">
        <h1 className="roblox__title">roblox</h1>
        <p className="roblox__hint">sign in, then press play. the game opens in its own window</p>
        <button type="button" className="roblox__button" onClick={reload} aria-label="reload roblox">
          <ReloadIcon className="roblox__icon" />
        </button>
      </header>

      <div className="roblox__view">
        <div ref={holderRef} className="roblox__holder" />

        {!loaded && (
          <div className={`roblox__loading ${error ? '' : 'roblox__loading--busy'}`} role={error ? 'alert' : undefined}>
            <img className="roblox__loading-logo" src="/logo.png" alt="" />
            {error ? <span className="roblox__error">couldn't start secure connection: {error}</span> : <span>loading roblox…</span>}
          </div>
        )}
      </div>
    </main>
  )
}

export default Roblox
