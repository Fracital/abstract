/**
 * Lightweight, privacy-preserving hardware fingerprint (SHA-256) used for
 * per-device abuse/rate limits instead of IP limits (safe on shared school NAT).
 * Combines GPU WebGL renderer, Canvas 2D subpixel hash, AudioContext hardware,
 * CPU/RAM/screen geometry, and timezone.
 */

let cachedId: string | null = null

function webglSignal(): string {
  try {
    const canvas = document.createElement('canvas')
    const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null
    if (!gl) return 'no-webgl'
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const vendor = ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? '') : ''
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : ''
    return `${vendor}|${renderer}|${gl.getParameter(gl.MAX_TEXTURE_SIZE)}`
  } catch {
    return 'webgl-err'
  }
}

function canvasSignal(): string {
  try {
    const c = document.createElement('canvas')
    c.width = 180
    c.height = 36
    const ctx = c.getContext('2d')
    if (!ctx) return 'no-2d'
    ctx.textBaseline = 'top'
    ctx.font = '14px sans-serif'
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(0, 0, 180, 36)
    ctx.fillStyle = '#38bdf8'
    ctx.fillText('abstract-hw-fp-v1', 4, 8)
    return c.toDataURL().slice(-64)
  } catch {
    return '2d-err'
  }
}

function audioSignal(): string {
  try {
    const Ctx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return 'no-audio'
    const ctx = new Ctx()
    const sig = `${ctx.sampleRate}|${ctx.destination.maxChannelCount}`
    void ctx.close().catch(() => {})
    return sig
  } catch {
    return 'audio-err'
  }
}

export async function getDeviceFingerprint(): Promise<string> {
  if (cachedId) return cachedId
  if (typeof window === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
    return 'fallback-device-0000000000000000'
  }
  const nav = navigator as Navigator & { deviceMemory?: number }
  const raw = [
    webglSignal(),
    canvasSignal(),
    audioSignal(),
    `${navigator.hardwareConcurrency ?? 0}`,
    `${nav.deviceMemory ?? 0}`,
    `${screen.width}x${screen.height}x${screen.colorDepth}@${window.devicePixelRatio || 1}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    navigator.platform || '',
  ].join('||')

  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  const hex = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32)
  cachedId = hex
  return hex
}
