import { ArrowLeft, ArrowRight, ExternalLink, Maximize2, Plus, RotateCw, Search, X } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import './BrowserView.css'

type Tab = {
  id: number
  title: string
  url: string
}

let nextId = 2

export function BrowserView() {
  const [tabs, setTabs] = useState<Tab[]>([{ id: 1, title: 'New Tab', url: '' }])
  const [activeId, setActiveId] = useState(1)
  const [input, setInput] = useState('')
  const frameWrapRef = useRef<HTMLDivElement>(null)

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
      setTabs([{ id: nextId++, title: 'New Tab', url: '' }])
      setInput('')
      return
    }
    const next = tabs.filter((t) => t.id !== id)
    setTabs(next)
    if (activeId === id) {
      setActiveId(next[next.length - 1].id)
      setInput(next[next.length - 1].url)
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
        : `https://www.google.com/search?q=${encodeURIComponent(raw)}`
    let title = raw
    try {
      title = new URL(target).hostname.replace(/^www\./, '')
    } catch {}
    setTabs((list) => list.map((t) => (t.id === active.id ? { ...t, url: target, title } : t)))
    setInput(target)
  }

  return (
    <section className="bv" aria-label="Browser">
      <div className="bv__chrome">
        <div className="bv__tabs" role="tablist">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tab"
              aria-selected={tab.id === active.id}
              className={`bv__tab ${tab.id === active.id ? 'bv__tab--active' : ''}`}
              onClick={() => selectTab(tab)}
            >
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
          ))}
          <button type="button" className="bv__icon-btn" onClick={addTab} aria-label="New tab">
            <Plus size={15} />
          </button>
        </div>

        <div className="bv__toolbar">
          <button type="button" className="bv__icon-btn" aria-label="Back">
            <ArrowLeft size={15} />
          </button>
          <button type="button" className="bv__icon-btn" aria-label="Forward">
            <ArrowRight size={15} />
          </button>
          <button type="button" className="bv__icon-btn" aria-label="Reload">
            <RotateCw size={14} />
          </button>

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
              className="bv__icon-btn"
              href={active.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in new tab"
            >
              <ExternalLink size={14} />
            </a>
          )}
          <button
            type="button"
            className="bv__icon-btn"
            aria-label="Fullscreen"
            onClick={() => frameWrapRef.current?.requestFullscreen?.()}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      <div className="bv__viewport" ref={frameWrapRef}>
        {active.url ? (
          <iframe className="bv__frame" src={active.url} title={active.title} />
        ) : (
          <div className="bv__ntp">
            <span className="bv__ntp-brand">abstract</span>
            <span className="bv__ntp-sub">Enter any URL above to browse</span>
          </div>
        )}
      </div>
    </section>
  )
}
