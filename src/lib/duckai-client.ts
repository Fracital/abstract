export type DuckRole = 'user' | 'assistant'

export interface DuckMessage {
  id: string
  role: DuckRole
  content: string
  model?: string
  createdAt: number
  feedback?: 'up' | 'down'
}

export interface DuckConversation {
  id: string
  title: string
  messages: DuckMessage[]
  model: string
  createdAt: number
  updatedAt: number
}

export interface DuckModel {
  id: string
  name: string
  shortName: string
  provider: 'OpenAI' | 'Anthropic' | 'Mistral' | 'Google' | 'OSS'
  subtitle?: string
  lockedTier?: 'PLUS' | 'PRO'
}

export const DUCK_MODELS: DuckModel[] = [
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', shortName: '6 Luna', provider: 'OpenAI', subtitle: 'Best for everyday use' },
  { id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', shortName: '5.4 mini', provider: 'OpenAI', subtitle: 'Solid but hits limits sooner' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', shortName: 'Haiku 5.5', provider: 'Anthropic', subtitle: 'Solid but hits limits sooner' },
  { id: 'mistral-small-2603', name: 'Mistral Small 4', shortName: 'Mistral 4', provider: 'Mistral' },
  { id: 'tinfoil/gpt-oss-120b', name: 'gpt-oss 120B', shortName: 'oss 120B', provider: 'OSS' },
  { id: 'tinfoil/gemma4-31b', name: 'Gemma 4 31B', shortName: 'Gemma 4', provider: 'Google' },
]

export const LOCKED_MODELS: DuckModel[] = [
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', shortName: '6.1 Terra', provider: 'OpenAI', lockedTier: 'PLUS' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', shortName: 'Sonnet 5.5', provider: 'Anthropic', lockedTier: 'PLUS' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', shortName: '6.2 Sol', provider: 'OpenAI', lockedTier: 'PRO' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', shortName: 'Opus 5.5', provider: 'Anthropic', lockedTier: 'PRO' },
]

export const DEFAULT_DUCK_MODEL = DUCK_MODELS[0].id

let currentVqdHash: string | null = null
let solving: Promise<string> | null = null
let cachedFeVersion: string | null = null
let cachedUa: string | null = null

async function sha256Base64(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
}

async function solveChallenge(challengeB64: string, feVersion: string, ua: string): Promise<string> {
  const challengeJs = atob(challengeB64)
  const runner = new Function(`return (async () => { const __r = await (${challengeJs}); return __r; })()`)
  const result = await runner()
  result.client_hashes[0] = ua
  result.client_hashes = await Promise.all(result.client_hashes.map((h: string) => sha256Base64(h)))
  result.meta.origin = 'https://duckduckgo.com'
  result.meta.stack = feVersion
  result.meta.duration = 5 + Math.floor(Math.random() * 35)
  return btoa(JSON.stringify(result))
}

async function fetchAndSolve(): Promise<string> {
  const res = await fetch('/api/vqd')
  if (!res.ok) throw new Error(`VQD fetch failed (${res.status})`)
  const { challengeB64, feVersion, ua } = (await res.json()) as {
    challengeB64?: string
    feVersion: string
    ua: string
  }
  if (!challengeB64) throw new Error('No VQD challenge received')
  cachedFeVersion = feVersion
  cachedUa = ua
  return solveChallenge(challengeB64, feVersion, ua)
}

export async function getVqdHash(): Promise<string> {
  if (currentVqdHash) {
    const h = currentVqdHash
    currentVqdHash = null
    return h
  }
  if (solving) return solving
  solving = fetchAndSolve()
  try {
    return await solving
  } finally {
    solving = null
  }
}

export async function solveNextVqd(rawB64: string): Promise<string> {
  if (!cachedFeVersion || !cachedUa) {
    const res = await fetch('/api/vqd')
    const data = (await res.json()) as { feVersion: string; ua: string }
    cachedFeVersion = data.feVersion
    cachedUa = data.ua
  }
  return solveChallenge(rawB64, cachedFeVersion!, cachedUa!)
}

export function setNextVqdHash(hash: string) {
  currentVqdHash = hash
}

export function clearVqdHash() {
  currentVqdHash = null
}

export interface DuckStreamEvent {
  message?: string
  error?: string
  done?: boolean
  nextVqdRaw?: string
}

export async function* streamDuckChat(
  messages: { role: DuckRole; content: string }[],
  opts: { model: string; webSearch: boolean; reasoning: boolean; signal?: AbortSignal },
): AsyncGenerator<DuckStreamEvent> {
  let vqdHash: string
  try {
    vqdHash = await getVqdHash()
  } catch (err) {
    yield { error: err instanceof Error ? err.message : 'Failed to initialize session' }
    return
  }

  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      model: opts.model,
      vqdHash,
      webSearch: opts.webSearch,
      reasoning: opts.reasoning,
    }),
    signal: opts.signal,
  })

  if (!res.ok || !res.body) {
    clearVqdHash()
    yield { error: `Chat request failed (${res.status})` }
    return
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || !trimmed.startsWith('data: ')) continue
      const data = trimmed.slice(6).trim()
      if (data === '[DONE]') {
        yield { done: true }
        return
      }
      try {
        const parsed = JSON.parse(data) as DuckStreamEvent
        if (parsed.nextVqdRaw) {
          void solveNextVqd(parsed.nextVqdRaw)
            .then((solved) => setNextVqdHash(solved))
            .catch(() => clearVqdHash())
        }
        yield parsed
      } catch {}
    }
  }
}
