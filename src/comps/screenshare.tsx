import { useEffect, useRef, useState } from 'react'
import './screenshare.css'

type Turn = { role: 'user' | 'assistant'; text: string }

declare global {
  interface Window {
    Tesseract?: { recognize: (image: unknown, lang: string) => Promise<{ data: { text: string } }> }
  }
}

const TESSERACT_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'

let tesseractLoader: Promise<Window['Tesseract']> | null = null
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract)
  tesseractLoader ??= new Promise<Window['Tesseract']>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = TESSERACT_SRC
    script.async = true
    script.onload = () => resolve(window.Tesseract)
    script.onerror = () => {
      tesseractLoader = null
      reject(new Error('ocr-load-failed'))
    }
    document.head.appendChild(script)
  })
  return tesseractLoader
}

const errorOf = (data: unknown): string | null => {
  if (data && typeof data === 'object' && 'error' in data) {
    const error = (data as { error: unknown }).error
    if (typeof error === 'string') return error
  }
  return null
}

// Grab the current frame of the shared screen onto a downscaled canvas.
function captureFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
  const width = video.videoWidth
  const height = video.videoHeight
  if (!width || !height) return null
  const scale = Math.min(1, 1600 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function readScreen(canvas: HTMLCanvasElement): Promise<string> {
  const tesseract = await loadTesseract()
  if (!tesseract) return ''
  const { data } = await tesseract.recognize(canvas, 'eng')
  return (data?.text ?? '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000)
}

async function streamAnswer(model: string, messages: { role: string; content: string }[], onText: (text: string) => void) {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: true, messages }),
  })
  if (!response.ok) {
    throw new Error(errorOf(await response.json().catch(() => null)) ?? `the ai answered with ${response.status}`)
  }
  if (!response.headers.get('content-type')?.includes('event-stream') || !response.body) {
    const data = await response.json()
    const failure = errorOf(data)
    if (failure) throw new Error(failure)
    onText(data?.choices?.[0]?.message?.content ?? '')
    return
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let text = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const payload = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!payload || payload === '[DONE]') continue
      let chunk: { choices?: { delta?: { content?: string } }[]; error?: unknown }
      try {
        chunk = JSON.parse(payload)
      } catch {
        continue
      }
      const failure = errorOf(chunk)
      if (failure) throw new Error(failure)
      const delta = chunk?.choices?.[0]?.delta?.content
      if (typeof delta === 'string' && delta) {
        text += delta
        onText(text)
      }
    }
  }
}

function ScreenIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  )
}

export default function ScreenShare() {
  const [open, setOpen] = useState(false)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [model, setModel] = useState('standard')
  const videoRef = useRef<HTMLVideoElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Pick the server's default model once.
  useEffect(() => {
    fetch('/api/ai/models')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { default?: string } | null) => {
        if (data?.default) setModel(data.default)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (stream && videoRef.current) videoRef.current.srcObject = stream
  }, [stream])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [turns])

  const stopShare = () => {
    stream?.getTracks().forEach((track) => track.stop())
    setStream(null)
  }

  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream])

  const startShare = async () => {
    setError('')
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 8 }, audio: false })
      media.getVideoTracks()[0]?.addEventListener('ended', () => setStream(null))
      setStream(media)
    } catch (reason) {
      if ((reason as Error)?.name !== 'NotAllowedError') setError('could not start screen sharing')
    }
  }

  const close = () => {
    stopShare()
    setOpen(false)
  }

  const ask = async () => {
    const question = input.trim()
    if (!question || busy) return
    if (!stream || !videoRef.current) {
      setError('share your screen first')
      return
    }
    setError('')
    setInput('')
    const history: Turn[] = [...turns, { role: 'user', text: question }]
    setTurns([...history, { role: 'assistant', text: '' }])
    setBusy(true)
    try {
      let screenText = ''
      const frame = captureFrame(videoRef.current)
      if (frame) screenText = await readScreen(frame).catch(() => '')
      const prompt = screenText
        ? `I'm sharing my screen with you. Here is the text currently visible on it (read via OCR, so it may be imperfect):\n\n"""\n${screenText}\n"""\n\nUsing what's on my screen, answer: ${question}`
        : `I'm sharing my screen but its text couldn't be read. Answer as best you can: ${question}`
      const apiMessages = history.map((turn, index) => ({
        role: turn.role,
        content: index === history.length - 1 ? prompt : turn.text,
      }))
      await streamAnswer(model, apiMessages, (text) =>
        setTurns((current) => {
          const next = [...current]
          next[next.length - 1] = { role: 'assistant', text }
          return next
        }),
      )
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'something went wrong'
      setTurns((current) => {
        const next = [...current]
        next[next.length - 1] = { role: 'assistant', text: `Sorry — ${message}` }
        return next
      })
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" className="screenshare_fab" onClick={() => setOpen(true)} aria-label="Share your screen with the AI">
        <ScreenIcon />
      </button>
    )
  }

  return (
    <div className="screenshare" role="dialog" aria-label="Screen share" aria-modal="true">
      <div className="screenshare_backdrop" onClick={close} />
      <div className="screenshare_card">
        <header className="screenshare_top">
          <div className="screenshare_title">
            <ScreenIcon className="screenshare_title-icon" />
            Screen share
          </div>
          <button type="button" className="screenshare_x" onClick={close} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="screenshare_bar">
          <span className={`screenshare_status ${stream ? 'is-live' : ''}`}>
            {stream ? 'Sharing your screen' : 'Not sharing'}
          </span>
          {stream ? (
            <button type="button" className="screenshare_stop" onClick={stopShare}>
              ✕ Stop
            </button>
          ) : (
            <button type="button" className="screenshare_share" onClick={() => void startShare()}>
              Share screen
            </button>
          )}
        </div>

        {stream && (
          <div className="screenshare_preview">
            <video ref={videoRef} autoPlay muted playsInline />
          </div>
        )}

        <div className="screenshare_body" ref={scrollRef}>
          {turns.length === 0 ? (
            <div className="screenshare_empty">
              <div className="screenshare_spark">✦</div>
              Ask the AI a question
            </div>
          ) : (
            turns.map((turn, index) => (
              <div key={index} className={`screenshare_turn screenshare_turn--${turn.role}`}>
                {turn.text || (busy && index === turns.length - 1 ? '…' : '')}
              </div>
            ))
          )}
        </div>

        {error && <div className="screenshare_error">{error}</div>}

        <form
          className="screenshare_ask"
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
          }}
        >
          <input
            className="screenshare_input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Ask about this screen…"
            aria-label="Ask about this screen"
          />
          <button type="submit" className="screenshare_send" disabled={busy || !input.trim()} aria-label="Send">
            ↗
          </button>
        </form>
      </div>
    </div>
  )
}
