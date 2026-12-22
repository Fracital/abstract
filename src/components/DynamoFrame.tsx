import { useEffect, useRef, useState } from 'react'
import { bootDynamo, type DynamoFrameHandle } from '../lib/dynamo'
import { hideScrollbars } from '../lib/frame-utils'
import { browserActions } from '../store/browser'
import { useV3Settings } from '../store/settings'

function titleFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** One Dynamo frame per tab; stays mounted so tab state survives switching. */
export function DynamoFrame({
  tabId,
  url,
  nav,
  visible,
}: {
  tabId: number
  url: string
  nav: number
  visible: boolean
}) {
  const settings = useV3Settings()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const frameRef = useRef<DynamoFrameHandle | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    let offNav: (() => void) | undefined
    const iframe = iframeRef.current
    if (!iframe) return

    const syncTitle = () => {
      hideScrollbars(iframe)
      try {
        const docTitle = iframe.contentDocument?.title?.trim()
        if (docTitle) browserActions.setMeta(tabId, { title: docTitle })
      } catch {}
    }

    iframe.addEventListener('load', syncTitle)

    bootDynamo()
      .then((dy) => {
        if (!alive || !iframeRef.current) return
        const handle = dy.frame(iframeRef.current)
        frameRef.current = handle
        offNav = handle.onnavigate((nextUrl) => {
          hideScrollbars(iframe)
          let docTitle = ''
          try {
            docTitle = iframe.contentDocument?.title?.trim() || ''
          } catch {}
          browserActions.setMeta(tabId, {
            shown: nextUrl,
            title: docTitle || titleFromUrl(nextUrl),
          })
        })
        browserActions.setHandle(tabId, {
          back: () => handle.back(),
          forward: () => handle.forward(),
          reload: () => handle.reload(),
        })
        setReady(true)
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'Dynamo proxy failed to start')
      })

    return () => {
      alive = false
      iframe.removeEventListener('load', syncTitle)
      offNav?.()
      browserActions.setHandle(tabId, null)
      frameRef.current = null
      setReady(false)
    }
  }, [tabId, settings.dynamoTransport, settings.dynamoCodec, settings.wispServer])

  useEffect(() => {
    const iframe = iframeRef.current
    if (!ready || !visible || !iframe) return
    const apply = () => hideScrollbars(iframe)
    apply()
    const timer = window.setInterval(apply, 250)
    return () => window.clearInterval(timer)
  }, [ready, visible])

  useEffect(() => {
    if (!ready || !url || !frameRef.current) return
    setError('')
    try {
      frameRef.current.go(url)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [ready, url, nav])

  return (
    <div className="bv__pm" style={{ display: visible ? 'block' : 'none' }}>
      <div className="bv__pm-host">
        <iframe ref={iframeRef} className="bv__frame" title="Proxied page (Dynamo)" />
      </div>
      {error && <div className="bv__pm-error">{error}</div>}
    </div>
  )
}
