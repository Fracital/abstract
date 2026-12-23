import { useSyncExternalStore } from 'react'

export type WidgetMode = 'quotes' | 'clock' | 'greeting' | 'status' | 'hidden'
export type TabCloak = 'custom' | 'docs' | 'classroom' | 'drive' | 'canvas' | 'clever' | 'khan' | 'desmos'
export type SearchEngine = 'google' | 'duckduckgo' | 'bing' | 'brave'
export type AccentId = 'default' | 'slate' | 'ember' | 'moss' | 'rose' | 'violet' | 'ocean' | 'midnight' | 'crimson' | 'cyber' | 'gold' | 'sakura'
export type FontId = 'lexend' | 'inter' | 'mono' | 'system'
export type UiScale = 'compact' | 'default' | 'large'
export type LaunchMode = 'off' | 'about:blank' | 'blob'
export type ProxyEngine = 'powermouse' | 'dynamo'
export type DynamoTransport = 'conduit' | 'auto'
export type DynamoCodec = 'xor' | 'plain'
export type ProfileStatus = 'online' | 'idle' | 'dnd' | 'invisible'

export type LocalAccount = {
  username: string
  displayName: string
  bio: string
  avatarUrl: string
  pronouns?: string
  website?: string
  location?: string
  bannerGradient?: string
  bannerUrl?: string
  status?: ProfileStatus
  statusText?: string
  badges?: string[]
}

export const PROFILE_BANNERS: readonly { id: string; label: string; css: string }[] = [
  { id: 'obsidian', label: 'Obsidian', css: 'linear-gradient(135deg, #18181b 0%, #27272a 55%, #3f3f46 100%)' },
  { id: 'aurora', label: 'Aurora', css: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #0f766e 100%)' },
  { id: 'sunset', label: 'Sunset', css: 'linear-gradient(135deg, #7c2d12 0%, #be185d 55%, #581c87 100%)' },
  { id: 'oceanic', label: 'Oceanic', css: 'linear-gradient(135deg, #0c4a6e 0%, #0284c7 55%, #38bdf8 100%)' },
  { id: 'sakura', label: 'Sakura', css: 'linear-gradient(135deg, #831843 0%, #db2777 55%, #f9a8d4 100%)' },
  { id: 'cyber', label: 'Cyber', css: 'linear-gradient(135deg, #042f2e 0%, #0d9488 55%, #22d3ee 100%)' },
]

export const PROFILE_BADGES: readonly { id: string; label: string; icon: string }[] = [
  { id: 'early', label: 'Early Supporter', icon: '✦' },
  { id: 'dev', label: 'Builder', icon: '⌘' },
  { id: 'music', label: 'Audiophile', icon: '♫' },
  { id: 'gamer', label: 'Gamer', icon: '◈' },
  { id: 'scholar', label: 'Scholar', icon: '★' },
  { id: 'nightowl', label: 'Night Owl', icon: '☾' },
]

export type V3Settings = {
  // General
  searchEngine: SearchEngine
  musicPlayer: boolean
  dynamicIsland: boolean
  widgetMode: WidgetMode
  clock24h: boolean
  showSeconds: boolean
  showDate: boolean
  customStatus: string
  // Appearance
  appearance: 'system' | 'light' | 'dark'
  accent: AccentId
  font: FontId
  uiScale: UiScale
  animations: boolean
  glass: boolean
  reduceMotion: boolean
  lowPowerMode: boolean
  // Cloaking
  tabCloak: TabCloak
  cloakTitle: string
  cloakIcon: string
  launchMode: LaunchMode
  disguiseWhenAway: boolean
  confirmBeforeLeaving: boolean
  // Panic
  panicKey: string
  panicUrl: string
  // Proxy
  proxyEngine: ProxyEngine
  dynamoTransport: DynamoTransport
  dynamoCodec: DynamoCodec
  wispServer: string
  catchPopups: boolean
  holdTabs: boolean
  // Account
  account: LocalAccount | null
}

export const ACCENTS: Record<AccentId, {
  label: string
  color: string
  aurora: readonly [deep: string, mid: string, light: string]
}> = {
  default: { label: 'Default', color: '#f4f4f5', aurora: ['#51515f', '#898996', '#d3d3de'] },
  slate: { label: 'Slate', color: '#94a3b8', aurora: ['#465a70', '#7f97b2', '#c4d3e4'] },
  ember: { label: 'Ember', color: '#d6b48a', aurora: ['#92502d', '#d68645', '#f5ca82'] },
  moss: { label: 'Moss', color: '#a7c9b0', aurora: ['#30664d', '#62996a', '#b2d599'] },
  rose: { label: 'Rose', color: '#e5b0c4', aurora: ['#8b345d', '#cc6794', '#f4a7cb'] },
  violet: { label: 'Violet', color: '#c4b5fd', aurora: ['#59339c', '#9566da', '#d7b5ff'] },
  ocean: { label: 'Ocean', color: '#93c5fd', aurora: ['#2251aa', '#448ee3', '#87d9f7'] },
  midnight: { label: 'Midnight', color: '#a5b4fc', aurora: ['#373985', '#6b70c6', '#afbbff'] },
  crimson: { label: 'Crimson', color: '#fca5a5', aurora: ['#8e253d', '#d44953', '#ff8c7b'] },
  cyber: { label: 'Cyber', color: '#67e8f9', aurora: ['#0f5257', '#06b6d4', '#a5f3fc'] },
  gold: { label: 'Gold', color: '#fde047', aurora: ['#713f12', '#ca8a04', '#fef08a'] },
  sakura: { label: 'Sakura', color: '#f9a8d4', aurora: ['#831843', '#ec4899', '#fbcfe8'] },
}

export const FONTS: Record<FontId, { label: string; family: string }> = {
  lexend: { label: 'Lexend', family: "'Lexend', system-ui, sans-serif" },
  inter: { label: 'Inter', family: "'Inter', system-ui, sans-serif" },
  mono: { label: 'JetBrains Mono', family: "'JetBrains Mono', ui-monospace, monospace" },
  system: { label: 'System', family: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
}

export const CLOAK_PRESETS: Record<Exclude<TabCloak, 'custom'>, { title: string; icon: string }> = {
  docs: { title: 'Untitled document - Google Docs', icon: 'https://ssl.gstatic.com/docs/documents/images/kix-favicon7.ico' },
  classroom: { title: 'Home - Classroom', icon: 'https://ssl.gstatic.com/classroom/favicon.png' },
  drive: { title: 'My Drive - Google Drive', icon: 'https://ssl.gstatic.com/images/branding/product/1x/drive_2020q4_32dp.png' },
  canvas: { title: 'Dashboard', icon: 'https://du11hjcvx0uqb.cloudfront.net/dist/images/favicon-e10d657a73.ico' },
  clever: { title: 'Clever | Portal', icon: 'https://assets.clever.com/launchpad/favicon.ico' },
  khan: { title: 'Dashboard | Khan Academy', icon: 'https://cdn.kastatic.org/images/favicon.ico' },
  desmos: { title: 'Desmos | Graphing Calculator', icon: 'https://www.desmos.com/assets/img/apps/graphing/favicon.ico' },
}

const KEY = 'abstract-v4:settings:v2'

const DEFAULTS: V3Settings = {
  searchEngine: 'google',
  musicPlayer: true,
  dynamicIsland: true,
  widgetMode: 'quotes',
  clock24h: false,
  showSeconds: false,
  showDate: true,
  customStatus: 'focus mode',
  appearance: 'dark',
  accent: 'default',
  font: 'lexend',
  uiScale: 'default',
  animations: true,
  glass: false,
  reduceMotion: false,
  lowPowerMode: false,
  tabCloak: 'custom',
  cloakTitle: '',
  cloakIcon: '',
  launchMode: 'off',
  disguiseWhenAway: false,
  confirmBeforeLeaving: false,
  panicKey: '',
  panicUrl: 'https://classroom.google.com',
  proxyEngine: 'dynamo',
  dynamoTransport: 'conduit',
  dynamoCodec: 'xor',
  wispServer: '',
  catchPopups: false,
  holdTabs: false,
  account: null,
}

function load(): V3Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULTS
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<V3Settings>) }
  } catch {
    return DEFAULTS
  }
}

