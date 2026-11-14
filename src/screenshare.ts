// Screen-share → AI. Captures the user's entire screen with getDisplayMedia,
// opens a separate popup window (outside the site) that shows the live screen,
// and lets them ask a vision model questions about the current frame.

const POPUP_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screen share · abstract AI</title>
<style>
  :root { color-scheme: dark }
  * { box-sizing: border-box }
  body { margin: 0; font: 14px system-ui, -apple-system, 'Segoe UI', sans-serif; background: #0b0c0e; color: #e6e8ea; display: flex; flex-direction: column; height: 100vh }
  header { display: flex; align-items: center; gap: 8px; padding: 11px 14px; font-weight: 600; border-bottom: 1px solid #22262c }
  header .dot { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 0 0 rgba(239,68,68,.6); animation: pulse 1.6s infinite }
  @keyframes pulse { 70%,100% { box-shadow: 0 0 0 7px rgba(239,68,68,0) } }
  .stage { flex: 1; display: flex; min-height: 0 }
  .view { flex: 1; display: flex; align-items: center; justify-content: center; background: #000; min-width: 0 }
  video { max-width: 100%; max-height: 100% }
  .side { width: 340px; display: flex; flex-direction: column; border-left: 1px solid #22262c; min-height: 0 }
  .log { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px }
  .msg { max-width: 92%; padding: 9px 12px; border-radius: 13px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5 }
  .me { align-self: flex-end; background: #2a6cf0; color: #fff; border-bottom-right-radius: 5px }
  .ai { align-self: flex-start; background: #1b1f25; border: 1px solid #262b31; border-bottom-left-radius: 5px }
  form { display: flex; gap: 8px; padding: 12px; border-top: 1px solid #22262c }
  input { flex: 1; min-width: 0; padding: 10px 13px; border-radius: 10px; border: 1px solid #2a2f36; background: #14171b; color: #e6e8ea; font: inherit; outline: none }
  input:focus { border-color: #3a6cf0 }
  button { padding: 10px 16px; border: 0; border-radius: 10px; background: #2a6cf0; color: #fff; font: inherit; font-weight: 600; cursor: pointer }
  button:disabled { opacity: .5; cursor: default }
  @media (max-width: 720px) { .stage { flex-direction: column } .side { width: auto; border-left: 0; border-top: 1px solid #22262c; height: 50% } }
</style></head>
<body>
  <header><span class="dot"></span> Ask about your screen</header>
  <div class="stage">
    <div class="view"><video id="v" autoplay muted playsinline></video></div>
    <div class="side">
      <div class="log" id="log"><div class="msg ai">Ask me anything about what's on your screen.</div></div>
      <form id="f"><input id="q" placeholder="Ask about the screen…" autocomplete="off" spellcheck="false"><button id="send" type="submit">Ask</button></form>
    </div>
  </div>
</body></html>`

const MODEL = 'gpt-6-luna' // vision-capable default
const MAX_SIDE = 1280

export async function startScreenShare() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    alert('Screen sharing is not supported in this browser.')
    return
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 8 }, audio: false })
  } catch {
    return // the user cancelled or denied
  }

  const popup = window.open('', 'abstract-screenshare', 'width=900,height=680')
  if (!popup) {
    stream.getTracks().forEach((track) => track.stop())
    alert('Allow pop-ups for this site to use screen share.')
    return
  }
  popup.document.write(POPUP_HTML)
  popup.document.close()

  const doc = popup.document
  const video = doc.getElementById('v') as HTMLVideoElement
  const log = doc.getElementById('log') as HTMLDivElement
  const form = doc.getElementById('f') as HTMLFormElement
  const input = doc.getElementById('q') as HTMLInputElement
  const sendButton = doc.getElementById('send') as HTMLButtonElement

  video.srcObject = stream
  video.play().catch(() => {})

  const addMessage = (role: 'me' | 'ai', text: string) => {
    const node = doc.createElement('div')
    node.className = `msg ${role}`
    node.textContent = text
    log.appendChild(node)
    log.scrollTop = log.scrollHeight
    return node
  }

  let busy = false
  const ask = async () => {
    const question = input.value.trim()
    if (!question || busy) return
    input.value = ''
    addMessage('me', question)
    const answer = addMessage('ai', '…')
    busy = true
    sendButton.disabled = true
    try {
      const width = video.videoWidth || 1280
      const height = video.videoHeight || 720
      const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
      const canvas = doc.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/jpeg', 0.7)

      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODEL,
          stream: false,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: question },
                { type: 'image_url', image_url: { url: image } },
              ],
            },
          ],
        }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        answer.textContent =
          (data && (data.error?.message || data.error)) || `couldn't reach the ai (${response.status})`
        return
      }
      answer.textContent = data?.choices?.[0]?.message?.content || '(no answer)'
    } catch {
      answer.textContent = 'something went wrong — try again'
    } finally {
      busy = false
      sendButton.disabled = false
      log.scrollTop = log.scrollHeight
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void ask()
  })
  input.focus()

  const stop = () => stream.getTracks().forEach((track) => track.stop())
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    addMessage('ai', 'Screen sharing stopped.')
    input.disabled = true
    sendButton.disabled = true
  })
  popup.addEventListener('beforeunload', stop)
}
