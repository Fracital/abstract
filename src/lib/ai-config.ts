export const AI_MODELS = [
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', protocol: 'openai' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', protocol: 'anthropic' },
  { id: 'mistral-small-2603', label: 'Mistral Small', protocol: 'openai' },
  { id: 'gpt-5.4-mini', label: 'GPT 5.4 Mini', protocol: 'openai' },
  { id: 'tinfoil/gemma4-31b', label: 'Gemma 4 31B', protocol: 'openai' },
  { id: 'tinfoil/gpt-oss-120b', label: 'GPT OSS 120B', protocol: 'openai' },
] as const
export const AI_DEFAULT_MODEL = AI_MODELS[0]
export type AiModel = (typeof AI_MODELS)[number]
export type AiModelId = AiModel['id']
export const findAiModel = (id: unknown) => AI_MODELS.find((model) => model.id === id)
export const AI_MAX_OUTPUT_TOKENS = 2048
export const AI_MAX_CONTEXT_BYTES = 24_000
export const AI_MAX_MESSAGES = 40
export const aiByteLength = (text: string) => new TextEncoder().encode(text).length

export type AiTurn = { role: 'user' | 'assistant'; content: string }
