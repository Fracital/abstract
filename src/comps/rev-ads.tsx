import { useEffect } from 'react'
import { usePrivacyChoices } from '../privacy'
import './rev-ads.css'

const REV_SCRIPT_RE = /^(?:https?:)?\/\/js\.rev\.iq\/[a-z0-9.-]+$/i
const ADCASH_SCRIPT_ID = 'aclib'
const ADCASH_SCRIPT_SRC = 'https://acscdn.com/script/aclib.js'
const ADCASH_ZONE_ID = 'o5w2dd4z75'

type AdWindow = Window & {
  __reviqRewardedGate?: boolean
  aclib?: {
    runAutoTag?: (options: { zoneId: string }) => void
    runPop?: (options: { zoneId: string }) => void
  }
}

function isFramed(): boolean {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

function isS3Embed(): boolean {
  if (!isFramed()) return false
  const origins = (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins
  if (origins) {
    for (let i = 0; i < origins.length; i += 1) {
      if (origins[i].toLowerCase().includes('amazonaws.com')) return true
    }
  }
  return document.referrer.toLowerCase().includes('amazonaws.com')
}

function getRevMetaSrc(): string | null {
  const src = document.querySelector<HTMLMetaElement>('meta[name="abstract-ad-script"]')?.content?.trim()
  return src && REV_SCRIPT_RE.test(src) ? src : null
}

function getRevScriptElement(): HTMLScriptElement | null {
  return document.querySelector<HTMLScriptElement>('script[src*="js.rev.iq/"]')
}

function registerAdStatus(publisherAds: boolean) {
  const getStatus = () => {
    const win = window as AdWindow
    const revScript = getRevScriptElement()
    const revScriptLoaded = Boolean(
      revScript && revScript.dataset.revState !== 'loading' && revScript.dataset.revState !== 'error',
    )
    const adcashLoaded = Boolean(document.getElementById(ADCASH_SCRIPT_ID) && win.aclib?.runAutoTag)
    return Object.freeze({
      format: 'popunder+interstitial',
      publisherAds,
      revScriptLoaded,
      adcashLoaded,
    })
  }
  Object.defineProperty(window, '__abstractAdStatus', {
    configurable: true,
    enumerable: true,
    writable: false,
    value: getStatus,
  })
}

// Ads are popunder + interstitial only — no on-page display/banner units anywhere.
// Adcash AutoTag delivers the popunder/interstitial formats; rev.iq's own popunder
// runs on main domains while its sticky/display overlays stay hidden via CSS.
function RevAds({ hidden, section }: { hidden: boolean; section?: string }) {
  const { publisherAds } = usePrivacyChoices()
  const s3Embed = isS3Embed()
  const inBrowser = section === 'browser'
  const hasRevConfig = !s3Embed && Boolean(getRevScriptElement() || getRevMetaSrc())

  // Keep rev.iq sticky/display overlays suppressed everywhere (popunder-only site).
  useEffect(() => {
    document.documentElement.toggleAttribute('data-popunder-only', true)
    return () => document.documentElement.removeAttribute('data-popunder-only')
  }, [])

  // Prevent third-party popunder/interstitial overlays from swallowing clicks
  // over the built-in proxy browser iframe.
  useEffect(() => {
    if (!inBrowser) return
    const stripOverlays = () => {
      for (const node of Array.from(document.body.children)) {
        if (!(node instanceof HTMLElement) || node.id === 'root') continue
        const style = window.getComputedStyle(node)
        const z = Number.parseInt(style.zIndex || '0', 10)
        if (style.position === 'fixed' && (z >= 9999 || node.tagName === 'IFRAME' || node.tagName === 'A')) {
          node.style.setProperty('pointer-events', 'none', 'important')
          node.style.setProperty('display', 'none', 'important')
        }
      }
    }
    stripOverlays()
    const observer = new MutationObserver(stripOverlays)
    observer.observe(document.body, { childList: true, subtree: false })
    return () => observer.disconnect()
  }, [inBrowser])

  useEffect(() => {
    registerAdStatus(publisherAds)
    if (!publisherAds || hidden || inBrowser) return

    let script = document.getElementById(ADCASH_SCRIPT_ID) as HTMLScriptElement | null
    const startAutoTag = () => {
      const win = window as AdWindow & { __aclibStarted?: boolean }
      if (win.__aclibStarted) return
      const runner = win.aclib?.runAutoTag
      if (!runner) return
      win.__aclibStarted = true
      try {
        runner({ zoneId: ADCASH_ZONE_ID })
      } catch {
        // Ignore third-party tag initialization errors
      }
    }
    if ((window as AdWindow).aclib?.runAutoTag) {
      startAutoTag()
    } else if (!script) {
      script = document.createElement('script')
      script.id = ADCASH_SCRIPT_ID
      script.src = ADCASH_SCRIPT_SRC
      script.async = true
      script.onload = startAutoTag
      document.head.append(script)
    } else {
      startAutoTag()
    }

    if (s3Embed || !hasRevConfig) return

    Object.assign(window, { __reviqRewardedGate: true })
    if (!getRevScriptElement()) {
      const src = getRevMetaSrc()
      if (src) {
        const revScript = document.createElement('script')
        revScript.src = src
        revScript.async = true
        revScript.dataset.revState = 'loading'
        revScript.onload = () => { revScript.dataset.revState = 'loaded' }
        revScript.onerror = () => { revScript.dataset.revState = 'error' }
        document.head.append(revScript)
      }
    }

    // rev.iq may inject a full-screen rewarded unit or display slots; strip them so
    // only its popunder remains.
    const removeRewarded = () => {
      document.querySelectorAll<HTMLElement>('ins[id*="REWARD"], iframe[id*="REWARD"]').forEach((node) => node.remove())
    }
    removeRewarded()
    const observer = new MutationObserver(removeRewarded)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [publisherAds, hidden, inBrowser, s3Embed, hasRevConfig])

  // No rendered ad surface — popunders/interstitials are script-driven only.
  return null
}

export default RevAds
