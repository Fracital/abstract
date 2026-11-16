import { useEffect, useRef } from 'react'
import './ad-banner.css'

// Adsterra 728x90 iframe banner. The invoke script reads a global `atOptions`
// object and injects the ad into wherever its <script> tag lives, so both the
// options script and the invoke script are appended into the slot element.
const AD_KEY = '427133cdb2bc5dec94ac6f7e840c3efc'

function AdBanner() {
  const slotRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const slot = slotRef.current
    if (!slot || slot.dataset.loaded === 'true') return
    slot.dataset.loaded = 'true'

    const options = document.createElement('script')
    options.text = `atOptions = { 'key' : '${AD_KEY}', 'format' : 'iframe', 'height' : 90, 'width' : 728, 'params' : {} };`
    const invoke = document.createElement('script')
    invoke.src = `https://bicea.org/22/${AD_KEY}`
    invoke.async = true

    slot.appendChild(options)
    slot.appendChild(invoke)
  }, [])

  return (
    <aside className="ad-banner" aria-label="advertisement">
      <span className="ad-banner_label">advertisement</span>
      <div ref={slotRef} className="ad-banner_slot" />
    </aside>
  )
}

export default AdBanner
