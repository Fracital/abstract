import {
  ArrowUp,
  Check,
  Copy,
  History,
  Plus,
  Search,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { AI_DEFAULT_MODEL, AI_MAX_CONTEXT_BYTES, AI_MAX_OUTPUT_TOKENS, AI_MODELS, aiByteLength, findAiModel, type AiModelId } from '../lib/ai-config'
import { streamAiChat, type AiConversation, type AiMessage } from '../lib/routera-client'
import { Dropdown } from './Dropdown'
import './DuckAiView.css'
import './AiLayout.css'

const CHATS_KEY = 'abstract-v4:ai:chats'

function loadChats(): AiConversation[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CHATS_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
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

const STARTERS = ['Explain something', 'Brainstorm ideas', 'Help me write']
const MODEL_OPTIONS = AI_MODELS.map(({ id, label }) => ({ value: id, label }))

export function DuckAiView({ topBarHidden }: { topBarHidden: boolean }) {
  const [conversations, setConversations] = useState<AiConversation[]>(loadChats)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [input, setInput] = useState('')
  const [modelId, setModelId] = useState<AiModelId>(AI_DEFAULT_MODEL.id)
  const [requestError, setRequestError] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const historyId = useId()

  const activeChat = conversations.find((c) => c.id === activeId) ?? null

  useEffect(() => {
    try {
      localStorage.setItem(CHATS_KEY, JSON.stringify(conversations))
    } catch {}
  }, [conversations])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [input, activeId])

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [activeChat?.messages.length, streaming])

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter((c) => c.title.toLowerCase().includes(q))
  }, [conversations, searchQuery])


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

  const sendMessage = async () => {
    const raw = input.trim()
    if (!raw || abortRef.current) return
    if (aiByteLength(raw) > AI_MAX_CONTEXT_BYTES) {
      setRequestError('This message is too long. Keep it under 24 KB.')
      return
    }

    setRequestError('')
    setInput('')
    setShowHistory(false)

    const userMsg: AiMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: raw,
      createdAt: Date.now(),
    }
    const aiMsgId = crypto.randomUUID()
    const aiMsg: AiMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      model: modelId,
      createdAt: Date.now(),
    }

    let chatId = activeId
    let apiHistory: { role: 'user' | 'assistant'; content: string }[] = []

    if (!chatId || !activeChat) {
      chatId = crypto.randomUUID()
      const fresh: AiConversation = {
        id: chatId,
        title: raw.slice(0, 42) + (raw.length > 42 ? '…' : ''),
        messages: [userMsg, aiMsg],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      apiHistory = [{ role: 'user', content: raw }]
      setConversations((prev) => [fresh, ...prev])
      setActiveId(chatId)
    } else {
      apiHistory = [
        ...activeChat.messages.filter((m) => m.content.trim()).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: raw },
      ]
      const cid = chatId
      setConversations((prev) =>
        prev.map((c) =>
          c.id === cid
            ? { ...c, updatedAt: Date.now(), messages: [...c.messages, userMsg, aiMsg] }
            : c,
        ),
      )
    }

    const controller = new AbortController()
    abortRef.current = controller
    setStreaming(true)

    const targetChatId = chatId
    let content = ''
    let limited = false
    const updateReply = () => {
      const snapshot = { content, limited }
      setConversations((prev) => prev.map((chat) => chat.id === targetChatId
        ? { ...chat, messages: chat.messages.map((m) => m.id === aiMsgId ? { ...m, ...snapshot } : m) }
        : chat))
    }
    try {
      for await (const event of streamAiChat(apiHistory, modelId, controller.signal)) {
        if (event.text) content += event.text
        if (event.limited) limited = true
        updateReply()
      }
      if (!content) setRequestError('Routera did not return any text.')
    } catch (err) {
      if (!controller.signal.aborted) {
        setRequestError(err instanceof Error ? err.message : 'Connection interrupted')
      }
    } finally {
      setStreaming(false)
      abortRef.current = null
    }
  }

  function newChat() {
    abortRef.current?.abort()
    setActiveId(null)
    setInput('')
    setRequestError('')
    setShowHistory(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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

      {requestError && <p className="ai-request-error" role="status">{requestError}</p>}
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

          <Dropdown
            label="AI model"
            title={`Up to ${AI_MAX_OUTPUT_TOKENS} tokens per reply`}
            value={modelId}
            options={MODEL_OPTIONS}
            onChange={setModelId}
            disabled={streaming}
            floating
          />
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
            <ArrowUp size={18} />
          </button>
        )}
      </div>
    </div>
  )

  return (
    <section className={`ai-shell workspace-shell${topBarHidden ? ' workspace-shell--compact' : ''}`} aria-label="Abstract AI" data-history={showHistory}>
      <div className="ai-mobile">
        <button type="button" className="workspace-control" aria-expanded={showHistory} aria-controls={historyId} onClick={() => setShowHistory((show) => !show)}>
          <History size={17} aria-hidden="true" /> {showHistory ? 'Back to chat' : 'History'}
        </button>
        <button type="button" className="workspace-control" onClick={newChat} aria-label="New chat"><SquarePen size={17} /></button>
      </div>
      <aside className="ai-side workspace-rail" id={historyId} aria-label="Chat history">
        <button
          type="button"
          className="ai-side__new"
          onClick={newChat}
        >
          <SquarePen size={16} />
          <span>New chat</span>
        </button>

        <div className="ai-side__search">
          <Search size={14} />
          <input
            aria-label="Search chats"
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
              >
                <button type="button" className="ai-chat-row__open" onClick={() => {
                  setActiveId(chat.id)
                  setRequestError('')
                  setShowHistory(false)
                }}>
                  <span className="ai-chat-row__title">{chat.title}</span>
                </button>
                <button
                  type="button"
                  className="ai-chat-row__del"
                  aria-label={`Delete chat: ${chat.title}`}
                  onClick={() => {
                    if (chat.id === activeId) {
                      abortRef.current?.abort()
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

      </aside>

      <div className="ai-stage">
        {!activeChat ? (
          <div className="ai-welcome">
            <div className="ai-welcome__mark" aria-hidden="true"><Sparkles size={23} /></div>
            <h1 className="ai-welcome__title">What can I help with?</h1>
            <div className="ai-welcome__box">{composer}</div>
            <div className="ai-welcome__starters" aria-label="Prompt suggestions">
              {STARTERS.map((starter) => <button type="button" className="workspace-control" key={starter} onClick={() => {
                setInput(`${starter}: `)
                textareaRef.current?.focus()
              }}>{starter}</button>)}
            </div>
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
                  return (
                    <div key={msg.id} className="ai-msg-bot">
                      <div className="ai-msg-bot__head">
                        <Sparkles size={13} />
                        <span>{findAiModel(msg.model)?.label ?? 'Abstract AI'}</span>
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
                          {msg.limited && <span className="ai-limit-note">Reply reached the {AI_MAX_OUTPUT_TOKENS}-token limit.</span>}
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
