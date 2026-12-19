const get = id => document.getElementById(id)
const form = document.querySelector('form')
const labels = Array.from(document.querySelectorAll('th'), th => th.textContent)
const chips = Array.from(document.querySelectorAll('.chip'))
let token = ''
let allAlerts = []
let activeFilter = 'All'
let searchTerm = ''
let pending
let timer

function actionClass(action) {
  if (action === 'Blocked') return 'badge badge--blocked'
  if (action === 'Rate limited') return 'badge badge--limited'
  if (action === 'Access denied') return 'badge badge--denied'
  return 'badge'
}

function renderStats(ranges) {
  let total = 0, blocked = 0, limited = 0, denied = 0
  for (const a of allAlerts) {
    const hits = Number(a.hits) || 1
    total += hits
    if (a.action === 'Blocked') blocked += hits
    else if (a.action === 'Rate limited') limited += hits
    else if (a.action === 'Access denied') denied += hits
  }
  get('stat-total').textContent = total.toLocaleString()
  get('stat-blocked').textContent = blocked.toLocaleString()
  get('stat-limited').textContent = limited.toLocaleString()
  get('stat-denied').textContent = denied.toLocaleString()
  if (typeof ranges === 'number') get('stat-ranges').textContent = ranges.toLocaleString()
}

function renderRows() {
  const q = searchTerm.trim().toLowerCase()
  const shown = allAlerts.filter(a => {
    if (activeFilter !== 'All' && a.action !== activeFilter) return false
    if (!q) return true
    return [a.action, a.reason, a.area, a.source].some(v => String(v || '').toLowerCase().includes(q))
  })
  const rows = shown.map(alert => {
    const tr = document.createElement('tr')
    const values = [new Date(alert.time).toLocaleString(), alert.action, alert.reason, alert.area, alert.source, alert.hits]
    values.forEach((value, index) => {
      const td = tr.insertCell()
      td.dataset.label = labels[index]
      if (index === 0) td.className = 'time'
      else if (index === 1) {
        const badge = document.createElement('span')
        badge.className = actionClass(value)
        badge.textContent = String(value)
        td.appendChild(badge)
        return
      } else if (index === 4) td.className = 'source'
      td.textContent = String(value)
    })
    return tr
  })
  document.querySelector('tbody').replaceChildren(...rows)
  get('empty').hidden = rows.length > 0
}

function lock() {
  pending?.abort()
  clearTimeout(timer)
  token = ''
  allAlerts = []
  get('key').value = ''
  get('search').value = ''
  searchTerm = ''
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
    const response = await fetch('/alerts', {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    })
    if (response.status === 401) {
      lock()
      get('status').textContent = 'The admin token was rejected.'
      return
    }
    if (!response.ok) {
      throw new Error(
        response.status === 429
          ? 'Too many requests. Try again in a minute.'
          : response.status === 503
            ? 'Admin access needs a token configured on the server.'
            : 'Could not load alerts.',
      )
    }
    const data = await response.json()
    allAlerts = Array.isArray(data.alerts) ? data.alerts : []
    get('gate').hidden = true
    get('feed').hidden = get('lock').hidden = false
    get('status').textContent = ''
    const feedCount = Array.isArray(data.sources) ? data.sources.length : 0
    get('summary').textContent =
      (data.enabled ? 'Firewall active' : 'Firewall disabled') +
      (feedCount ? ' · ' + feedCount + ' feeds' : '') +
      ' · Updated ' + new Date().toLocaleTimeString()
    renderStats(data.ranges)
    renderRows()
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
chips.forEach(chip => {
  chip.addEventListener('click', () => {
    activeFilter = chip.dataset.filter || 'All'
    chips.forEach(c => c.setAttribute('aria-pressed', String(c === chip)))
    renderRows()
  })
})
get('search').addEventListener('input', event => {
  searchTerm = event.target.value
  renderRows()
})
get('refresh').onclick = refresh
get('lock').onclick = lock
window.addEventListener('pagehide', lock)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer)
  else if (token && !get('feed').hidden) void refresh()
})
