import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { recordServerLog } from './operations.ts'

// Owner-only interactive shell on the host running this server. The user explicitly
// authorized a root shell for their own VPS management; it is still locked down:
//   - owner check on every request (not merely admin)
//   - a hard cap on concurrent sessions and an idle timeout that kills orphans
//   - a real TTY without any native module, via the `script` utility, so programs
//     that need a terminal (top, vim, apt) behave
// Transport is SSE for output + POST for input, which avoids hand-rolling WebSocket
// framing and rides the same cookie auth as the rest of the admin API.

type TerminalConfig = {
  isOwner: (request: IncomingMessage) => boolean
  userId: (request: IncomingMessage) => number | null
}

type Session = {
  id: string
  owner: number
  child: ChildProcessWithoutNullStreams
  out: ServerResponse | null
  pending: Buffer[] // output buffered until the SSE stream attaches
  lastSeen: number
  timer: NodeJS.Timeout
}

const MAX_SESSIONS = 4
const IDLE_MS = 10 * 60_000 // kill a session with no activity for 10 minutes
const INPUT_LIMIT = 8_000
const sessions = new Map<string, Session>()

function reply(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage) {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > INPUT_LIMIT) throw new Error('input too large')
  }
  try {
    return JSON.parse(text || '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}

function touch(session: Session) {
  session.lastSeen = Date.now()
  clearTimeout(session.timer)
  session.timer = setTimeout(() => kill(session.id, 'idle timeout'), IDLE_MS)
  session.timer.unref?.()
}

function kill(id: string, reason: string) {
  const session = sessions.get(id)
  if (!session) return
  sessions.delete(id)
  clearTimeout(session.timer)
  try {
    session.child.kill('SIGKILL')
  } catch {}
  try {
    session.out?.write(`event: exit\ndata: ${JSON.stringify(reason)}\n\n`)
    session.out?.end()
  } catch {}
}

// A pty-backed shell via `script`, so no native dependency is needed. Argument order
// differs between the BSD `script` on macOS (local dev) and util-linux on the server.
function spawnShell(): ChildProcessWithoutNullStreams {
  const env = { ...process.env, TERM: 'xterm-256color' }
  if (process.platform === 'darwin') {
    return spawn('script', ['-q', '/dev/null', process.env.SHELL || '/bin/bash'], { env }) as ChildProcessWithoutNullStreams
  }
  return spawn('script', ['-qfc', process.env.SHELL || '/bin/bash', '/dev/null'], { env }) as ChildProcessWithoutNullStreams
}

function emit(session: Session, chunk: Buffer) {
  const frame = `data: ${chunk.toString('base64')}\n\n`
  if (session.out) {
    session.out.write(frame)
  } else {
    session.pending.push(chunk)
    if (session.pending.length > 2_000) session.pending.shift()
  }
}

export function handleTerminal(request: IncomingMessage, response: ServerResponse, config: TerminalConfig) {
  const owner = config.userId(request)
  if (!owner) return reply(response, 401, { error: 'sign in first' })
  if (!config.isOwner(request)) return reply(response, 403, { error: 'owner access required' })

  const url = new URL(request.url ?? '/', 'http://localhost')
  const action = url.pathname.replace(/^\/api\/admin\/ops\/terminal\/?/, '')
  const method = request.method ?? 'GET'

  if (action === 'start' && method === 'POST') {
    for (const [id, session] of sessions) if (Date.now() - session.lastSeen > IDLE_MS) kill(id, 'idle timeout')
    if (sessions.size >= MAX_SESSIONS) return reply(response, 429, { error: 'too many open shells; close one first' })
    const id = randomUUID()
    const child = spawnShell()
    const session: Session = { id, owner, child, out: null, pending: [], lastSeen: Date.now(), timer: setTimeout(() => kill(id, 'idle timeout'), IDLE_MS) }
    session.timer.unref?.()
    sessions.set(id, session)
    child.stdout.on('data', (chunk: Buffer) => emit(session, chunk))
    child.stderr.on('data', (chunk: Buffer) => emit(session, chunk))
    child.on('exit', (code) => kill(id, `shell exited (${code ?? 0})`))
    recordServerLog({ level: 'warn', source: 'terminal', message: `Root shell opened by account ${owner}`, actorId: owner })
    return reply(response, 200, { id })
  }

  const id = url.searchParams.get('sid') ?? ''
  const session = sessions.get(id)
  if (!session || session.owner !== owner) return reply(response, 404, { error: 'no such shell session' })

  if (action === 'stream' && method === 'GET') {
    response.statusCode = 200
    response.setHeader('content-type', 'text/event-stream')
    response.setHeader('cache-control', 'no-store')
    response.setHeader('connection', 'keep-alive')
    response.write('retry: 2000\n\n')
    session.out = response
    for (const chunk of session.pending.splice(0)) response.write(`data: ${chunk.toString('base64')}\n\n`)
    touch(session)
    const ping = setInterval(() => response.write(': ping\n\n'), 25_000)
    ping.unref?.()
    request.on('close', () => {
      clearInterval(ping)
      if (session.out === response) session.out = null
    })
    return
  }

  if (action === 'input' && method === 'POST') {
    return void readJson(request).then((body) => {
      const data = typeof body.data === 'string' ? body.data : ''
      try {
        session.child.stdin.write(Buffer.from(data, 'base64'))
      } catch {}
      touch(session)
      reply(response, 200, { ok: true })
    })
  }

  if (action === 'stop' && method === 'POST') {
    kill(id, 'closed by operator')
    recordServerLog({ level: 'info', source: 'terminal', message: `Shell closed by account ${owner}`, actorId: owner })
    return reply(response, 200, { ok: true })
  }

  return reply(response, 404, { error: 'unknown terminal route' })
}
