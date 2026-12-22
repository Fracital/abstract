import { ExternalLink, Globe, Maximize2, Plus, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { DynamoFrame } from './DynamoFrame'
import { PowerFrame } from './PowerFrame'
import { browserActions, useBrowserStore } from '../store/browser'
import { useV3Settings } from '../store/settings'
import './BrowserView.css'

export function BrowserView({ topBarHidden, visible }: { topBarHidden: boolean; visible: boolean }) {
  const settings = useV3Settings()
  const { tabs, activeId } = useBrowserStore()
  const wrapRef = useRef<HTMLDivElement>(null)
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0]
  const useDynamo = settings.proxyEngine === 'dynamo'

  useEffect(() => {
    if (!visible) return
    const onOpen = (e: Event) => {
      browserActions.addTab()
      browserActions.navigate(String((e as CustomEvent).detail), settings.searchEngine)
    }
    window.addEventListener('abstract:open-tab', onOpen)
    return () => window.removeEventListener('abstract:open-tab', onOpen)
  }, [settings.searchEngine, visible])

  return (
    <section className={`bv ${topBarHidden ? 'bv--compact-top' : ''}`} aria-label="Browser">
      <div className="bv__left">
        <aside className="bv__rail" role="tablist" aria-label="Browser tabs">
          {tabs.map((tab) => {
            const on = tab.id === active.id
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={on}
                title={tab.title}
                className={`bv__vtab ${on ? 'bv__vtab--active' : ''}`}
                onClick={() => browserActions.select(tab.id)}
              >
                <Globe size={14} className="bv__tab-icon" aria-hidden="true" />
                <span className="bv__tab-title">{tab.title}</span>
                <button
                  type="button"
                  className="bv__tab-close"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    browserActions.close(tab.id)
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}
        </aside>
        <button type="button" className="bv__add" onClick={browserActions.addTab} aria-label="New tab">
          <Plus size={16} />
        </button>
      </div>

      <div className="bv__viewport" ref={wrapRef}>
        {tabs.map((tab) => tab.url && (
          useDynamo ? (
            <DynamoFrame key={`dynamo-${tab.id}`} tabId={tab.id} url={tab.url} nav={tab.nav ?? 0} visible={visible && tab.id === active.id} />
          ) : (
            <PowerFrame key={`pm-${tab.id}`} tabId={tab.id} url={tab.url} nav={tab.nav ?? 0} visible={visible && tab.id === active.id} />
          )
        ))}
        {!active.url && (
          <div className="bv__ntp">
            <span className="bv__ntp-brand">abstract</span>
            <span className="bv__ntp-sub">Use the bar above to search or enter a URL</span>
          </div>
        )}
        <div className="bv__tools">
          {active.url && (
            <a className="bv__tool" href={active.url} target="_blank" rel="noopener noreferrer" aria-label="Open externally">
              <ExternalLink size={14} />
            </a>
          )}
          <button type="button" className="bv__tool" aria-label="Fullscreen" onClick={() => wrapRef.current?.requestFullscreen?.()}>
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
    </section>
  )
}
