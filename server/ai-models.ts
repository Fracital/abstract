export type Provider = 'routera' | 'token4r'

export const PROVIDERS: { name: Provider; base: string }[] = [
  { name: 'routera', base: 'https://api.routera.one/v1' },
  { name: 'token4r', base: 'https://api.token4r.com/v1' },
]

export const DEFAULT_MODEL = 'gpt-6-luna'

export const MODELS: { id: string; routes: Partial<Record<Provider, string>> }[] = [
  { id: 'gpt-6-luna', routes: { routera: 'openai/gpt-6-luna', token4r: 'gpt-6-luna' } },
  { id: 'gpt-5.6-luna', routes: { routera: 'openai/gpt-5.6-luna', token4r: 'gpt-5.6-luna' } },
  { id: 'gemini-3.8-flash', routes: { token4r: 'gemini-3.8-flash' } },
  { id: 'gemini-3.7-flash', routes: { token4r: 'gemini-3.7-flash' } },
  { id: 'gemini-3.6-flash', routes: { token4r: 'gemini-3.6-flash' } },
]

const BACKUP_MODELS = ['gpt-6-luna', 'gpt-5.6-luna']

const DOWN_MS = 5 * 60_000
const downUntil = new Map<string, number>()

export const isDown = (model: string) => (downUntil.get(model) ?? 0) > Date.now()

export const markDown = (model: string) => downUntil.set(model, Date.now() + DOWN_MS)

export const downModels = () => [...downUntil].filter(([, until]) => until > Date.now()).map(([model]) => model)

export const backupFor = (model: string) => BACKUP_MODELS.find((id) => id !== model && !isDown(id))
