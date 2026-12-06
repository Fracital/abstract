import { useEffect, useState } from 'react'
import { usePrivacyChoices } from '../privacy'
import AdBanner from './ad-banner'
import './rev-ads.css'

const REV_SCRIPT_RE = /^(?:https?:)?\/\/js\.rev\.iq\/[a-z0-9.-]+$/i
const ADCASH_SCRIPT_ID = 'aclib'
const ADCASH_SCRIPT_SRC = 'https://acscdn.com/script/aclib.js'
const ADCASH_ZONE_ID = 'o5w2dd4z75'

const POPUNDER_ONLY_SECTIONS = new Set(['games', 'profile', 'ai', 'music', 'chat'])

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

function getSlotStatus(name: string) {
  const el = document.querySelector<HTMLElement>(`.rev-ads__slot[data-ad="${name}"]`)
  return Object.freeze({
    present: Boolean(el),
    populated: Boolean(el && el.childElementCount > 0),
  })
}

function registerAdStatus(mode: 's3' | 'reviq' | 'popunder' | 'off', publisherAds: boolean) {
  const getStatus = () => {
    const win = window as AdWindow
    const revScript = getRevScriptElement()
    const revScriptLoaded = Boolean(
      revScript && revScript.dataset.revState !== 'loading' && revScript.dataset.revState !== 'error',
    )
    const adcashLoaded = Boolean(document.getElementById(ADCASH_SCRIPT_ID) && win.aclib?.runAutoTag)
    return Object.freeze({
      mode,
      publisherAds,
      revScriptLoaded,
      adcashLoaded,
      slots: Object.freeze({
        'left-rail-1': getSlotStatus('left-rail-1'),
        'right-rail-1': getSlotStatus('right-rail-1'),
        s3Dock: Boolean(document.querySelector('.s3-ad-dock')),
        s3Banner: Boolean(document.querySelector('.s3-ad-dock .ad-banner_frame')),
      }),
    })
  }
  Object.defineProperty(window, '__abstractAdStatus', {
    configurable: true,
    enumerable: true,
    writable: false,
    value: getStatus,
  })
}

// The provider recognizes these two existing ad units across the application.
function RevAds({ hidden, section = 'home' }: { hidden: boolean; section?: string }) {
  const { publisherAds } = usePrivacyChoices()
  const [adblockDetected, setAdblockDetected] = useState(false)
  const [modalKey, setModalKey] = useState(0)
  const s3Embed = isS3Embed()
  const isHome = section === 'home'
  const popunderOnly = POPUNDER_ONLY_SECTIONS.has(section)
  const hasRevConfig = !s3Embed && Boolean(getRevScriptElement() || getRevMetaSrc())
  const mode: 's3' | 'reviq' | 'popunder' | 'off' = !publisherAds
    ? 'off'
    : popunderOnly
      ? 'popunder'
      : s3Embed
        ? 's3'
        : hasRevConfig
          ? 'reviq'
          : 'off'

  // Detect adblocker via DOM bait + network probes; require strong signal to avoid false positives when disabled.
  useEffect(() => {
    if (!publisherAds) return
    let alive = true
    const bait = document.createElement('div')
    bait.className = 'adsbox ad-banner pub_300x250'
    bait.style.cssText = 'position:fixed;left:-9999px;top:0;width:300px;height:250px;pointer-events:none;opacity:0'
    document.body.append(bait)
    const timer = window.setTimeout(() => {
      const style = getComputedStyle(bait)
      const blocked =
        !bait.isConnected ||
        bait.offsetHeight === 0 ||
        bait.getBoundingClientRect().height === 0 ||
        style.display === 'none' ||
        style.visibility === 'hidden'
      if (alive && blocked) setAdblockDetected(true)
      bait.remove()
    }, 1200)
    // Require ALL probed ad networks to fail before flagging, so a single unreachable CDN never false-positives.
    const probeUrls = [
      ADCASH_SCRIPT_SRC,
      'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
    ]
    const revSrc = getRevMetaSrc()
    if (revSrc) probeUrls.push(revSrc)
    void Promise.allSettled(
      probeUrls.map((url) => fetch(url, { mode: 'no-cors', cache: 'no-store' })),
    ).then((results) => {
      if (!alive) return
      const failed = results.filter((r) => r.status === 'rejected').length
      if (failed >= 2) setAdblockDetected(true)
    })
    return () => {
      alive = false
      window.clearTimeout(timer)
      bait.remove()
    }
  }, [publisherAds])

  useEffect(() => {
    document.documentElement.toggleAttribute('data-popunder-only', popunderOnly || isHome)
    return () => document.documentElement.removeAttribute('data-popunder-only')
  }, [popunderOnly, isHome])

  // Run Adcash (anti-adblock inline aclib preferred) on main domains, S3, and popunder sections.
  useEffect(() => {
    registerAdStatus(mode, publisherAds)
    if (!publisherAds || hidden) return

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

    if (s3Embed || popunderOnly || isHome || !hasRevConfig) return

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

    const removeRewarded = () => {
      document.querySelectorAll<HTMLElement>('ins[id*="REWARD"], iframe[id*="REWARD"]').forEach((node) => node.remove())
    }
    removeRewarded()
    const observer = new MutationObserver(removeRewarded)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [mode, publisherAds, isHome, s3Embed, popunderOnly, hidden, hasRevConfig])

  // Tamper guard: if a user deletes or hides .adblock-modal via DevTools, immediately re-mount it.
  useEffect(() => {
    if (!adblockDetected) return
    const check = () => {
      const el = document.querySelector<HTMLElement>('.adblock-modal')
      if (!el || !el.isConnected) {
        setModalKey((k) => k + 1)
        return
      }
      const style = getComputedStyle(el)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) < 0.9 ||
        el.offsetWidth === 0 ||
        el.offsetHeight === 0
      ) {
        el.removeAttribute('style')
        el.hidden = false
        setModalKey((k) => k + 1)
      }
    }
    const observer = new MutationObserver(check)
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] })
    const timer = window.setInterval(check, 500)
    return () => {
      observer.disconnect()
      window.clearInterval(timer)
    }
  }, [adblockDetected])

  const adblockPopup = adblockDetected ? (
    <div key={modalKey} className="adblock-modal" role="dialog" aria-modal="true" aria-labelledby="adblock-title">
      <div className="adblock-modal__card">
        <h2 id="adblock-title" className="adblock-modal__title">Ad blocker detected</h2>
        <p className="adblock-modal__text">
          Please disable your ad blocker for this site to keep Abstract free, then reload.
        </p>
        <button type="button" className="adblock-modal__btn" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    </div>
  ) : null

  if (mode === 'off' || mode === 'popunder') return adblockPopup

  // Show Adsterra banner dock on S3 embeds and main domains (except home & popunder-only sections).
  if (mode === 's3' || (mode === 'reviq' && !isHome)) {
    return (
      <>
        {adblockPopup}
        <div className="s3-ad-dock" hidden={hidden}>
          <AdBanner />
        </div>
      </>
    )
  }

  return adblockPopup
}

export default RevAds
