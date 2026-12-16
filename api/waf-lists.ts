import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * FOSS IP-reputation feeds. Every feed is optional: we merge whatever loads,
 * fall back to the last on-disk cache, then to the bundled snapshot.
 */
export const FEEDS: { name: string; url: string }[] = [
  { name: 'firehol_level1', url: 'https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/firehol_level1.netset' },
  { name: 'spamhaus_drop', url: 'https://www.spamhaus.org/drop/drop.txt' },
  { name: 'feodo_c2', url: 'https://feodotracker.abuse.ch/downloads/ipblocklist.txt' },
  { name: 'tor_exits', url: 'https://check.torproject.org/torbulkexitlist' },
  { name: 'blocklist_de', url: 'https://lists.blocklist.de/lists/all.txt' },
  { name: 'ipsum_l3', url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt' },
]

const ROOT = process.cwd()
export const CACHE_DIR = path.join(ROOT, '.waf')
export const SNAPSHOT_DIR = path.join(ROOT, 'api', 'waf-data')
const REFRESH_MS = 6 * 60 * 60 * 1000

type Range = [number, number]
let ranges: Range[] = []
let loadedAt = 0
let sources: string[] = []

export function ipToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  if (parts.some((n) => n > 255)) return null
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

export function normalizeIp(raw: string | undefined): string {
  let ip = (raw ?? '').trim()
  if (ip.startsWith('::ffff:')) ip = ip.slice(7)
  return ip
}

export function isPrivateIp(ip: string): boolean {
  if (ip === '::1' || ip === '' || ip.startsWith('fe80') || ip.startsWith('fc') || ip.startsWith('fd')) return true
  const n = ipToInt(ip)
  if (n === null) return false
  const inR = (a: string, bits: number) => {
    const base = ipToInt(a)!
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
    return (n & mask) >>> 0 === (base & mask) >>> 0
  }
  return inR('10.0.0.0', 8) || inR('127.0.0.0', 8) || inR('172.16.0.0', 12) || inR('192.168.0.0', 16) || inR('169.254.0.0', 16)
}

export function parseList(text: string): Range[] {
  const out: Range[] = []
  for (const line of text.split('\n')) {
    const t = line.replace(/[;#].*$/, '').trim().split(/\s+/)[0]
    if (!t) continue
    const [addr, bitsRaw] = t.split('/')
    const base = ipToInt(addr)
    if (base === null) continue
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw)
    if (!(bits >= 8 && bits <= 32)) continue // ignore absurdly wide ranges
    const size = 2 ** (32 - bits)
    const start = Math.floor(base / size) * size
    out.push([start, start + size - 1])
  }
  return out
}

function mergeRanges(list: Range[]): Range[] {
  list.sort((a, b) => a[0] - b[0])
  const merged: Range[] = []
  for (const r of list) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return merged
}

function readFile(file: string): string | null {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}

async function fetchFeed(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'abstract-waf/1.0' } })
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

export async function refreshFeeds(): Promise<void> {
  mkdirSync(CACHE_DIR, { recursive: true })
  const collected: Range[] = []
  const used: string[] = []
  await Promise.all(
    FEEDS.map(async (feed) => {
      const cacheFile = path.join(CACHE_DIR, `${feed.name}.txt`)
      let text = await fetchFeed(feed.url)
      if (text) {
        try {
          writeFileSync(cacheFile, text)
        } catch {}
        used.push(feed.name)
      } else {
        text = readFile(cacheFile)
        if (text) used.push(`${feed.name}(cache)`)
        else {
          text = readFile(path.join(SNAPSHOT_DIR, `${feed.name}.txt`))
          if (text) used.push(`${feed.name}(snapshot)`)
        }
      }
      if (text) collected.push(...parseList(text))
    }),
  )
  ranges = mergeRanges(collected)
  sources = used
  loadedAt = Date.now()
}

let started = false
export function startFeeds() {
  if (started) return
  started = true
  // Instant start from local data, then refresh from the network.
  const quick: Range[] = []
  for (const feed of FEEDS) {
    const text = readFile(path.join(CACHE_DIR, `${feed.name}.txt`)) ?? readFile(path.join(SNAPSHOT_DIR, `${feed.name}.txt`))
    if (text) quick.push(...parseList(text))
  }
  ranges = mergeRanges(quick)
  void refreshFeeds().then(() => console.log(`[waf] ${ranges.length} ranges from: ${sources.join(', ')}`))
  setInterval(() => void refreshFeeds(), REFRESH_MS).unref()
}

export function isBadIp(ip: string): boolean {
  const n = ipToInt(ip)
  if (n === null) return false
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [s, e] = ranges[mid]
    if (n < s) hi = mid - 1
    else if (n > e) lo = mid + 1
    else return true
  }
  return false
}

export const feedStatus = () => ({ ranges: ranges.length, loadedAt, sources })
