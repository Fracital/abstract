import { useSyncExternalStore } from 'react'
import type { SearchEngine } from './settings'

export type BrowserTab = { id: number; title: string; url: string; shown?: string; nav?: number }
export type FrameHandle = { back: () => unknown; forward: () => unknown; reload: () => unknown }

type State = { tabs: BrowserTab[]; activeId: number }

const SEARCH_URLS: Record<SearchEngine, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
}

let nextId = 2
let state: State = { tabs: [{ id: 1, title: 'New Tab', url: '' }], activeId: 1 }
let frame: HTMLIFrameElement | null = null
const handles = new Map<number, FrameHandle>()
const listeners = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  listeners.forEach((fn) => fn())
}

export function resolveTarget(raw: string, engine: SearchEngine): string {
  const q = raw.trim()
  if (/^https?:\/\//i.test(q)) return q
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?|:)/.test(q)) return `https://${q}`
  return `${SEARCH_URLS[engine]}${encodeURIComponent(q)}`
}

export const browserActions = {
  setFrame(el: HTMLIFrameElement | null) {
    frame = el
  },
  navigate(raw: string, engine: SearchEngine) {
    if (!raw.trim()) return
    const url = resolveTarget(raw, engine)
    let title = raw
    try {
      title = new URL(url).hostname.replace(/^www\./, '')
    } catch {}
    set({ tabs: state.tabs.map((t) => (t.id === state.activeId ? { ...t, url, title, shown: url, nav: (t.nav ?? 0) + 1 } : t)) })
  },
  open(raw: string, engine: SearchEngine) {
    if (!raw.trim()) return
    if (state.tabs.find((tab) => tab.id === state.activeId)?.url) browserActions.addTab()
    browserActions.navigate(raw, engine)
  },
  setHandle(id: number, h: FrameHandle | null) {
    if (h) handles.set(id, h)
    else handles.delete(id)
  },
  setMeta(id: number, meta: { title?: string; shown?: string }) {
    set({
      tabs: state.tabs.map((t) =>
        t.id === id ? { ...t, title: meta.title || t.title, shown: meta.shown ?? t.shown } : t,
      ),
    })
  },
  addTab() {
    const id = nextId++
    set({ tabs: [...state.tabs, { id, title: 'New Tab', url: '' }], activeId: id })
  },
  select(id: number) {
    set({ activeId: id })
  },
  close(id: number) {
    if (state.tabs.length === 1) {
      const fresh = nextId++
      set({ tabs: [{ id: fresh, title: 'New Tab', url: '' }], activeId: fresh })
      return
    }
    const idx = state.tabs.findIndex((t) => t.id === id)
    handles.delete(id)
    const tabs = state.tabs.filter((t) => t.id !== id)
    const activeId = state.activeId === id ? tabs[Math.max(0, idx - 1)].id : state.activeId
    set({ tabs, activeId })
  },
  back() {
    const h = handles.get(state.activeId)
    if (h) return void h.back()
    try {
      frame?.contentWindow?.history.back()
    } catch {}
  },
  forward() {
    const h = handles.get(state.activeId)
    if (h) return void h.forward()
    try {
      frame?.contentWindow?.history.forward()
    } catch {}
  },
  reload() {
    const h = handles.get(state.activeId)
    if (h) return void h.reload()
    try {
      frame?.contentWindow?.location.reload()
    } catch {
      if (frame) frame.src = frame.src
    }
  },
}

export function useBrowserStore() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}
