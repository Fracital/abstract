/* Dynamo proxy boot. The host module is served from /dynamo/host.mjs at runtime. */
import { getV3Settings, type SearchEngine } from '../store/settings'

export type DynamoFrameHandle = {
  element: HTMLIFrameElement
  go: (input: string) => void
  back: () => void
  forward: () => void
  reload: () => void
  onnavigate: (fn: (url: string) => void) => () => void
  url: string | null
}

export type DynamoController = {
  ready: Promise<ServiceWorkerRegistration>
  frame: (el: HTMLIFrameElement) => DynamoFrameHandle
  resolve: (input: string) => string
  encode: (url: string) => string
  decode: (url: string) => string | null
}

type DynamoConstructor = new (options?: {
  base?: string
  codec?: 'plain' | 'xor'
  search?: string
  transport?: 'conduit' | 'auto' | 'http' | 'mux'
  conduit?: { client?: 'epoxy' | 'libcurl'; wisp?: string; module?: string }
}) => DynamoController

const SEARCH_TEMPLATES: Record<SearchEngine, string> = {
  google: 'https://www.google.com/search?q=%s',
  duckduckgo: 'https://duckduckgo.com/?q=%s',
  bing: 'https://www.bing.com/search?q=%s',
  brave: 'https://search.brave.com/search?q=%s',
}

let cachedKey = ''
let booting: Promise<DynamoController> | null = null

export function bootDynamo(): Promise<DynamoController> {
  const s = getV3Settings()
  const customWisp = s.wispServer.trim()
  const key = `${s.dynamoTransport}|${s.dynamoCodec}|${customWisp}|${s.searchEngine}`
  if (booting && cachedKey === key) return booting

  cachedKey = key
  booting = (async () => {
    if (!navigator.serviceWorker) throw new Error('Dynamo requires HTTPS or localhost.')
    if (customWisp) {
      const parsed = new URL(customWisp)
      if (!['ws:', 'wss:'].includes(parsed.protocol)) {
        throw new Error('The Wisp server must use ws:// or wss://.')
      }
    }

    const base = '/dynamo/'
    const mod = (await import(/* @vite-ignore */ `${base}host.mjs`)) as {
      Dynamo?: DynamoConstructor
      default?: DynamoConstructor
    }
    const DynamoCtor = mod.Dynamo ?? mod.default
    if (!DynamoCtor) throw new Error('Dynamo host module failed to load.')

    const dy = new DynamoCtor({
      base: '/dynamo/',
      codec: s.dynamoCodec,
      transport: s.dynamoTransport,
      search: SEARCH_TEMPLATES[s.searchEngine] ?? SEARCH_TEMPLATES.google,
      ...(customWisp ? { conduit: { wisp: customWisp } } : {}),
    })
    await dy.ready
    return dy
  })().catch((err) => {
    if (cachedKey === key) booting = null
    throw err
  })

  return booting
}
