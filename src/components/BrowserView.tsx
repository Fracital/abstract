import { ArrowLeft, ArrowRight, ExternalLink, Globe, Maximize2, Plus, RotateCw, Search, X } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { useV3Settings, type SearchEngine } from '../store/settings'
import './BrowserView.css'

type Tab = {
  id: number
  title: string
  url: string
}

const SEARCH_URLS: Record<SearchEngine, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
}

let nextId = 2

export function BrowserView({ topBarHidden }: { topBarHidden: boolean }) {
  const settings = useV3Settings()
  const [tabs, setTabs] = useState<Tab[]>([{ id: 1, title: 'New Tab', url: '' }])
  const [activeId, setActiveId] = useState(1)
  const [input, setInput] = useState('')
  const frameWrapRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)

  const active = tabs.find((t) => t.id === activeId) ?? tabs[0]

  const selectTab = (tab: Tab) => {
    setActiveId(tab.id)
    setInput(tab.url)
  }

  const addTab = () => {
    const id = nextId++
    setTabs((list) => [...list, { id, title: 'New Tab', url: '' }])
    setActiveId(id)
    setInput('')
  }

  const closeTab = (id: number) => {
    if (tabs.length === 1) {
      const fresh = nextId++
      setTabs([{ id: fresh, title: 'New Tab', url: '' }])
      setActiveId(fresh)
      setInput('')
      return
    }
    const next = tabs.filter((t) => t.id !== id)
    setTabs(next)
    if (activeId === id) {
      const last = next[next.length - 1]
      setActiveId(last.id)
      setInput(last.url)
    }
  }

  const navigate = (e: FormEvent) => {
    e.preventDefault()
    const raw = input.trim()
    if (!raw) return
    const target = /^https?:\/\//i.test(raw)
      ? raw
      : /^[\w-]+(\.[\w-]+)+/.test(raw)
        ? `https://${raw}`
        : `${SEARCH_URLS[settings.searchEngine]}${encodeURIComponent(raw)}`
    let title = raw
    try {
      title = new URL(target).hostname.replace(/^www\./, '')
    } catch {}
    setTabs((list) => list.map((t) => (t.id === active.id ? { ...t, url: target, title } : t)))
    setInput(target)
  }

  const frameSrc = active.url
    ? settings.proxyEngine === 'powermouse'
      ? `/pm/${encodeURIComponent(active.url)}`
      : `/~/sj/${encodeURIComponent(active.url)}`
    : ''

  return (
    <section className={`bv ${topBarHidden ? 'bv--compact-top' : ''}`} aria-label="Browser">
      {/* Left column: collapsed vertical pill tabs + unnested + button */}
      <div className="bv__left">
        <aside className="bv__rail" role="tablist" aria-label="Browser tabs">
          <div className="bv__rail-list">
            {tabs.map((tab) => {
              const isActive = tab.id === active.id
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  className={`bv__vtab ${isActive ? 'bv__vtab--active' : ''}`}
                  onClick={() => selectTab(tab)}
                >
                  <Globe size={14} className="bv__tab-icon" aria-hidden="true" />
                  <span className="bv__tab-title">{tab.title}</span>
                  <button
                    type="button"
                    className="bv__tab-close"
                    aria-label={`Close ${tab.title}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(tab.id)
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              )
            })}
          </div>
        </aside>

        <button type="button" className="bv__add-pill" onClick={addTab} aria-label="New tab" title="New tab">
          <Plus size={17} />
        </button>
      </div>

      {/* Main browser column: unnested floating controls + rounded viewport */}
      <div className="bv__main">
        <div className="bv__controls">
          <div className="bv__nav-group">
            <button
              type="button"
              className="bv__icon-btn"
              aria-label="Back"
              onClick={() => frameRef.current?.contentWindow?.history.back()}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              className="bv__icon-btn"
              aria-label="Forward"
              onClick={() => frameRef.current?.contentWindow?.history.forward()}
            >
              <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="bv__icon-btn"
              aria-label="Reload"
              onClick={() => frameRef.current?.contentWindow?.location.reload()}
            >
              <RotateCw size={14} />
            </button>
          </div>

          <form className="bv__address" onSubmit={navigate}>
            <Search size={14} className="bv__address-icon" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search or enter web address"
              spellCheck={false}
            />
          </form>

          {active.url && (
            <a
              className="bv__float-btn"
              href={active.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in new tab"
            >
              <ExternalLink size={15} />
            </a>
          )}
          <button
            type="button"
            className="bv__float-btn"
            aria-label="Fullscreen"
            onClick={() => frameWrapRef.current?.requestFullscreen?.()}
          >
            <Maximize2 size={15} />
          </button>
        </div>

        <div className="bv__viewport" ref={frameWrapRef}>
          {frameSrc ? (
            <iframe ref={frameRef} className="bv__frame" src={frameSrc} title={active.title} />
          ) : (
            <div className="bv__ntp">
              <span className="bv__ntp-brand">abstract</span>
              <span className="bv__ntp-sub">Enter any URL above to browse</span>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
