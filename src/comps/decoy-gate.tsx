import { useEffect, useRef, useState } from 'react'
import { startProxy } from '../proxy'
import './decoy-gate.css'

// DecoyGate shows the real bapujidental.edu landing page (proxied through scramjet)
// as a full-screen cover for the first few seconds of a fresh session, then reveals
// the app. A scraper that renders the page and bails early sees an ordinary college
// site, not the unblocker. It is strictly best-effort: any failure, or the hard
// timeout, dismisses it so real users are never stuck behind it.

const DECOY_URL = 'https://bapujidental.edu/'
const SHOW_MS = 10_000 // how long the decoy stays up on a fresh session
const BOOT_DEADLINE_MS = 4_000 // if the proxy frame is not up by now, skip the decoy
const SESSION_KEY = 'abstract:decoy:shown'

function alreadyShown() {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}

function markShown() {
  try {
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch {}
}

export default function DecoyGate() {
  const mount = useRef<HTMLDivElement>(null)
  const [done, setDone] = useState(() => {
    // Never gate a functional deep link (a remote-desktop room, or an explicit section).
    const params = new URL(window.location.href).searchParams
    if (params.has('room') || params.has('section')) return true
    return alreadyShown()
  })
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    if (done) return
    markShown()
    let cancelled = false
    let started = false
    const timers: number[] = []
    let frame: { iframe: HTMLIFrameElement; go: (url: string) => void; destroy: () => void } | null = null

    const dismiss = () => {
      if (cancelled) return
      setLeaving(true)
      timers.push(window.setTimeout(() => !cancelled && setDone(true), 400))
    }

    // Hard fail-safe: if no user interaction occurs before the deadline, dismiss without booting the engine.
    const bootDeadline = window.setTimeout(dismiss, BOOT_DEADLINE_MS)
    timers.push(bootDeadline)

    const boot = () => {
      if (cancelled || started) return
      started = true
      window.removeEventListener('pointerdown', boot)
      window.removeEventListener('keydown', boot)
      startProxy('scramjet')
        .then((engine) => {
          if (cancelled) return
          window.clearTimeout(bootDeadline)
          frame = engine.createFrame(0, () => {})
          const iframe = frame.iframe
          iframe.className = 'decoy-gate__frame'
          iframe.setAttribute('aria-hidden', 'true')
          iframe.tabIndex = -1
          mount.current?.append(iframe)
          frame.go(DECOY_URL)
          timers.push(window.setTimeout(dismiss, SHOW_MS))
        })
        .catch(dismiss)
    }

    window.addEventListener('pointerdown', boot, { once: true })
    window.addEventListener('keydown', boot, { once: true })

    return () => {
      cancelled = true
      window.removeEventListener('pointerdown', boot)
      window.removeEventListener('keydown', boot)
      for (const t of timers) window.clearTimeout(t)
      frame?.destroy()
    }
  }, [done])

  if (done) return null
  return (
    <div className={`decoy-gate${leaving ? ' decoy-gate--leaving' : ''}`} ref={mount}>
      <div className="decoy-gate__fallback">Loading…</div>
    </div>
  )
}
