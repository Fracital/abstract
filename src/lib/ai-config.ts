export const AI_MODELS = [
  { id: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5', protocol: 'anthropic' },
  { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', protocol: 'openai' },
  { id: 'openai/gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'openai' },
  { id: 'openai/gpt-5.6-luna', label: 'GPT-5.6 Luna', protocol: 'openai' },
  { id: 'openai/gpt-5.6-terra', label: 'GPT-5.6 Terra', protocol: 'openai' },
] as const
export const AI_DEFAULT_MODEL = AI_MODELS[0]
export type AiModel = (typeof AI_MODELS)[number]
export type AiModelId = AiModel['id']
export const findAiModel = (id: unknown) => AI_MODELS.find((model) => model.id === id)
export const AI_MAX_OUTPUT_TOKENS = 512
export const AI_MAX_CONTEXT_BYTES = 24_000
export const AI_MAX_MESSAGES = 40
export const aiByteLength = (text: string) => new TextEncoder().encode(text).length

export type AiTurn = { role: 'user' | 'assistant'; content: string }
