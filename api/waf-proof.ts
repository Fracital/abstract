import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import { memoryStore } from './abhi/store.js'
import { clientIp } from './waf-client.ts'

const used = memoryStore({ maxKeys: 32_768 })
export const count = 4
export const bits = 8
export const passSeconds = 6 * 3600
const challengeMs = 5 * 60_000
let secret: Buffer
let activeVerifications = 0

function key() {
  if (secret) return secret
  if (process.env.WAF_SECRET) return secret = Buffer.from(process.env.WAF_SECRET)
  const dir = process.env.WAF_STATE_DIR || '.waf'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, 'secret')
  if (!existsSync(file)) {
    try { writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }) }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err }
  }
  secret = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex')
  if (secret.length !== 32) throw new Error('Invalid WAF signing key')
  return secret
}

function sign(req: IncomingMessage, purpose: string, value: string) {
  return createHmac('sha256', key()).update(JSON.stringify([purpose, value, clientIp(req), req.headers['user-agent'] || ''])).digest('base64url')
}

function issue(req: IncomingMessage, purpose: string, ttl: number) {
  const value = (Date.now() + ttl) + '.' + randomBytes(16).toString('hex')
  return value + '.' + sign(req, purpose, value)
}

function valid(req: IncomingMessage, purpose: string, token: unknown): token is string {
  if (typeof token !== 'string' || !/^\d{13}\.[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(token)) return false
  const [expires, id, mac] = token.split('.')
  return Number(expires) > Date.now() && timingSafeEqual(Buffer.from(mac), Buffer.from(sign(req, purpose, expires + '.' + id)))
}

export const seedFor = (req: IncomingMessage) => issue(req, 'seed', challengeMs)
export const passFor = (req: IncomingMessage) => issue(req, 'pass', passSeconds * 1000)
export const hasPass = (req: IncomingMessage) => valid(req, 'pass', /(?:^|;\s*)abs_clr=([^;]+)/.exec(req.headers.cookie || '')?.[1])

export async function verifyProof(req: IncomingMessage, seed: unknown, answers: unknown) {
  if (!valid(req, 'seed', seed) || !Array.isArray(answers) || answers.length !== count ||
      !answers.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff)) return false
  if (activeVerifications >= 8) return 'busy'
  activeVerifications++
  try {
    if (!await used.add(seed, challengeMs)) return false
    const salt = Buffer.from(seed)
    for (const [index, answer] of answers.entries()) {
      // Abhi encodes the puzzle number in one byte and the nonce as little-endian uint32.
      const input = Buffer.alloc(salt.length + 5)
      salt.copy(input)
      input[salt.length] = index
      input.writeUInt32LE(answer, salt.length + 1)
      const hash = await new Promise<Buffer>((resolve, reject) => scrypt(input, salt, 32, { N: 1024, r: 1, p: 1 },
        (error, result) => error ? reject(error) : resolve(result)))
      if (Math.clz32(hash.readUInt32BE()) < bits) return false
    }
    return true
  } finally { activeVerifications-- }
}
