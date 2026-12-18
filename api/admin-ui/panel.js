const get = id => document.getElementById(id)
const form = document.querySelector('form')
const labels = Array.from(document.querySelectorAll('th'), th => th.textContent)
let token = ''
let pending
let timer

function lock() {
  pending?.abort()
  clearTimeout(timer)
  token = ''
  get('key').value = ''
  get('feed').hidden = get('lock').hidden = true
  get('gate').hidden = false
  document.querySelector('tbody').replaceChildren()
  get('summary').textContent = get('status').textContent = ''
}

async function refresh() {
  if (pending || !token) return
  const controller = new AbortController()
  pending = controller
  clearTimeout(timer)
  get('refresh').disabled = true
  try {
    const response = await fetch('/alerts', { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store', redirect: 'error' })
    if (response.status === 401) { lock(); get('status').textContent = 'The admin token was rejected.'; return }
    if (!response.ok) throw new Error(response.status === 429 ? 'Too many requests. Try again in a minute.' :
      response.status === 503 ? 'Admin access needs a token configured on the server.' : 'Could not load alerts.')
    const data = await response.json()
    get('gate').hidden = true
    get('feed').hidden = get('lock').hidden = false
    get('status').textContent = ''
    get('summary').textContent = (data.enabled ? 'Firewall active' : 'Firewall disabled') + ' · Updated ' + new Date().toLocaleTimeString()
    const rows = data.alerts.map(alert => {
      const tr = document.createElement('tr')
      const values = [new Date(alert.time).toLocaleString(), alert.action, alert.reason, alert.area, alert.source, alert.hits]
      values.forEach((value, index) => {
        const td = tr.insertCell()
        td.dataset.label = labels[index]
        td.textContent = String(value)
      })
      return tr
    })
    document.querySelector('tbody').replaceChildren(...rows)
    get('empty').hidden = rows.length > 0
  } catch (error) {
    if (!controller.signal.aborted) get('status').textContent = error.message
  } finally {
    pending = undefined
    get('refresh').disabled = false
    if (token && !get('feed').hidden && !document.hidden) timer = setTimeout(refresh, 15000)
  }
}

form.addEventListener('submit', event => {
  event.preventDefault()
  if (pending) return
  token = get('key').value
  get('key').value = ''
  void refresh()
})
get('refresh').onclick = refresh
get('lock').onclick = lock
window.addEventListener('pagehide', lock)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer)
  else if (token && !get('feed').hidden) void refresh()
})
