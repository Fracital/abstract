import {
  Brain,
  Check,
  ChevronDown,
  Copy,
  GraduationCap,
  Plus,
  RefreshCw,
  Search,
  SendHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  clearVqdHash,
  DEFAULT_DUCK_MODEL,
  DUCK_MODELS,
  streamDuckChat,
  type DuckConversation,
  type DuckMessage,
} from '../lib/duckai-client'
import './DuckAiView.css'

const CHATS_KEY = 'abstract-v4:ai:chats'
const USAGE_KEY = 'abstract-v4:ai:usage'
const DAILY_CAP = 100

function loadChats(): DuckConversation[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CHATS_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function getTodayUsage(): number {
  const day = new Date().toISOString().slice(0, 10)
  try {
    const parsed = JSON.parse(localStorage.getItem(USAGE_KEY) ?? '{}') as { day?: string; count?: number }
    return parsed.day === day ? Number(parsed.count) || 0 : 0
  } catch {
    return 0
  }
}

function bumpTodayUsage(): number {
  const day = new Date().toISOString().slice(0, 10)
  const next = getTodayUsage() + 1
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify({ day, count: next }))
  } catch {}
  return next
}

function hoursUntilMidnight(): number {
  const now = new Date()
  const midnight = new Date(now)
  midnight.setHours(24, 0, 0, 0)
  return Math.max(1, Math.round((midnight.getTime() - now.getTime()) / 3_600_000))
}

function renderMessageBody(content: string, onCopyCode: (code: string) => void) {
  const parts = content.split(/(```[\s\S]*?```)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const lines = part.slice(3, -3).split('\n')
      const firstLine = lines[0]?.trim() ?? ''
      const hasLang = /^[a-z0-9+#.-]+$/i.test(firstLine)
      const lang = hasLang ? firstLine : 'code'
      const code = (hasLang ? lines.slice(1) : lines).join('\n')
      return (
        <div key={idx} className="ai-code">
          <div className="ai-code__bar">
            <span>{lang}</span>
            <button type="button" onClick={() => onCopyCode(code)}>
              Copy
            </button>
          </div>
          <pre>
            <code>{code}</code>
          </pre>
        </div>
      )
    }
    return (
      <div key={idx} className="ai-prose">
        {part
          .split('\n\n')
          .filter((p) => p.trim().length > 0)
          .map((para, pIdx) => (
            <p key={pIdx}>{para}</p>
          ))}
      </div>
    )
  })
}

