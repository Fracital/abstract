#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const API_BASE = 'https://api.github.com/repos/DavidHDev/react-bits/contents/src/ts-default/Backgrounds'
const OUT_DIR = join(process.cwd(), 'src/backgrounds/reactbits')
const MANIFEST = join(process.cwd(), 'src/backgrounds/reactbits-manifest.json')

const headers = {
  'user-agent': 'abstract-v4-reactbits-scraper',
  accept: 'application/vnd.github+json',
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
}

async function fetchJson(url) {
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}`)
  return res.json()
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const entries = await fetchJson(API_BASE)
  const dirs = entries.filter((e) => e.type === 'dir')
  const manifest = []

  console.log(`Found ${dirs.length} React Bits backgrounds`)

  for (const dir of dirs) {
    try {
      const files = await fetchJson(dir.url)
      const saved = []
      for (const f of files) {
        if (f.type !== 'file' || !f.download_url) continue
        if (!/\.(tsx|ts|css)$/i.test(f.name)) continue
        const res = await fetch(f.download_url, { headers })
        if (!res.ok) continue
        const targetDir = join(OUT_DIR, dir.name)
        await mkdir(targetDir, { recursive: true })
        await writeFile(join(targetDir, f.name), await res.text(), 'utf8')
        saved.push(f.name)
      }
      if (saved.length > 0) {
        manifest.push({ id: dir.name.toLowerCase(), name: dir.name, files: saved })
        console.log(`  ✓ ${dir.name} (${saved.join(', ')})`)
      }
    } catch (err) {
      console.warn(`  ✗ ${dir.name}:`, err.message)
    }
  }

  await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  console.log(`Saved ${manifest.length} backgrounds to ${OUT_DIR}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
