export type LuminGame = { id: string; name: string; image_token?: string | null }
export type LuminPage = { games: LuminGame[]; page: number; pages: number; total: number }

type LuminSdk = {
  init: (options: { headless: boolean }) => Promise<unknown>
  getGames: (options: { page: number; limit: number; q?: string }) => Promise<LuminPage>
  getImageUrl: (token: string) => Promise<string>
  getGameUrl: (id: string) => Promise<{ url: string }>
}

const SDK = 'https://cdn.jsdelivr.net/gh/luminsdk/script@e1107337f26529e032d7873cbbb310d485d5d403/lumin.min.js'
const INTEGRITY = 'sha384-SgXJY217C22inNWfmmJ3ffxB1rIh4BmSkT9PDfvMqXoNI1p/td9wKrAjt8SboUHv'
let client: Promise<LuminSdk> | undefined

function getSdk() {
  client ??= (async () => {
    const scope = window as Window & { Lumin?: LuminSdk }
    if (!scope.Lumin) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        const timeout = window.setTimeout(fail, 12_000)
        function fail() {
          clearTimeout(timeout)
          script.remove()
          reject(new Error('Could not load LuminSDK.'))
        }
        script.src = SDK
        script.integrity = INTEGRITY
        script.crossOrigin = 'anonymous'
        script.onload = () => { clearTimeout(timeout); resolve() }
        script.onerror = fail
        document.head.append(script)
      })
    }
    if (!scope.Lumin) throw new Error('LuminSDK did not start.')
    await scope.Lumin.init({ headless: true })
    return scope.Lumin
  })().catch((error: unknown) => {
    client = undefined
    throw error
  })
  return client
}

export async function loadLuminGames(page: number, search: string): Promise<LuminPage> {
  const sdk = await getSdk()
  const result = await sdk.getGames({ page, limit: 48, ...(search ? { q: search } : {}) })
  return { ...result, page }
}

export async function loadLuminCover(token: string) {
  const sdk = await getSdk()
  return sdk.getImageUrl(token)
}

export async function launchLuminGame(id: string) {
  const sdk = await getSdk()
  const { url } = await sdk.getGameUrl(id)
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.origin === location.origin) throw new Error('Invalid game address.')
  return target.href
}
