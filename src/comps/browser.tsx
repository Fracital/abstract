import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import type { ScramjetController, ScramjetFrame } from '@mercuryworkshop/scramjet'
import { searchUrl, startProxy } from '../proxy'
import {
  BackIcon,
  CloseIcon,
  ExternalIcon,
  ForwardIcon,
  FullscreenIcon,
  GlobeIcon,
  HomeIcon,
  LinkIcon,
  PlusIcon,
  ReloadIcon,
} from './icons'
import './browser.css'

type Tab = {
  id: number
  url: string | null
  title: string | null
  favicon: string | null
  loading: boolean
}

type ChangeTab = (id: number, change: Partial<Tab>) => void

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function faviconFor(scramjet: ScramjetController, url: string) {
  try {
    return scramjet.encodeUrl(new URL('/favicon.ico', url).href)
  } catch {
    return null
  }
}

type TabViewProps = {
  tab: Tab
  active: boolean
  frames: RefObject<Map<number, ScramjetFrame>>
  onChange: ChangeTab
  onError: (reason: unknown) => void
}

function TabView({ tab, active, frames, onChange, onError }: TabViewProps) {
  const holderRef = useRef<HTMLDivElement>(null)
  const firstUrl = useRef(tab.url)
  const { id } = tab

  useEffect(() => {
    const holder = holderRef.current
    const tabFrames = frames.current
    let cancelled = false
    startProxy().then((scramjet) => {
      if (cancelled || !holder) return
      const frame = scramjet.createFrame()
      const iframe = frame.frame
      iframe.className = 'browser__frame'
      iframe.title = 'site'
      frame.addEventListener('urlchange', (event) =>
        onChange(id, { url: event.url, favicon: faviconFor(scramjet, event.url) }),
      )
      frame.addEventListener('navigate', () => onChange(id, { loading: true }))
      iframe.addEventListener('load', () => {
        try {
          const page = iframe.contentWindow
          page?.addEventListener('beforeunload', () => onChange(id, { loading: true }))
          onChange(id, { loading: false, title: page?.document.title || null })
        } catch {
          onChange(id, { loading: false })
        }
      })
      holder.replaceChildren(iframe)
      tabFrames.set(id, frame)
      if (firstUrl.current) frame.go(firstUrl.current)
    }, onError)
    return () => {
      cancelled = true
      tabFrames.delete(id)
      holder?.replaceChildren()
    }
  }, [id, frames, onChange, onError])

  const loaded = tab.url !== null && !tab.loading
  return (
    <div
      ref={holderRef}
      className={`browser__page ${loaded ? 'browser__page--loaded' : ''}`}
      hidden={!active}
    />
  )
}

type TabItemProps = {
  tab: Tab
  active: boolean
  onSelect: () => void
  onClose: () => void
}

function TabItem({ tab, active, onSelect, onClose }: TabItemProps) {
  const [brokenIcon, setBrokenIcon] = useState<string | null>(null)
  const title = tab.title || (tab.loading ? 'loading…' : tab.url ? hostOf(tab.url) : 'new tab')

  let icon = <GlobeIcon className="tab__icon" />
  if (tab.loading) icon = <span className="tab__spinner" aria-hidden="true" />
  else if (tab.favicon && tab.favicon !== brokenIcon) {
    icon = (
      <img className="tab__icon" src={tab.favicon} alt="" onError={() => setBrokenIcon(tab.favicon)} />
    )
  }

  return (
    <li className={`tab ${active ? 'tab--active' : ''}`}>
      <button
        type="button"
        className="tab__select"
        onClick={onSelect}
        title={title}
        aria-current={active ? 'page' : undefined}
      >
        {icon}
        <span className="tab__title">{title}</span>
      </button>
      <button type="button" className="tab__close" onClick={onClose} aria-label={`close ${title}`}>
        <CloseIcon className="tab__close-icon" />
      </button>
    </li>
  )
}

type BrowserProps = {
  url: string
  onClose: () => void
}

