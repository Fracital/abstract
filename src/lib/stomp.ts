/* powerMouse (STomp) boot. The controller bundle is served from /stomp/ at runtime. */
import { getV3Settings } from '../store/settings'

export type PmFrame = {
  element: HTMLIFrameElement
  go: (url: string) => Promise<void>
  back: () => Promise<boolean>
  forward: () => Promise<boolean>
  reload: () => Promise<boolean>
  addEventListener: (type: string, fn: () => void) => void
  url: string | null
  title: string | null
}

type PmController = {
  wait: () => Promise<void>
  createFrame: () => PmFrame
}

let booting: Promise<PmController> | null = null
const navListeners = new Set<(info: { url: string; title: string }, frame: PmFrame) => void>()

export const onPmNavigate = (fn: (info: { url: string; title: string }, frame: PmFrame) => void) => {
  navListeners.add(fn)
  return () => navListeners.delete(fn)
}

export function bootPowerMouse(): Promise<PmController> {
  if (booting) return booting
  booting = (async () => {
    if (!navigator.serviceWorker) throw new Error('The proxy requires HTTPS or localhost.')
    const customRelay = getV3Settings().wispServer.trim()
    const relay = new URL(customRelay || `${location.origin.replace(/^http/, 'ws')}/wisp/`)
    if (!['ws:', 'wss:'].includes(relay.protocol)) throw new Error('The Wisp server must use ws:// or wss://.')
    const dir = '/stomp/'
    const mod = await import(/* @vite-ignore */ `${dir}controller.mjs`)
    const StompController = mod.StompController ?? mod.default
    const registration = StompController.register(dir)
    const controller = new StompController({
      serviceworker: registration,
      transport: {
        module: '/epoxy/index.mjs',
        options: [{ wisp: relay.href }],
      },
      directory: dir,
      codec: 'xor',
      cache: true,
      onNavigate(info: { url: string; title: string }, frame: PmFrame) {
        navListeners.forEach((fn) => fn(info, frame))
      },
      onOpen(url: string) {
        if (!getV3Settings().catchPopups) return
        window.dispatchEvent(new CustomEvent('abstract:open-tab', { detail: url }))
      },
    })
    await controller.wait()
    return controller as PmController
  })().catch((err) => {
    booting = null
    throw err
  })
  return booting
}
