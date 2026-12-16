import { ArrowLeft, ArrowRight, RotateCw, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { browserActions, useBrowserStore } from '../store/browser'
import { useV3Settings } from '../store/settings'

/** URL bar that the top-center notch morphs into on the browser page. */
export function BrowserBar() {
  const settings = useV3Settings()
  const { tabs, activeId } = useBrowserStore()
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0]
  const [input, setInput] = useState(active.shown ?? active.url)

  useEffect(() => setInput(active.shown ?? active.url), [active.id, active.url, active.shown])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    browserActions.navigate(input, settings.searchEngine)
  }

  return (
    <div className="bbar">
      <div className="bbar__nav">
        <button type="button" className="bbar__btn" aria-label="Back" onClick={browserActions.back}>
          <ArrowLeft size={15} />
        </button>
        <button type="button" className="bbar__btn" aria-label="Forward" onClick={browserActions.forward}>
          <ArrowRight size={15} />
        </button>
      </div>
      <form className="bbar__form" onSubmit={submit}>
        <Search size={14} className="bbar__icon" aria-hidden="true" />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          placeholder="Search or enter web address"
          spellCheck={false}
          aria-label="Address"
        />
      </form>
      <button type="button" className="bbar__btn" aria-label="Reload" onClick={browserActions.reload}>
        <RotateCw size={14} />
      </button>
    </div>
  )
}
