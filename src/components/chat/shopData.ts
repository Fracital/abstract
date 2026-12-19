import { useSyncExternalStore } from 'react'

export type ItemKind = 'avatar_decoration' | 'profile_effect' | 'username_color' | 'name_tag'

export interface ShopItem {
  id: string
  kind: ItemKind
  name: string
  sub: string
  price: number
  /** Visual token used by preview, avatar rings, name color, or tag badge. */
  value: string
  gradient?: string
}

export const KIND_ORDER: ItemKind[] = [
  'avatar_decoration',
  'profile_effect',
  'username_color',
  'name_tag',
]

export const KIND_LABELS: Record<ItemKind, string> = {
  avatar_decoration: 'Avatar decorations',
  profile_effect: 'Profile effects',
  username_color: 'Username colors',
  name_tag: 'Name tags',
}

export const MAX_EQUIPPED_TAGS = 2

export const SHOP_CATALOG: ShopItem[] = [
  // Avatar decorations
  { id: 'dec-aurora', kind: 'avatar_decoration', name: 'Aurora Ring', sub: 'Soft violet-cyan halo', price: 150, value: 'aurora' },
  { id: 'dec-ember', kind: 'avatar_decoration', name: 'Solar Flare', sub: 'Warm rotating ember ring', price: 200, value: 'ember' },
  { id: 'dec-cherry', kind: 'avatar_decoration', name: 'Blossom Ring', sub: 'Rose petal glow (cherri tribute)', price: 180, value: 'blossom' },
  { id: 'dec-pulse', kind: 'avatar_decoration', name: 'Neon Pulse', sub: 'Electric breathing ring', price: 240, value: 'pulse' },

  // Profile effects
  { id: 'fx-stars', kind: 'profile_effect', name: 'Starfield', sub: 'Subtle twinkling overlay', price: 220, value: 'starfield' },
  { id: 'fx-mesh', kind: 'profile_effect', name: 'Silk Mesh', sub: 'Flowing ambient gradient', price: 260, value: 'mesh' },
  { id: 'fx-sakura', kind: 'profile_effect', name: 'Blossom Mist', sub: 'Soft rose atmospheric drift', price: 240, value: 'sakura' },

  // Username colors
  { id: 'col-violet', kind: 'username_color', name: 'Lavender', sub: 'Classic soft violet', price: 90, value: '#c4b5fd' },
  { id: 'col-rose', kind: 'username_color', name: 'Sakura', sub: 'Warm cherry pink', price: 90, value: '#f9a8d4' },
  { id: 'col-mint', kind: 'username_color', name: 'Matcha', sub: 'Fresh pastel mint', price: 90, value: '#86efac' },
  { id: 'col-aurora', kind: 'username_color', name: 'Prism', sub: 'Animated pastel gradient', price: 180, value: '#93c5fd', gradient: 'linear-gradient(90deg, #93c5fd, #c4b5fd, #f9a8d4)' },
  { id: 'col-gold', kind: 'username_color', name: 'Sunset', sub: 'Warm amber-gold gradient', price: 180, value: '#fcd34d', gradient: 'linear-gradient(90deg, #fcd34d, #fb923c, #f472b6)' },

  // Name tags (wear up to 2)
  { id: 'tag-og', kind: 'name_tag', name: 'OG', sub: 'Early Abstract member badge', price: 120, value: 'OG' },
  { id: 'tag-dev', kind: 'name_tag', name: 'DEV', sub: 'Builder tag', price: 140, value: 'DEV' },
  { id: 'tag-dj', kind: 'name_tag', name: 'DJ', sub: 'Music enthusiast tag', price: 110, value: 'DJ' },
  { id: 'tag-vip', kind: 'name_tag', name: 'VIP', sub: 'Supporter tag', price: 160, value: 'VIP' },
]

export interface ShopState {
  coins: number
  owned: string[]
  equipped: {
    avatar_decoration: string | null
    profile_effect: string | null
    username_color: string | null
    name_tag: string[]
  }
  lastDaily: string
}

const KEY = 'abstract-v4:chat:shop'

const DEFAULT_STATE: ShopState = {
  coins: 500,
  owned: [],
  equipped: {
    avatar_decoration: null,
    profile_effect: null,
    username_color: null,
    name_tag: [],
  },
  lastDaily: '',
}

function load(): ShopState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ShopState> | null
    if (!raw || typeof raw !== 'object') return DEFAULT_STATE
    return {
      coins: typeof raw.coins === 'number' && Number.isFinite(raw.coins) ? raw.coins : 500,
      owned: Array.isArray(raw.owned) ? raw.owned : [],
      equipped: {
        avatar_decoration: raw.equipped?.avatar_decoration ?? null,
        profile_effect: raw.equipped?.profile_effect ?? null,
        username_color: raw.equipped?.username_color ?? null,
        name_tag: Array.isArray(raw.equipped?.name_tag) ? raw.equipped.name_tag.slice(0, MAX_EQUIPPED_TAGS) : [],
      },
      lastDaily: typeof raw.lastDaily === 'string' ? raw.lastDaily : '',
    }
  } catch {
    return DEFAULT_STATE
  }
}

let state: ShopState = load()
const listeners = new Set<() => void>()

function save(next: ShopState) {
  state = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {}
  listeners.forEach(fn => fn())
}

export function useShopStore(): ShopState {
  return useSyncExternalStore(
    cb => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}

export function canClaimDaily(s: ShopState = state): boolean {
  return s.lastDaily !== new Date().toISOString().slice(0, 10)
}

export const shopActions = {
  claimDaily(): boolean {
    if (!canClaimDaily()) return false
    save({
      ...state,
      coins: state.coins + 100,
      lastDaily: new Date().toISOString().slice(0, 10),
    })
    return true
  },
  awardCoins(amount: number) {
    if (amount <= 0) return
    save({ ...state, coins: state.coins + amount })
  },
  buy(itemId: string): string | null {
    const item = SHOP_CATALOG.find(i => i.id === itemId)
    if (!item) return 'Item not found.'
    if (state.owned.includes(item.id)) return 'Already owned.'
    if (state.coins < item.price) return 'Not enough coins.'
    const next: ShopState = {
      ...state,
      coins: state.coins - item.price,
      owned: [...state.owned, item.id],
    }
    save(next)
    return null
  },
  toggleEquip(itemId: string) {
    const item = SHOP_CATALOG.find(i => i.id === itemId)
    if (!item || !state.owned.includes(item.id)) return
    const eq = { ...state.equipped, name_tag: [...state.equipped.name_tag] }
    if (item.kind === 'name_tag') {
      if (eq.name_tag.includes(item.id)) eq.name_tag = eq.name_tag.filter(id => id !== item.id)
      else eq.name_tag = [...eq.name_tag, item.id].slice(-MAX_EQUIPPED_TAGS)
    } else {
      eq[item.kind] = eq[item.kind] === item.id ? null : item.id
    }
    save({ ...state, equipped: eq })
  },
}

export function findItem(id: string | null | undefined): ShopItem | undefined {
  return id ? SHOP_CATALOG.find(i => i.id === id) : undefined
}
