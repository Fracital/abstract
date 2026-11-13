import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import Markdown from './markdown'
import {
  ArrowUpIcon,
  CapIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  CopyIcon,
  LightbulbIcon,
  NewChatIcon,
  PanelIcon,
  PaperclipIcon,
  PenIcon,
  ReloadIcon,
  SearchIcon,
  StopIcon,
  TrashIcon,
} from './icons'
import './ai.css'

type Model = { id: string; name: string; maker: string; note: string }

const DEFAULT_MODEL = 'glm-5.3'

const MAKERS: [RegExp, string][] = [
  [/^(gpt|o[134]|chatgpt|dall)/i, 'OpenAI'],
  [/^claude/i, 'Anthropic'],
  [/^(gemini|gemma)/i, 'Google'],
  [/^glm/i, 'Zhipu'],
  [/^kimi/i, 'Moonshot'],
  [/^deepseek/i, 'DeepSeek'],
  [/^(llama|meta)/i, 'Meta'],
  [/^grok/i, 'xAI'],
  [/^(mistral|mixtral|codestral)/i, 'Mistral'],
  [/^qwen/i, 'Alibaba'],
  [/^(command|aya)/i, 'Cohere'],
  [/nemotron/i, 'NVIDIA'],
  [/^ernie/i, 'Baidu'],
  [/^tencent/i, 'Tencent'],
  [/^reka/i, 'Reka'],
  [/^flux/i, 'Black Forest Labs'],
  [/^sdxl/i, 'Stability AI'],
  [/^(phoenix|lucid)/i, 'Leonardo'],
]

const IMAGE_MODEL = /^(flux|sdxl|phoenix|lucid-origin|self-forcing)/i
const EMBEDDED_IMAGE = /!\[([^\]\n]*)\]\(data:image\/[^)]+\)/g

const makerOf = (id: string) => MAKERS.find(([pattern]) => pattern.test(id))?.[1] ?? ''
const toModel = (id: string): Model => ({
  id,
  name: id,
  maker: makerOf(id),
  note: IMAGE_MODEL.test(id) ? 'makes images' : '',
})

const withoutImages = (text: string, note: string) =>
  text.replace(EMBEDDED_IMAGE, (_, alt: string) => note.replace('$alt', () => alt))

const hidePartialImage = (text: string) => {
  const start = text.lastIndexOf('![')
  if (start < 0) return text
  const rest = text.slice(start)
  if (!/^!\[[^\]\n]*\]\(data:/.test(rest) || /^!\[[^\]\n]*\]\([^)]*\)/.test(rest)) return text
  return `${text.slice(0, start)}*making the image…*`
}

const FALLBACK_MODELS: Model[] = [
  'glm-5.3',
  'claude-haiku-4-5',
  'gpt-5.6-luna',
  'gpt-4.1',
  'kimi-k2.6',
  'deepseek-v4.1-flash-1017',
  'qwen-3.8-27b',
].map(toModel)

const IDEAS: { icon: ReactNode; title: string; prompt: string }[] = [
  {
    icon: <LightbulbIcon className="ai-idea_icon" />,
    title: 'explain it simply',
    prompt: 'How do black holes actually form?',
  },
  {
    icon: <CapIcon className="ai-idea_icon" />,
    title: 'homework help',
    prompt: 'Walk me through solving 3x - 7 = 11 step by step.',
  },
  {
    icon: <PenIcon className="ai-idea_icon" />,
    title: 'write something',
    prompt: 'Write a short story about a haunted vending machine.',
  },
  {
    icon: <CodeIcon className="ai-idea_icon" />,
    title: 'fix my code',
    prompt: 'Why does my for loop skip the last item in a list?',
  },
]

const MESSAGE_LIMIT = 8000
const FILE_LIMIT = 200_000
const MAX_FILES = 4
const MAX_CHATS = 60
const CHATS_KEY = 'abstract:ai-chats'
const MODEL_KEY = 'abstract:ai-model'
const USAGE_KEY = 'abstract:ai-usage'
const TEXT_FILES = '.txt,.md,.csv,.json,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.cs,.go,.rs,.rb,.php,.lua,.sh,.xml,.yml,.yaml,.sql,.log'

