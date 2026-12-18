import { constants } from 'node:fs'
import { access, open, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

const AUDIO_TYPES = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
}

function configuredLibrary() {
  return process.env.MUSIC_LIBRARY_DIR?.trim()
}

export async function musicLibraryStatus(): Promise<'ready' | 'unconfigured' | 'unavailable'> {
  const directory = configuredLibrary()
  if (!directory) return 'unconfigured'

  try {
    if (!(await stat(directory)).isDirectory()) return 'unavailable'
    await access(directory, constants.R_OK | constants.X_OK)
    return 'ready'
  } catch {
    return 'unavailable'
  }
}

async function findAudio(directory: string, id: string) {
  for (const [extension, type] of Object.entries(AUDIO_TYPES)) {
    const filename = path.join(directory, `${id}.${extension}`)
    const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ELOOP') return null
      throw error
    })
    if (!file) continue

    try {
      const stat = await file.stat()
      if (stat.isFile() && stat.size > 0) return { file, size: stat.size, type }
    } catch (error) {
      await file.close()
      throw error
    }
    await file.close()
  }
  return null
}

function parseRange(header: string | undefined, size: number) {
  if (!header) return undefined
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (!match) return undefined
  const [, first, last] = match
  if (!first && !last) return undefined

  const start = first ? Number(first) : Math.max(0, size - Number(last))
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1
  if (start >= size || end < start) return null
  return { start, end }
}

function sendError(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ error }))
}

export async function serveLibraryTrack(id: string, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return sendError(res, 405, 'Use GET or HEAD to read a track.')
  }
  if (!/^\d{1,15}$/.test(id)) return sendError(res, 400, 'Invalid Deezer track ID.')

  const directory = configuredLibrary()
  if (!directory) return sendError(res, 503, 'This server has no full-length music library configured.')

  let audio: Awaited<ReturnType<typeof findAudio>>
  try {
    audio = await findAudio(directory, id)
  } catch {
    return sendError(res, 503, 'The music library is unavailable.')
  }
  if (!audio) {
    if (await musicLibraryStatus() !== 'ready') return sendError(res, 503, 'The music library is unavailable.')
    return sendError(res, 404, `No audio file is available for Deezer track ${id}.`)
  }

  const { file, size, type } = audio
  try {
    const range = parseRange(req.headers['if-range'] ? undefined : req.headers.range, size)
    if (range === null) {
      res.writeHead(416, { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` })
      res.end()
      return
    }

    const headers: Record<string, string | number> = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Content-Length': range ? range.end - range.start + 1 : size,
    }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`
    res.writeHead(range ? 206 : 200, headers)

    if (req.method === 'HEAD') res.end()
    else await pipeline(file.createReadStream(range ?? {}), res).catch(() => {})
  } finally {
    await file.close()
  }
}
