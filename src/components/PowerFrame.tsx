import { useEffect, useRef, useState } from 'react'
import { hideScrollbars } from '../lib/frame-utils'
import { bootPowerMouse, onPmNavigate, type PmFrame } from '../lib/stomp'
import { browserActions } from '../store/browser'

/** One powerMouse (STomp) frame per tab; stays mounted so tab state survives switching. */
export function PowerFrame({ tabId, url, nav, visible }: { tabId: number; url: string; nav: number; visible: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<PmFrame | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    bootPowerMouse()
      .then((controller) => {
        if (!alive || !hostRef.current) return
        const frame = controller.createFrame()
        frame.element.className = 'bv__frame'
        frame.element.title = 'Proxied page'
        frame.element.addEventListener('load', () => hideScrollbars(frame.element))
        hostRef.current.appendChild(frame.element)
        frameRef.current = frame
        browserActions.setHandle(tabId, {
          back: () => frame.back(),
          forward: () => frame.forward(),
          reload: () => frame.reload(),
        })
        setReady(true)
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'Proxy failed to start'))
    const off = onPmNavigate((info, frame) => {
      if (frame !== frameRef.current) return
      hideScrollbars(frame.element)
      browserActions.setMeta(tabId, { title: info.title, shown: info.url })
    })
    return () => {
      alive = false
      off()
      browserActions.setHandle(tabId, null)
      frameRef.current?.element.remove()
      frameRef.current = null
    }
  }, [tabId])

  useEffect(() => {
    const frame = frameRef.current?.element
    if (!ready || !visible || !frame) return
    // A document can become visible while requests are still holding its load event.
    const apply = () => hideScrollbars(frame)
    apply()
    const timer = window.setInterval(apply, 250)
    return () => window.clearInterval(timer)
  }, [ready, visible])

  useEffect(() => {
    if (!ready || !url) return
    setError('')
    let current = true
    void frameRef.current?.go(url).catch((e: unknown) => {
      if (current) setError(String(e))
    })
    return () => { current = false }
  }, [ready, url, nav])

  return (
    <div className="bv__pm" style={{ display: visible ? 'block' : 'none' }}>
      <div ref={hostRef} className="bv__pm-host" />
      {error && <div className="bv__pm-error">{error}</div>}
    </div>
  )
}
