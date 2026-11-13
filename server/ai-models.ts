export const DEFAULT_MODEL = 'glm-5.3'

export const BACKUP_MODELS = ['glm-5.3', 'gpt-4.1', 'kimi-k2.6', 'deepseek-v3.2']

export const IMAGE_MODEL = /^(flux|sdxl|phoenix|lucid-origin|self-forcing)/i

export const IMAGE_BACKUP_MODELS = ['flux-1-schnell', 'flux-2-klein-4b', 'sdxl-lightning']

export const UNAVAILABLE = /unavailable|all providers failed|attempts failed|busy|no streamable/i

const DOWN_MS = 5 * 60_000
const downUntil = new Map<string, number>()

export const isDown = (model: string) => (downUntil.get(model) ?? 0) > Date.now()

export const markDown = (model: string) => downUntil.set(model, Date.now() + DOWN_MS)

export const downModels = () => [...downUntil].filter(([, until]) => until > Date.now()).map(([model]) => model)

export const backupFor = (model: string) =>
  (IMAGE_MODEL.test(model) ? IMAGE_BACKUP_MODELS : BACKUP_MODELS).find((id) => id !== model && !isDown(id))

export const WORKING_MODELS = [
  'glm-5.3',
  'claude-haiku-4-5',
  'gpt-5.6-luna',
  'gpt-5.4-mini',
  'gpt-4.1',
  'gpt-4.1-nano',
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-oss-120b',
  'gpt-oss-20b',
  'gpt-oss',
  'kimi-k2.6',
  'kimi-k2.7-code',
  'deepseek-v3.2',
  'deepseek-v4.1-flash-1017',
  'deepseek-v4-flash-0731',
  'glm-5.3-flash',
  'glm-5.2',
  'qwen-3.8-27b',
  'qwen-3.7-flash',
  'qwen-3.6-35b-a3b',
  'qwen3.6-27b',
  'qwen3.5-9b',
  'qwen2.5-vl-72b-instruct',
  'nvidia-nemotron-3-ultra-550b-a55b',
  'nvidia-nemotron-3.5-lightning',
  'nvidia-nemotron-3-nano-omni-30b-a3b-reasoning',
  'nemotron-3.5-lightning',
  'nemotron-3-nano-omni-30b-a3b-reasoning-free',
  'meta-llama-3_3-70b-instruct',
  'llama-3.1-8b-instruct',
  'llama-3.1-8b-instant',
  'mistral-small-3.2-24b-instruct-2506',
  'mistral-nemo',
  'codestral-latest',
  'command-a-plus',
  'command-a',
  'command-a-reasoning',
  'command-a-vision',
  'command-r-plus',
  'command-r',
  'command-r7b',
  'aya-expanse-32b',
  'aya-vision-32b',
  'gemma-4-31b-it',
  'gemma4-31b',
  'gemma-4-31b-heretic',
  'gemma-4-26b-a4b-it',
  'gemma-4-26b',
  'gemma-4',
  'gemma-3-4b-it',
  'ernie-5.5-flash-preview-free',
  'tencent-hy3',
  'dots-3-note-preview-free',
  'dots-studio-dots-3-note-preview',
  'ling-3.1-flash',
  'ling-3.0-flash',
  'ling-3.0-tiny',
  'nex-n2.5-mini',
  'north-mini-code',
  'north-mini-code-free',
  'flint-v1.0-free',
  'nova',
  'reka-edge',
  'ternary-bonsai-2-9b',
  'vibethinker-3b',
  'summarize',
  'flux-2-dev',
  'flux-2-klein-9b',
  'flux-2-klein-4b',
  'flux-1-schnell',
  'sdxl-lightning',
  'phoenix-1.0',
  'lucid-origin',
  'self-forcing',
]