type Attachment = { name: string; text: string }
type Message = { role: 'user' | 'assistant'; content: string; files?: Attachment[] }
type Chat = { id: string; title: string; messages: Message[]; updated: number }
type Usage = { day: string; messages: number; tokens: number }

const NO_MESSAGES: Message[] = []
const today = () => new Date().toLocaleDateString('en-CA')
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
const order = (index: number) => ({ '--order': index }) as CSSProperties

const isChat = (value: unknown): value is Chat =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Chat).id === 'string' &&
  typeof (value as Chat).title === 'string' &&
  Array.isArray((value as Chat).messages)

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

function loadChats(): Chat[] {
  const saved = readJson(CHATS_KEY)
  return Array.isArray(saved) ? saved.filter(isChat) : []
}

function saveChats(chats: Chat[]) {
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(chats))
    return
  } catch {}
  const slim = chats.map((chat) => ({
    ...chat,
    messages: chat.messages.map((message) => ({
      ...message,
      content: withoutImages(message.content, "*($alt: the image was too big to keep after a reload)*"),
    })),
  }))
  store(CHATS_KEY, slim)
}

function loadModel() {
  const saved = readJson(MODEL_KEY)
  return typeof saved === 'string' && saved ? saved : DEFAULT_MODEL
}

function loadUsage(): Usage {
  const saved = readJson(USAGE_KEY) as Usage | null
  return saved?.day === today() ? saved : { day: today(), messages: 0, tokens: 0 }
}

function addUsage(usage: Usage, messages: number, tokens: number): Usage {
  const base = usage.day === today() ? usage : { day: today(), messages: 0, tokens: 0 }
  return { ...base, messages: base.messages + messages, tokens: base.tokens + tokens }
}

const compact = (value: number) =>
  value < 1000 ? String(value) : `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}K`

function greeting() {
  const hour = new Date().getHours()
  if (hour < 5) return 'up late?'
  if (hour < 12) return 'good morning'
  if (hour < 18) return 'good afternoon'
  return 'good evening'
}

function groupChats(chats: Chat[]) {
  const midnight = new Date().setHours(0, 0, 0, 0)
  const groups = [
    { label: 'today', chats: [] as Chat[] },
    { label: 'yesterday', chats: [] as Chat[] },
    { label: 'earlier', chats: [] as Chat[] },
  ]
  for (const chat of [...chats].sort((a, b) => b.updated - a.updated)) {
    const group = chat.updated >= midnight ? 0 : chat.updated >= midnight - 86_400_000 ? 1 : 2
    groups[group].chats.push(chat)
  }
  return groups.filter((group) => group.chats.length > 0)
}

function withFiles(content: string, files: Attachment[] = []) {
  let room = MESSAGE_LIMIT - content.length
  const parts: string[] = []
  for (const file of files) {
    const header = `--- ${file.name} ---\n`
    const body = file.text.slice(0, Math.max(0, room - header.length - 2))
    if (!body) break
    parts.push(`${header}${body}\n\n`)
    room -= header.length + body.length + 2
  }
  return parts.join('') + content
}

function errorOf(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('error' in data)) return null
  const { error } = data as { error: unknown }
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  return 'the ai request failed'
}

type ReplyOptions = {
  model: string
  messages: Message[]
  signal: AbortSignal
  onText: (text: string) => void
  onModel: (model: string) => void
}