export function DuckAiView() {
  const [conversations, setConversations] = useState<DuckConversation[]>(loadChats)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [modelId, setModelId] = useState(DEFAULT_DUCK_MODEL)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [input, setInput] = useState('')
  const [thinkMode, setThinkMode] = useState(false)
  const [tutorMode, setTutorMode] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [usedToday, setUsedToday] = useState(getTodayUsage)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const activeChat = conversations.find((c) => c.id === activeId) ?? null
  const currentModel = DUCK_MODELS.find((m) => m.id === (activeChat?.model || modelId)) ?? DUCK_MODELS[0]

  useEffect(() => {
    try {
      localStorage.setItem(CHATS_KEY, JSON.stringify(conversations))
    } catch {}
  }, [conversations])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(180, Math.max(46, el.scrollHeight))}px`
  }, [input])

  useEffect(() => {
    if (!modelMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setModelMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [modelMenuOpen])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeChat?.messages.length, streaming])

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter((c) => c.title.toLowerCase().includes(q))
  }, [conversations, searchQuery])

  const remainingPct = Math.max(0, Math.min(100, Math.round(((DAILY_CAP - usedToday) / DAILY_CAP) * 100)))

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500)
  }

  const handleAttach = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result.slice(0, 8000) : ''
      if (content) setInput((prev) => `${prev}${prev ? '\n\n' : ''}[${file.name}]\n${content}`)
    }
    reader.readAsText(file)
  }

  const sendMessage = async (overrideText?: string, overrideModel?: string) => {
    const raw = (overrideText ?? input).trim()
    if (!raw || streaming) return
    const chosenModel = overrideModel ?? activeChat?.model ?? modelId

    setInput('')
    setUsedToday(bumpTodayUsage())

    const userMsg: DuckMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: raw,
      createdAt: Date.now(),
    }
    const aiMsgId = crypto.randomUUID()
    const aiMsg: DuckMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      model: chosenModel,
      createdAt: Date.now(),
    }

    const outgoingContent = tutorMode
      ? `[Tutor Mode: Guide me step-by-step clearly and concisely.]\n\n${raw}`
      : raw

    let chatId = activeId
    let apiHistory: { role: 'user' | 'assistant'; content: string }[] = []

    if (!chatId || !activeChat) {
      chatId = crypto.randomUUID()
      const fresh: DuckConversation = {
        id: chatId,
        title: raw.slice(0, 42) + (raw.length > 42 ? '…' : ''),
        messages: [userMsg, aiMsg],
        model: chosenModel,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      apiHistory = [{ role: 'user', content: outgoingContent }]
      setConversations((prev) => [fresh, ...prev])
      setActiveId(chatId)
    } else {
      apiHistory = [
        ...activeChat.messages.filter((m) => m.content.trim()).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: outgoingContent },
      ]
      const cid = chatId
      setConversations((prev) =>
        prev.map((c) =>
          c.id === cid
            ? { ...c, model: chosenModel, updatedAt: Date.now(), messages: [...c.messages, userMsg, aiMsg] }
            : c,
        ),
      )
    }

    const controller = new AbortController()
    abortRef.current = controller
    setStreaming(true)

    const targetChatId = chatId
    let acc = ''

    try {
      for await (const ev of streamDuckChat(apiHistory, {
        model: chosenModel,
        webSearch: true,
        reasoning: thinkMode,
        signal: controller.signal,
      })) {
        if (ev.error) {
          acc = acc ? `${acc}\n\n${ev.error}` : ev.error
        } else if (ev.message) {
          acc += ev.message
        }
        const snap = acc
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetChatId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, content: snap } : m)) }
              : c,
          ),
        )
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Connection interrupted'
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetChatId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, content: acc || msg } : m)) }
              : c,
          ),
        )
      }
    } finally {
      setStreaming(false)
      abortRef.current = null
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendMessage()
    }
  }

  const composer = (
    <div className="ai-composer">
      <textarea
        ref={textareaRef}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Ask anything"
        rows={1}
        aria-label="Ask anything"
      />

      <div className="ai-composer__bar">
        <div className="ai-composer__tools">
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.json,.ts,.tsx,.js,.py,.csv,.html,.css"
            hidden
            onChange={(e) => handleAttach(e.target.files?.[0])}
          />
          <button
            type="button"
            className="ai-tool-plus"
            onClick={() => fileRef.current?.click()}
            title="Attach file"
            aria-label="Attach file"
          >
            <Plus size={17} />
          </button>

          <button
            type="button"
            className={`ai-tool-pill ${thinkMode ? 'ai-tool-pill--on' : ''}`}
            onClick={() => setThinkMode((v) => !v)}
          >
            <Brain size={14} />
            <span>Think</span>
          </button>

          <button
            type="button"
            className={`ai-tool-pill ${tutorMode ? 'ai-tool-pill--on' : ''}`}
            onClick={() => setTutorMode((v) => !v)}
          >
            <GraduationCap size={15} />
            <span>Tutor</span>
          </button>

          <div className="ai-model-wrap" ref={menuRef}>
            <button
              type="button"
              className="ai-tool-pill"
              onClick={() => setModelMenuOpen((v) => !v)}
              title="Choose AI model"
            >
              <span>{currentModel.shortName}</span>
              <ChevronDown size={13} />
            </button>

            {modelMenuOpen && (
              <div className="ai-model-menu" role="menu">
                {DUCK_MODELS.map((m) => {
                  const selected = m.id === currentModel.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`ai-model-item ${selected ? 'ai-model-item--on' : ''}`}
                      onClick={() => {
                        setModelId(m.id)
                        if (activeChat) {
                          setConversations((prev) =>
                            prev.map((c) => (c.id === activeChat.id ? { ...c, model: m.id } : c)),
                          )
                        }
                        setModelMenuOpen(false)
                      }}
                    >
                      <div className="ai-model-item__text">
                        <span>{m.name}</span>
                        {m.subtitle && <small>{m.subtitle}</small>}
                      </div>
                      {selected && <Check size={14} />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {streaming ? (
          <button
            type="button"
            className="ai-send ai-send--ready"
            onClick={() => abortRef.current?.abort()}
            aria-label="Stop"
          >
            <Square size={12} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className={`ai-send ${input.trim() ? 'ai-send--ready' : ''}`}
            disabled={!input.trim()}
            onClick={() => void sendMessage()}
            aria-label="Send"
          >
            <SendHorizontal size={15} />
          </button>
        )}
      </div>
    </div>
  )

  return (
    <section className="ai-shell" aria-label="Abstract AI">
      <aside className="ai-side">
        <button
          type="button"
          className="ai-side__new"
          onClick={() => {
            abortRef.current?.abort()
            clearVqdHash()
            setActiveId(null)
            setInput('')
          }}
        >
          <SquarePen size={16} />
          <span>New chat</span>
        </button>

        <div className="ai-side__search">
          <Search size={14} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats"
            spellCheck={false}
          />
        </div>

        <div className="ai-side__list">
          {filteredChats.length === 0 ? (
            <div className="ai-side__empty">Your chats appear here</div>
          ) : (
            filteredChats.map((chat) => (
              <div
                key={chat.id}
                className={`ai-chat-row ${chat.id === activeId ? 'ai-chat-row--active' : ''}`}
                onClick={() => {
                  clearVqdHash()
                  setActiveId(chat.id)
                }}
              >
                <span className="ai-chat-row__title">{chat.title}</span>
                <button
                  type="button"
                  className="ai-chat-row__del"
                  aria-label="Delete chat"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (chat.id === activeId) {
                      abortRef.current?.abort()
                      clearVqdHash()
                      setActiveId(null)
                    }
                    setConversations((prev) => prev.filter((c) => c.id !== chat.id))
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="ai-side__usage">
          <div className="ai-side__usage-head">
            <span>Daily usage</span>
            <span className="ai-side__usage-pct">{remainingPct}% remaining</span>
          </div>
          <div className="ai-side__usage-track">
            <div className="ai-side__usage-fill" style={{ width: `${remainingPct}%` }} />
          </div>
          <span className="ai-side__usage-sub">Resets in {hoursUntilMidnight()} hours</span>
        </div>
      </aside>

      {/* Main Chat Column */}
      <div className="ai-stage">
        {!activeChat ? (
          <div className="ai-welcome">
            <h1 className="ai-welcome__title">What can I help with?</h1>
            <div className="ai-welcome__box">{composer}</div>
          </div>
        ) : (
          <div className="ai-conversation">
            <div className="ai-stream">
              <div className="ai-stream__inner">
                {activeChat.messages.map((msg, idx) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="ai-msg-user">
                        <div className="ai-msg-user__bubble">{msg.content}</div>
                      </div>
                    )
                  }

                  const isLast = idx === activeChat.messages.length - 1
                  const mName =
                    DUCK_MODELS.find((m) => m.id === (msg.model || activeChat.model))?.name ?? 'Abstract AI'
                  return (
                    <div key={msg.id} className="ai-msg-bot">
                      <div className="ai-msg-bot__head">
                        <Sparkles size={13} />
                        <span>{mName}</span>
                      </div>
                      <div className="ai-msg-bot__body">
                        {msg.content ? (
                          renderMessageBody(msg.content, (code) => copyText(msg.id, code))
                        ) : streaming && isLast ? (
                          <span className="ai-dots">
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : null}
                      </div>
                      {msg.content && (!streaming || !isLast) && (
                        <div className="ai-msg-bot__foot">
                          <button
                            type="button"
                            className="ai-foot-btn"
                            onClick={() => copyText(msg.id, msg.content)}
                            title="Copy"
                          >
                            {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                          <button
                            type="button"
                            className="ai-foot-btn"
                            title="Retry with next model"
                            onClick={() => {
                              const prevUser = [...activeChat.messages.slice(0, idx)]
                                .reverse()
                                .find((m) => m.role === 'user')
                              if (!prevUser) return
                              const curIdx = DUCK_MODELS.findIndex((m) => m.id === currentModel.id)
                              const nextM = DUCK_MODELS[(curIdx + 1) % DUCK_MODELS.length]
                              void sendMessage(prevUser.content, nextM.id)
                            }}
                          >
                            <RefreshCw size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
                <div ref={bottomRef} />
              </div>
            </div>

            <div className="ai-bottom-dock">
              <div className="ai-bottom-dock__inner">{composer}</div>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
