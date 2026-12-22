import { useSyncExternalStore } from 'react'

export type WidgetMode = 'quotes' | 'clock' | 'greeting' | 'status' | 'hidden'
export type TabCloak = 'custom' | 'docs' | 'classroom' | 'drive'
export type SearchEngine = 'google' | 'duckduckgo' | 'bing' | 'brave'
export type AccentId = 'default' | 'slate' | 'ember' | 'moss' | 'rose' | 'violet' | 'ocean' | 'midnight' | 'crimson'
export type FontId = 'lexend' | 'inter' | 'mono' | 'system'
export type UiScale = 'compact' | 'default' | 'large'
export type LaunchMode = 'off' | 'about:blank' | 'blob'
export type ProxyEngine = 'powermouse' | 'dynamo'
export type DynamoTransport = 'conduit' | 'auto'
export type DynamoCodec = 'xor' | 'plain'

export type LocalAccount = {
  username: string
  displayName: string
  bio: string
  avatarUrl: string
  pronouns?: string
  website?: string
  location?: string
}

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
  tabCloak: 'custom',
  cloakTitle: '',
  cloakIcon: '',
  launchMode: 'off',
  disguiseWhenAway: false,
  confirmBeforeLeaving: false,
  panicKey: '',
  panicUrl: 'https://classroom.google.com',
  proxyEngine: 'powermouse',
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
  root.toggleAttribute('data-reduce-motion', next.reduceMotion || !next.animations)
  root.toggleAttribute('data-glass', next.glass)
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

export function useV3Settings(): V3Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    getV3Settings,
  )
}
