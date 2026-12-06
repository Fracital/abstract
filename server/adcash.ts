const ADCASH_LIB_URL = 'https://adbpage.com/adblock?v=3'
const REFRESH_MS = 10 * 60 * 1000
const FETCH_TIMEOUT_MS = 6_000

let cachedTag = ''
let lastFetchedAt = 0
let inflight: Promise<void> | null = null

async function refreshAdcash(): Promise<void> {
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const res = await fetch(ADCASH_LIB_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!res.ok) return
      const text = (await res.text()).trim()
      if (text.includes('<script')) {
        cachedTag = text
        lastFetchedAt = Date.now()
      }
    } catch {
      // Keep last known good tag on transient network errors.
    } finally {
      inflight = null
    }
  })()
  return inflight
}

// Warm cache on boot and refresh every 10 minutes.
void refreshAdcash()
const timer = setInterval(() => {
  void refreshAdcash()
}, REFRESH_MS)
timer.unref()

export function getAdcashTag(): string {
  if (!cachedTag || Date.now() - lastFetchedAt > REFRESH_MS) {
    void refreshAdcash()
  }
  return cachedTag
}

export function injectAdcashTag(html: string, host: string): string {
  if (!host || host.startsWith('staging.')) return html
  const tag = getAdcashTag()
  if (!tag) return html
  return html.replace(/<head\b[^>]*>/i, (match) => `${match}\n${tag}`)
}
