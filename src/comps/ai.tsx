import { useRef, useState, type FormEvent } from 'react'
import './ai.css'

type Message = { role: 'user' | 'assistant'; content: string }

const MODELS = [
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
  { id: 'gemini-3.8-flash-thinking', name: 'Gemini 3.8 Thinking' },
  { id: 'gpt-5.5', name: 'GPT-5.5' },
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5' },
]

function Ai() {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [model, setModel] = useState(MODELS[0].id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  const scrollDown = () =>
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }))

  const send = async (event: FormEvent) => {
    event.preventDefault()
    const text = input.trim()
    if (!text || busy) return
    setError('')
    const next: Message[] = [...messages, { role: 'user', content: text }]
    setMessages(next)
    setInput('')
    setBusy(true)
    scrollDown()
    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: next }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
      const reply = data?.choices?.[0]?.message?.content ?? '(no response)'
      setMessages((current) => [...current, { role: 'assistant', content: reply }])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
      scrollDown()
    }
  }

  return (
    <main className="ai">
      <header className="ai__head">
        <h1 className="ai__title">ai</h1>
        <select
          className="ai__model"
          value={model}
          onChange={(event) => setModel(event.target.value)}
          aria-label="model"
        >
          {MODELS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      </header>

      <div ref={listRef} className="ai__messages">
        {messages.length === 0 && !error && (
          <div className="ai__empty">
            <p>ask me anything</p>
          </div>
        )}
        {messages.map((message, index) => (
          <div key={index} className={`ai__msg ai__msg--${message.role}`}>
            {message.content}
          </div>
        ))}
        {busy && <div className="ai__msg ai__msg--assistant ai__msg--typing">…</div>}
        {error && (
          <div className="ai__error" role="alert">
            couldn't reach the ai: {error}
          </div>
        )}
      </div>

      <form className="ai__form" onSubmit={send}>
        <input
          className="ai__input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="message"
          aria-label="message"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button className="ai__send" type="submit" disabled={busy || !input.trim()}>
          send
        </button>
      </form>
    </main>
  )
}

export default Ai
