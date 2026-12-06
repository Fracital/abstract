import { useEffect } from 'react'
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
  const s3Embed = isS3Embed()
  const isHome = section === 'home'
  const popunderOnly = POPUNDER_ONLY_SECTIONS.has(section)
  const hasRevConfig = !s3Embed && Boolean(getRevScriptElement() || getRevMetaSrc())
  const mode: 's3' | 'reviq' | 'popunder' | 'off' = !publisherAds || isHome
    ? 'off'
    : popunderOnly
      ? 'popunder'
      : s3Embed
        ? 's3'
        : hasRevConfig
          ? 'reviq'
          : 'off'

  useEffect(() => {
    document.documentElement.toggleAttribute('data-popunder-only', popunderOnly || isHome)
    return () => document.documentElement.removeAttribute('data-popunder-only')
  }, [popunderOnly, isHome])

  useEffect(() => {
    registerAdStatus(mode, publisherAds)
    if (!publisherAds || isHome) return

    if (s3Embed || popunderOnly) {
      if (hidden) return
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
      // Prefer the server-injected anti-adblock aclib in <head> when present.
      if ((window as AdWindow).aclib?.runAutoTag) {
        startAutoTag()
        return
      }
      if (!script) {
        script = document.createElement('script')
        script.id = ADCASH_SCRIPT_ID
        script.src = ADCASH_SCRIPT_SRC
        script.async = true
        script.onload = startAutoTag
        document.head.append(script)
      } else {
        startAutoTag()
      }
      return
    }

    if (!hasRevConfig) return

    Object.assign(window, { __reviqRewardedGate: true })
    // Production edge injects `<meta name="abstract-ad-script" content="https://js.rev.iq/<host>">`
    // rather than a `<script>` tag; load it once if not already present.
    if (!getRevScriptElement()) {
      const src = getRevMetaSrc()
      if (src) {
        const script = document.createElement('script')
        script.src = src
        script.async = true
        script.dataset.revState = 'loading'
        script.onload = () => { script.dataset.revState = 'loaded' }
        script.onerror = () => { script.dataset.revState = 'error' }
        document.head.append(script)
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

  if (mode === 'off' || mode === 'popunder') return null

  if (mode === 's3') {
    return (
      <div className="s3-ad-dock" hidden={hidden}>
        <AdBanner />
      </div>
    )
  }

  return (
    <aside className="rev-ads" aria-label="advertisements" hidden={hidden}>
      <div className="rev-ads__unit"><span>Advertisement</span><div className="rev-ads__slot" data-ad="left-rail-1" /></div>
      <div className="rev-ads__unit"><span>Advertisement</span><div className="rev-ads__slot" data-ad="right-rail-1" /></div>
    </aside>
  )
}

export default RevAds