let state: V3Settings = load()
const listeners = new Set<() => void>()

function setFavicon(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  if (!href) {
    link?.remove()
    return
  }
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.href = href
}

function apply(next: V3Settings) {
  const root = document.documentElement
  const prefersLight = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
  const resolvedTheme = next.appearance === 'system' ? (prefersLight ? 'light' : 'dark') : next.appearance
  root.dataset.theme = resolvedTheme
  const accent = Object.hasOwn(ACCENTS, next.accent) ? ACCENTS[next.accent] : ACCENTS.default
  const isLightDefault = resolvedTheme === 'light' && next.accent === 'default'
  const accentColor = isLightDefault ? '#18181b' : accent.color
  const [auroraDeep, auroraMid, auroraLight] = accent.aurora
  root.style.setProperty('--accent', accentColor)
  root.style.setProperty('--accent-fg', isLightDefault ? '#ffffff' : '#0a0a0b')
  root.style.setProperty('--aurora-deep', auroraDeep)
  root.style.setProperty('--aurora-mid', auroraMid)
  root.style.setProperty('--aurora-light', auroraLight)
  root.style.setProperty('--font', FONTS[next.font]?.family ?? FONTS.lexend.family)
  root.style.fontSize = next.uiScale === 'compact' ? '14px' : next.uiScale === 'large' ? '18px' : '16px'
  root.toggleAttribute('data-reduce-motion', next.reduceMotion || !next.animations || next.lowPowerMode)
  root.toggleAttribute('data-glass', next.glass && !next.lowPowerMode)
  root.toggleAttribute('data-low-power', next.lowPowerMode)
  document.title = next.cloakTitle.trim() || 'abstract'
  if (next.cloakIcon.trim()) setFavicon(next.cloakIcon.trim())
}

apply(state)

// Global panic key + confirm-before-leaving
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!state.panicKey) return
    const target = e.target as HTMLElement | null
    if (target && target.closest('input, textarea, [contenteditable]')) return
    if (e.key.toLowerCase() === state.panicKey.toLowerCase()) {
      window.location.replace(state.panicUrl || 'https://classroom.google.com')
    }
  })
  window.addEventListener('beforeunload', (e) => {
    if (state.confirmBeforeLeaving) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
}

export const getV3Settings = () => state

export function updateV3Settings(patch: Partial<V3Settings>) {
  state = { ...state, ...patch }
  apply(state)
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {}
  listeners.forEach((fn) => fn())
}

export function resetV3Settings() {
  state = { ...DEFAULTS }
  apply(state)
  try {
    localStorage.removeItem(KEY)
  } catch {}
  listeners.forEach((fn) => fn())
}

export function exportV3Settings(): string {
  return JSON.stringify(state, null, 2)
}

export function importV3Settings(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as Partial<V3Settings>
    if (!parsed || typeof parsed !== 'object') return false
    updateV3Settings({ ...DEFAULTS, ...parsed })
    return true
  } catch {
    return false
  }
}

export function useV3Settings(): V3Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    getV3Settings,
  )
}