function Browser({ url, onClose }: BrowserProps) {
  const nextId = useRef(2)
  const frames = useRef(new Map<number, ScramjetFrame>())
  const viewRef = useRef<HTMLDivElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const [tabs, setTabs] = useState<Tab[]>([
    { id: 1, url, title: null, favicon: null, loading: true },
  ])
  const [activeId, setActiveId] = useState(1)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')

  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  const frame = () => frames.current.get(active.id)

  const changeTab = useCallback<ChangeTab>((id, change) => {
    setTabs((current) => current.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)))
  }, [])

  const fail = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason))
  }, [])

  useEffect(() => {
    if (!active.url) addressRef.current?.focus()
  }, [active.id, active.url])

  const selectTab = (id: number) => {
    setActiveId(id)
    setDraft(null)
  }

  const newTab = () => {
    const id = nextId.current++
    setTabs((current) => [...current, { id, url: null, title: null, favicon: null, loading: false }])
    selectTab(id)
  }

  const closeTab = (id: number) => {
    const index = tabs.findIndex((tab) => tab.id === id)
    const rest = tabs.filter((tab) => tab.id !== id)
    if (rest.length === 0) return onClose()
    setTabs(rest)
    if (id === activeId) selectTab(rest[Math.min(index, rest.length - 1)].id)
  }

  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = (draft ?? active.url ?? '').trim()
    if (!query) return
    const target = searchUrl(query)
    const id = active.id
    changeTab(id, { url: target, title: null, favicon: null, loading: true })
    setDraft(null)
    addressRef.current?.blur()
    startProxy().then(() => frames.current.get(id)?.go(target), fail)
  }

  const reloadOrStop = () => {
    if (active.loading) {
      changeTab(active.id, { loading: false })
      try {
        frame()?.frame.contentWindow?.stop()
      } catch {
        return
      }
    } else if (active.url) {
      changeTab(active.id, { loading: true })
      frame()?.reload()
    }
  }

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else viewRef.current?.requestFullscreen()
  }

  return (
    <div className="browser">
      <div className="browser__tabs">
        <ul className="browser__tab-list">
          {tabs.map((tab) => (
            <TabItem
              key={tab.id}
              tab={tab}
              active={tab.id === active.id}
              onSelect={() => selectTab(tab.id)}
              onClose={() => closeTab(tab.id)}
            />
          ))}
        </ul>
        <button type="button" className="browser__new-tab" onClick={newTab} aria-label="new tab">
          <PlusIcon className="browser__icon" />
        </button>
      </div>

      <div className="browser__bar">
        <button type="button" className="browser__button" onClick={() => frame()?.back()} aria-label="back">
          <BackIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={() => frame()?.forward()} aria-label="forward">
          <ForwardIcon className="browser__icon" />
        </button>
        <button
          type="button"
          className="browser__button"
          onClick={reloadOrStop}
          aria-label={active.loading ? 'stop' : 'reload'}
        >
          {active.loading ? <CloseIcon className="browser__icon" /> : <ReloadIcon className="browser__icon" />}
        </button>

        <form className="browser__address" onSubmit={go}>
          <LinkIcon className="browser__address-icon" />
          <input
            ref={addressRef}
            value={draft ?? active.url ?? ''}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            placeholder="search or type a url"
            aria-label="address"
            autoComplete="off"
            spellCheck={false}
          />
        </form>

        <button type="button" className="browser__button" onClick={onClose} aria-label="home">
          <HomeIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={fullscreen} aria-label="fullscreen">
          <FullscreenIcon className="browser__icon" />
        </button>
        <a
          className="browser__button"
          href={active.url ?? undefined}
          target="_blank"
          rel="noreferrer"
          aria-label="open without the proxy"
          aria-disabled={!active.url}
        >
          <ExternalIcon className="browser__icon" />
        </a>
      </div>

      <div ref={viewRef} className="browser__view">
        {tabs.map((tab) => (
          <TabView
            key={tab.id}
            tab={tab}
            active={tab.id === active.id}
            frames={frames}
            onChange={changeTab}
            onError={fail}
          />
        ))}

        {!active.url && !error && (
          <div className="browser__empty">
            <img className="browser__empty-logo" src="/logo.png" alt="" />
            <p>search or type a url above</p>
          </div>
        )}

        {error && (
          <div className="browser__error" role="alert">
            <p>couldn't start the proxy: {error}</p>
            {active.url && (
              <a href={active.url} target="_blank" rel="noreferrer">
                open {hostOf(active.url)} without it
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default Browser