async function streamReply({ model, messages, signal, onText, onModel }: ReplyOptions) {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      messages: messages.map(({ role, content, files }) => ({
        role,
        content: withFiles(withoutImages(content, '[image: $alt]'), files),
      })),
    }),
    signal,
  })

  if (!response.ok) {
    throw new Error(errorOf(await response.json().catch(() => null)) ?? `the ai answered with ${response.status}`)
  }

  const answered = response.headers.get('x-ai-model')
  if (answered) onModel(answered)

  if (!response.headers.get('content-type')?.includes('event-stream') || !response.body) {
    const data = await response.json()
    const failure = errorOf(data)
    if (failure) throw new Error(failure)
    onText(data?.choices?.[0]?.message?.content ?? '')
    return typeof data?.usage?.total_tokens === 'number' ? (data.usage.total_tokens as number) : null
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let text = ''
  let tokens: number | null = null
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const payload = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!payload || payload === '[DONE]') continue
      let chunk
      try {
        chunk = JSON.parse(payload)
      } catch {
        continue
      }
      const failure = errorOf(chunk)
      if (failure) throw new Error(failure)
      const delta = chunk?.choices?.[0]?.delta?.content
      if (typeof delta === 'string' && delta) {
        text += delta
        onText(text)
      }
      if (typeof chunk?.usage?.total_tokens === 'number') tokens = chunk.usage.total_tokens
    }
  }
  return tokens
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }

  return (
    <button type="button" className="ai-action" onClick={copy}>
      {copied ? <CheckIcon className="ai-action_icon" /> : <CopyIcon className="ai-action_icon" />}
      {copied ? 'copied' : 'copy'}
    </button>
  )
}

type AiProps = {
  onNavigate: (url: string) => void
}

