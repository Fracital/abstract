import { useEffect, useRef, useState } from 'react'
import './ad-banner.css'

// Adsterra 728x90 banner. It runs inside an isolated iframe document so the
// vendor loader executes exactly as it would on a plain HTML page: its own
// injection and its Referer-gated request both work, which a single-page app's
// live DOM otherwise breaks. If the slot stays empty, the unit has no fill yet
// (new key / geo) or the browser is blocking the ad vendor.
const AD_KEY = '427133cdb2bc5dec94ac6f7e840c3efc'
const BANNER_WIDTH = 728
const BANNER_HEIGHT = 90

const AD_DOC =
  `<!doctype html><html><head><meta charset="utf-8">` +
  `<style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}</style></head><body>` +
  `<script>atOptions={'key':'${AD_KEY}','format':'iframe','height':90,'width':728,'params':{}};</script>` +
  `<script src="https://bicea.org/22/${AD_KEY}"></script>` +
  `</body></html>`

function AdBanner() {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    const node = viewportRef.current
    if (!node) return
    const update = () => {
      const available = node.clientWidth
      if (available > 0) setScale(Math.min(1, available / BANNER_WIDTH))
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <aside className="ad-banner" aria-label="advertisement">
      <span className="ad-banner_label">advertisement</span>
      <div
        ref={viewportRef}
        className="ad-banner_viewport"
        style={{ height: `${Math.round(BANNER_HEIGHT * scale)}px` }}
      >
        <iframe
          className="ad-banner_frame"
          title="advertisement"
          width={BANNER_WIDTH}
          height={BANNER_HEIGHT}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          scrolling="no"
          srcDoc={AD_DOC}
          style={scale < 1 ? { transform: `scale(${scale})` } : undefined}
        />
      </div>
    </aside>
  )
}

export default AdBanner
