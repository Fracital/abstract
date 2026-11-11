import { BareMuxConnection } from '@mercuryworkshop/bare-mux'
import type { ScramjetController } from '@mercuryworkshop/scramjet'
import { getSettings, SEARCH_ENGINES } from './settings-store'

const TRANSPORT = '/libcurl/index.mjs'
const WISP_URL: string =
  import.meta.env.VITE_WISP_URL ||
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/wisp/`

export function searchUrl(query: string) {
  if (/^https?:\/\//i.test(query)) return query
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(query)) return `https://${query}`
  return SEARCH_ENGINES[getSettings().searchEngine].url + encodeURIComponent(query)
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`couldn't load ${src}`))
    document.head.append(script)
  })
}

async function start() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('the proxy only runs over https (or on localhost)')
  }
  await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  await loadScript('/scram/scramjet.all.js')

  const { ScramjetController } = $scramjetLoadController()
  const scramjet = new ScramjetController({
    files: {
      wasm: '/scram/scramjet.wasm.wasm',
      all: '/scram/scramjet.all.js',
      sync: '/scram/scramjet.sync.js',
    },
  })
  await scramjet.init()
  await new BareMuxConnection('/baremux/worker.js').setTransport(TRANSPORT, [{ websocket: WISP_URL }])
  return scramjet
}

let starting: Promise<ScramjetController> | null = null

export function startProxy() {
  starting ??= start().catch((error: unknown) => {
    starting = null
    throw error
  })
  return starting
}