function Ai({ onNavigate }: AiProps) {
  const [chats, setChats] = useState(loadChats)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [model, setModel] = useState(loadModel)
  const [models, setModels] = useState<Model[]>(FALLBACK_MODELS)
  const [down, setDown] = useState<string[]>([])
  const [usage, setUsage] = useState(loadUsage)
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [sideOpen, setSideOpen] = useState(() => window.matchMedia('(min-width: 900px)').matches)
  const abortRef = useRef<AbortController | null>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const modelSearchRef = useRef<HTMLInputElement>(null)
  const modelListRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)

  const chat = chats.find((item) => item.id === activeId) ?? null
  const messages = chat?.messages ?? NO_MESSAGES
  const current = models.find((option) => option.id === model) ?? models[0]
  const search = query.trim().toLowerCase()
  const groups = groupChats(search ? chats.filter((item) => item.title.toLowerCase().includes(search)) : chats)
  const modelTerms = modelQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shownModels = modelTerms.length
    ? models.filter((option) => modelTerms.every((term) => `${option.id} ${option.maker}`.toLowerCase().includes(term)))
    : models

  useEffect(() => {
    if (!busy) saveChats(chats)
  }, [chats, busy])

  useEffect(() => store(MODEL_KEY, model), [model])

  const loadModels = () =>
    fetch('/api/ai/models')
      .then((response) => response.json())
      .then((data: { models?: string[]; default?: string; down?: string[] }) => {
        const list = data.models
        if (!Array.isArray(list) || list.length === 0) return
        setModels(list.map(toModel))
        setDown(Array.isArray(data.down) ? data.down : [])
        const fallback = data.default && list.includes(data.default) ? data.default : list[0]
        setModel((current) => (list.includes(current) ? current : fallback))
      })
      .catch(() => {})

  useEffect(() => {
    void loadModels()
  }, [])
  useEffect(() => store(USAGE_KEY, usage), [usage])
  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    const thread = threadRef.current
    if (thread && stickRef.current) thread.scrollTop = thread.scrollHeight
  }, [messages, error])

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`
  }, [draft])

  useEffect(() => {
    if (!menuOpen) return
    modelSearchRef.current?.focus()
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [menuOpen])

  const patchChat = (id: string, change: (item: Chat) => Chat) =>
    setChats((list) => list.map((item) => (item.id === id ? change(item) : item)))

  const reply = async (id: string, history: Message[]) => {
    const controller = new AbortController()
    abortRef.current = controller
    stickRef.current = true
    setBusy(true)
    setError('')
    patchChat(id, (item) => ({
      ...item,
      messages: [...history, { role: 'assistant', content: '' }],
      updated: Date.now(),
    }))

    let text = ''
    try {
      const tokens = await streamReply({
        model,
        messages: history,
        signal: controller.signal,
        onText: (next) => {
          text = next
          patchChat(id, (item) => ({ ...item, messages: [...history, { role: 'assistant', content: next }] }))
        },
        onModel: (answered) => {
          if (answered === model) return
          setNotice(`${model} is unavailable right now, so ${answered} answered instead`)
          setDown((list) => (list.includes(model) ? list : [...list, model]))
        },
      })
      const prompt = history.reduce(
        (total, message) => total + withFiles(withoutImages(message.content, '[image]'), message.files).length,
        0,
      )
      const answer = withoutImages(text, '[image]').length
      setUsage((value) => addUsage(value, 0, tokens ?? Math.ceil((prompt + answer) / 4)))
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (!text) patchChat(id, (item) => ({ ...item, messages: history }))
      if (abortRef.current === controller) abortRef.current = null
      setBusy(false)
    }
  }

  const send = (text: string) => {
    const content = text.trim()
    if ((!content && files.length === 0) || busy) return
    const message: Message = files.length ? { role: 'user', content, files } : { role: 'user', content }
    const id = chat?.id ?? newId()
    if (!chat) {
      const title = (content || files[0].name).replace(/\s+/g, ' ').slice(0, 60)
      setChats((list) => [{ id, title, messages: [], updated: Date.now() }, ...list].slice(0, MAX_CHATS))
      setActiveId(id)
    }
    setDraft('')
    setFiles([])
    setNotice('')
    setUsage((value) => addUsage(value, 1, 0))
    void reply(id, [...messages, message])
  }

  const retry = () => {
    if (!chat || busy) return
    const lastUser = chat.messages.findLastIndex((message) => message.role === 'user')
    if (lastUser >= 0) void reply(chat.id, chat.messages.slice(0, lastUser + 1))
  }

  const stop = () => abortRef.current?.abort()

  const pickModel = (id: string) => {
    setModel(id)
    setMenuOpen(false)
    inputRef.current?.focus()
  }

  const onModelSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (shownModels[0]) pickModel(shownModels[0].id)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      modelListRef.current?.querySelector('button')?.focus()
    }
  }

  const openChat = (id: string | null) => {
    stop()
    setActiveId(id)
    setError('')
    setNotice('')
    if (!window.matchMedia('(min-width: 900px)').matches) setSideOpen(false)
    inputRef.current?.focus()
  }

  const removeChat = (id: string) => {
    if (id === activeId) openChat(null)
    setChats((list) => list.filter((item) => item.id !== id))
  }

  const addFiles = async (list: FileList | null) => {
    const picked = Array.from(list ?? [])
    const added: Attachment[] = []
    for (const file of picked) {
      if (file.size > FILE_LIMIT) {
        setNotice(`${file.name} is too big (200 KB max)`)
        continue
      }
      const text = await file.text()
      if (text.includes('\u0000')) {
        setNotice(`${file.name} isn't a text file`)
        continue
      }
      added.push({ name: file.name, text })
    }
    if (added.length) setFiles((value) => [...value, ...added].slice(0, MAX_FILES))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send(draft)
    }
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    void addFiles(event.dataTransfer.files)
  }

  const onScroll = () => {
    const thread = threadRef.current
    if (thread) stickRef.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80
  }

  return (
    <main className={`ai ${sideOpen ? '' : 'ai--side-closed'}`}>
      <aside className="ai-side" aria-label="chats" inert={!sideOpen}>
        <div className="ai-side_brand">
          <img className="ai-side_logo" src="/logo.png" alt="" />
          <span className="ai-side_name">abstract ai</span>
          <span className="ai-side_tag">free</span>
        </div>

        <button type="button" className="ai-side_new" onClick={() => openChat(null)}>
          <NewChatIcon className="ai-side_new-icon" />
          new chat
        </button>

        <label className="ai-side_search">
          <SearchIcon className="ai-side_search-icon" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="search chats"
            aria-label="search chats"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <nav className="ai-side_list">
          {groups.length === 0 && (
            <p className="ai-side_empty">{search ? 'no chats match that' : 'no chats yet, say hi!'}</p>
          )}
          {groups.map((group) => (
            <section key={group.label} className="ai-side_group">
              <h2 className="ai-side_label">{group.label}</h2>
              {group.chats.map((item, index) => (
                <div
                  key={item.id}
                  className={`ai-chat ${item.id === activeId ? 'ai-chat--active' : ''}`}
                  style={order(index)}
                >
                  <button type="button" className="ai-chat_open" onClick={() => openChat(item.id)} title={item.title}>
                    {item.title}
                  </button>
                  <button
                    type="button"
                    className="ai-chat_delete"
                    onClick={() => removeChat(item.id)}
                    aria-label={`delete ${item.title}`}
                  >
                    <TrashIcon className="ai-chat_delete-icon" />
                  </button>
                </div>
              ))}
            </section>
          ))}
        </nav>

        <div className="ai-usage">
          <div className="ai-usage_head">
            <span>today</span>
            <span className="ai-usage_reset">resets at midnight</span>
          </div>
          <div className="ai-usage_stats">
            <div className="ai-usage_stat">
              <strong>{usage.messages}</strong>
              <span>{usage.messages === 1 ? 'message' : 'messages'}</span>
            </div>
            <div className="ai-usage_stat">
              <strong>{compact(usage.tokens)}</strong>
              <span>tokens</span>
            </div>
          </div>
        </div>
      </aside>

      <button
        type="button"
        className="ai-scrim"
        onClick={() => setSideOpen(false)}
        aria-label="close chats"
        tabIndex={-1}
      />

      <section
        className={`ai-main ${dragging ? 'ai-main--dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false)
        }}
        onDrop={onDrop}
      >
        <header className="ai-main_head">
          <button
            type="button"
            className="ai-icon-button"
            onClick={() => setSideOpen(!sideOpen)}
            aria-label={sideOpen ? 'hide chats' : 'show chats'}
            aria-expanded={sideOpen}
          >
            <PanelIcon className="ai-icon-button_icon" />
          </button>
          <h1 className="ai-main_title">{chat?.title ?? 'new chat'}</h1>
          {chat && (
            <button type="button" className="ai-icon-button" onClick={() => openChat(null)} aria-label="new chat">
              <NewChatIcon className="ai-icon-button_icon" />
            </button>
          )}
        </header>

        <div ref={threadRef} className="ai-thread" onScroll={onScroll}>
          {messages.length === 0 ? (
            <div className="ai-welcome">
              <img className="ai-welcome_logo" src="/logo.png" alt="" />
              <h2 className="ai-welcome_title">{greeting()}</h2>
              <p className="ai-welcome_text">what are we getting into today?</p>
              <div className="ai-ideas">
                {IDEAS.map((idea, index) => (
                  <button
                    key={idea.title}
                    type="button"
                    className="ai-idea"
                    style={order(index)}
                    onClick={() => send(idea.prompt)}
                  >
                    <span className="ai-idea_badge">{idea.icon}</span>
                    <span className="ai-idea_title">{idea.title}</span>
                    <span className="ai-idea_prompt">{idea.prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="ai-thread_inner">
              {messages.map((message, index) =>
                message.role === 'user' ? (
                  <div key={index} className="ai-msg ai-msg--user">
                    {message.files && (
                      <div className="ai-files">
                        {message.files.map((file, fileIndex) => (
                          <span key={fileIndex} className="ai-file">
                            <PaperclipIcon className="ai-file_icon" />
                            {file.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {message.content && <p className="ai-msg_text">{message.content}</p>}
                  </div>
                ) : (
                  <div key={index} className="ai-msg ai-msg--assistant">
                    <img className="ai-msg_avatar" src="/logo.png" alt="" />
                    <div className="ai-msg_body">
                      {message.content ? (
                        <Markdown text={hidePartialImage(message.content)} onLink={onNavigate} />
                      ) : (
                        <span className="ai-typing" aria-label="thinking">
                          <i />
                          <i />
                          <i />
                        </span>
                      )}
                      {message.content && !(busy && index === messages.length - 1) && (
                        <div className="ai-msg_actions">
                          <CopyButton text={message.content} />
                          {index === messages.length - 1 && (
                            <button type="button" className="ai-action" onClick={retry}>
                              <ReloadIcon className="ai-action_icon" />
                              retry
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ),
              )}
              {error && (
                <div className="ai-error" role="alert">
                  <span>{error}</span>
                  <button type="button" className="ai-error_retry" onClick={retry}>
                    try again
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <form
          className="ai-composer"
          onSubmit={(event) => {
            event.preventDefault()
            send(draft)
          }}
        >
          <div className="ai-composer_box">
            {files.length > 0 && (
              <div className="ai-files ai-files--draft">
                {files.map((file, index) => (
                  <span key={index} className="ai-file">
                    <PaperclipIcon className="ai-file_icon" />
                    {file.name}
                    <button
                      type="button"
                      className="ai-file_remove"
                      onClick={() => setFiles(files.filter((_, fileIndex) => fileIndex !== index))}
                      aria-label={`remove ${file.name}`}
                    >
                      <CloseIcon className="ai-file_icon" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              ref={inputRef}
              className="ai-composer_input"
              rows={1}
              value={draft}
              maxLength={MESSAGE_LIMIT}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={`message ${current.name}…`}
              aria-label="message"
            />

            <div className="ai-composer_tools">
              <button
                type="button"
                className="ai-tool"
                onClick={() => fileRef.current?.click()}
                disabled={files.length >= MAX_FILES}
                aria-label="attach a text file"
                title="attach a text file"
              >
                <PaperclipIcon className="ai-tool_icon" />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept={TEXT_FILES}
                multiple
                hidden
                onChange={(event) => {
                  void addFiles(event.target.files)
                  event.target.value = ''
                }}
              />

              <div ref={menuRef} className="ai-model">
                <button
                  type="button"
                  className="ai-model_button"
                  onClick={() => {
                    setModelQuery('')
                    if (!menuOpen) void loadModels()
                    setMenuOpen(!menuOpen)
                  }}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                >
                  {current.name}
                  <ChevronDownIcon className="ai-model_chevron" />
                </button>
                {menuOpen && (
                  <div className="ai-model_menu">
                    <label className="ai-model_search">
                      <SearchIcon className="ai-model_search-icon" />
                      <input
                        ref={modelSearchRef}
                        value={modelQuery}
                        onChange={(event) => setModelQuery(event.target.value)}
                        onKeyDown={onModelSearchKey}
                        placeholder={`search ${models.length} models`}
                        aria-label="search models"
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                    <div ref={modelListRef} className="ai-model_list" role="menu" aria-label="model">
                      {shownModels.length === 0 && <p className="ai-model_empty">no models match that</p>}
                      {shownModels.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={option.id === model}
                          className="ai-model_option"
                          onClick={() => pickModel(option.id)}
                        >
                          <span className="ai-model_name">
                            {option.name}
                            <span className="ai-model_maker">{option.maker}</span>
                          </span>
                          {down.includes(option.id) ? (
                            <span className="ai-model_note ai-model_note--down">unavailable right now</span>
                          ) : (
                            option.note && <span className="ai-model_note">{option.note}</span>
                          )}
                          {option.id === model && <CheckIcon className="ai-model_check" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {draft.length > MESSAGE_LIMIT * 0.8 && (
                <span className="ai-composer_count">
                  {draft.length}/{MESSAGE_LIMIT}
                </span>
              )}

              {busy ? (
                <button type="button" className="ai-send ai-send--stop" onClick={stop} aria-label="stop">
                  <StopIcon className="ai-send_icon" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="ai-send"
                  disabled={!draft.trim() && files.length === 0}
                  aria-label="send"
                >
                  <ArrowUpIcon className="ai-send_icon" />
                </button>
              )}
            </div>
          </div>
          <p className={`ai-composer_hint ${notice ? 'ai-composer_hint--notice' : ''}`} role={notice ? 'alert' : undefined}>
            {notice || 'ai can make mistakes, so double-check anything important.'}
          </p>
        </form>

        {dragging && (
          <div className="ai-drop" aria-hidden="true">
            <PaperclipIcon className="ai-drop_icon" />
            drop text files to attach them
          </div>
        )}
      </section>
    </main>
  )
}

export default Ai
