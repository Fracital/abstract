const $ = (s) => document.querySelector(s)
const $$ = (s) => [...document.querySelectorAll(s)]

let token = ''
let latest = null
let activeFilter = 'All'
let autoTimer = null

function fmtUptime(sec) {
  if (!sec || sec < 60) return `${sec || 0}s`
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m ${sec % 60}s`
}

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = String(text)
  return n
}

function renderFilterBar(item) {
  const row = el('div', 'fbar')
  const top = el('div', 'fbar__top')
  const name = el('div', 'fbar__name')
  name.append(el('span', '', item.name), el('span', 'fbar__vendor', item.vendor))
  const count = el('div', 'fbar__count')
  count.append(el('strong', '', item.users), document.createTextNode(` users (${item.percent}%)`))
  top.append(name, count)

  const track = el('div', 'fbar__track')
  const fill = el('div', 'fbar__fill')
  fill.style.width = `${Math.min(100, item.percent)}%`
  track.append(fill)

  row.append(top, track)
  return row
}

function renderFilters() {
  const f = latest?.filters
  if (!f) return
  $('#flt-total').textContent = f.totalScans
  $('#flt-with').textContent = f.filteredUsers
  $('#flt-none').textContent = f.unfilteredUsers
  $('#flt-students').textContent = f.roles?.studentsTotal ?? 0
  $('#flt-teachers').textContent = f.roles?.teachersTotal ?? 0
  $('#flt-catalog').textContent = f.catalogSize

  const q = ($('#filter-search').value || '').trim().toLowerCase()
  const nonZero = $('#filter-nonzero').checked
  const list = f.items.filter((item) => {
    if (nonZero && item.users === 0) return false
    if (!q) return true
    return item.name.toLowerCase().includes(q) || item.vendor.toLowerCase().includes(q) || item.slug.includes(q)
  })

  const box = $('#filters-list')
  box.replaceChildren()
  if (!list.length) {
    box.append(el('p', 'muted', 'No matching filters.'))
  } else {
    list.forEach((item) => box.append(renderFilterBar(item)))
  }

  const ovBox = $('#ov-top-filters')
  ovBox.replaceChildren()
  f.items.slice(0, 6).forEach((item) => ovBox.append(renderFilterBar(item)))
}

function renderAlerts() {
  const alerts = latest?.alerts || []
  const q = ($('#search').value || '').trim().toLowerCase()
  let total = 0, blocked = 0, limited = 0, denied = 0
  for (const a of alerts) {
    const c = a.count || 1
    total += c
    if (a.action === 'Blocked') blocked += c
    else if (a.action === 'Rate limited') limited += c
    else if (a.action === 'Access denied') denied += c
  }

  $('#stat-total').textContent = total
  $('#stat-blocked').textContent = blocked
  $('#stat-limited').textContent = limited
  $('#stat-denied').textContent = denied
  $('#stat-ranges').textContent = (latest?.ranges || 0).toLocaleString()
  $('#ov-alerts').textContent = total
  $('#ov-ranges').textContent = (latest?.ranges || 0).toLocaleString()

  const rows = alerts.filter((a) => {
    if (activeFilter !== 'All' && a.action !== activeFilter) return false
    if (!q) return true
    return `${a.action} ${a.reason} ${a.area} ${a.source}`.toLowerCase().includes(q)
  })

  const tbody = $('#alerts-body')
  tbody.replaceChildren()
  $('#empty').hidden = rows.length > 0
  for (const a of rows) {
    const tr = document.createElement('tr')
    tr.append(
      el('td', '', new Date(a.at).toLocaleTimeString()),
      el('td', '', a.action),
      el('td', '', a.reason),
      el('td', '', a.area),
      el('td', '', a.source),
      el('td', '', a.count),
    )
    tbody.append(tr)
  }
}

function renderActivity() {
  const rows = latest?.activity || []
  const desk = latest?.desk || { activeSessions: 0, lockedDevices: 0 }
  $('#act-total').textContent = rows.length
  $('#act-desk').textContent = desk.activeSessions ?? 0
  $('#act-locked').textContent = desk.lockedDevices ?? 0

  const q = ($('#activity-search')?.value || '').trim().toLowerCase()
  const filtered = q
    ? rows.filter((r) => `${r.category} ${r.event} ${r.detail} ${r.actor}`.toLowerCase().includes(q))
    : rows

  const tbody = $('#activity-body')
  if (!tbody) return
  tbody.replaceChildren()
  const empty = $('#activity-empty')
  if (empty) empty.hidden = filtered.length > 0
  for (const r of filtered) {
    const tr = document.createElement('tr')
    tr.append(
      el('td', '', new Date(r.at).toLocaleTimeString()),
      el('td', '', r.category.toUpperCase()),
      el('td', '', r.event),
      el('td', '', r.detail),
      el('td', '', r.actor),
    )
    tbody.append(tr)
  }
}

async function sendAdminAction(payload) {
  if (!token) return
  const res = await fetch('/admin-action', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  })
  if (res.ok) {
    const data = await res.json()
    if (latest && data.chatMod) {
      latest.chatMod = data.chatMod
      renderUsersChat()
    }
    $('#refresh')?.click()
  }
}

function renderUsersChat() {
  const cm = latest?.chatMod
  if (!cm) return
  $('#uc-status').textContent = cm.chatLocked ? 'Locked' : 'Open'
  $('#uc-slowmode').textContent = cm.slowmodeSec ? `${cm.slowmodeSec}s` : 'Off'
  $('#uc-muted-count').textContent = cm.muted.length
  $('#uc-banned-count').textContent = cm.banned.length
  const lockBtn = $('#uc-lock-btn')
  if (lockBtn) lockBtn.textContent = cm.chatLocked ? 'Unlock Chat' : 'Lock Chat'
  const slowSel = $('#uc-slowmode-select')
  if (slowSel) slowSel.value = String(cm.slowmodeSec || 0)

  const rows = [
    ...cm.banned.map((x) => ({ ...x, kind: 'Banned', unaction: 'unban_user' })),
    ...cm.muted.map((x) => ({ ...x, kind: 'Muted', unaction: 'unmute_user' })),
  ].sort((a, b) => b.at - a.at)

  const tbody = $('#uc-mod-body')
  if (!tbody) return
  tbody.replaceChildren()
  const empty = $('#uc-mod-empty')
  if (empty) empty.hidden = rows.length > 0
  for (const r of rows) {
    const tr = document.createElement('tr')
    const btn = el('button', 'pill-btn', r.kind === 'Banned' ? 'Unban' : 'Unmute')
    btn.type = 'button'
    btn.addEventListener('click', () => void sendAdminAction({ action: r.unaction, target: r.target }))
    const tdAct = document.createElement('td')
    tdAct.append(btn)
    tr.append(
      el('td', '', r.kind),
      el('td', '', r.target),
      el('td', '', r.reason),
      el('td', '', new Date(r.at).toLocaleTimeString()),
      tdAct,
    )
    tbody.append(tr)
  }
}

let ucBound = false
function bindUsersChat() {
  if (ucBound) return
  ucBound = true
  $('#uc-lock-btn')?.addEventListener('click', () => void sendAdminAction({ action: 'toggle_chat_lock' }))
  $('#uc-slowmode-btn')?.addEventListener('click', () => {
    const sec = Number($('#uc-slowmode-select')?.value || 0)
    void sendAdminAction({ action: 'set_slowmode', seconds: sec })
  })
  $('#uc-broadcast-btn')?.addEventListener('click', () => {
    const input = $('#uc-broadcast-input')
    if (!input?.value.trim()) return
    void sendAdminAction({ action: 'broadcast', text: input.value.trim() })
    input.value = ''
  })
  $('#uc-mute-btn')?.addEventListener('click', () => {
    const target = $('#uc-target')?.value.trim()
    const reason = $('#uc-reason')?.value.trim()
    if (!target) return
    void sendAdminAction({ action: 'mute_user', target, reason })
    $('#uc-target').value = ''
    $('#uc-reason').value = ''
  })
  $('#uc-ban-btn')?.addEventListener('click', () => {
    const target = $('#uc-target')?.value.trim()
    const reason = $('#uc-reason')?.value.trim()
    if (!target) return
    void sendAdminAction({ action: 'ban_user', target, reason })
    $('#uc-target').value = ''
    $('#uc-reason').value = ''
  })
}

function renderSystem() {
  bindUsersChat()
  renderUsersChat()
  renderActivity()
  const sys = latest?.system
  const f = latest?.filters
  if (f) {
    $('#ov-scans').textContent = f.totalScans
    $('#ov-filtered').textContent = f.filteredUsers
    $('#ov-cros').textContent = f.chromeOsUsers
  }
  const badge = $('#ov-waf-badge')
  badge.textContent = latest?.enabled ? 'Active' : 'Disabled'
  badge.className = latest?.enabled ? 'badge' : 'badge badge--off'
  $('#ov-feed-summary').textContent = `${(latest?.ranges || 0).toLocaleString()} IP ranges loaded across ${(latest?.feeds || []).length} threat feeds.`
  const pills = $('#ov-feed-pills')
  pills.replaceChildren()
  ;(latest?.feeds || []).forEach((name) => pills.append(el('span', 'feed-pill', name)))

  if (!sys) return
  $('#ov-rss').textContent = `${sys.rssMb} MB`
  $('#sys-uptime').textContent = fmtUptime(sys.uptimeSec)
  $('#sys-rss').textContent = `${sys.rssMb} MB`
  $('#sys-heap').textContent = `${sys.heapUsedMb} / ${sys.heapTotalMb} MB`
  $('#sys-ext').textContent = `${sys.externalMb} MB`
  $('#sys-runtime').textContent = `${sys.nodeVersion} (${sys.platform})`

  const kv = $('#sys-native')
  kv.replaceChildren()
  const entries = Object.entries(sys.native || {})
  if (!entries.length) {
    kv.append(el('p', 'muted', 'Native /proc diagnostics unavailable on this platform.'))
  } else {
    for (const [k, v] of entries) {
      const box = el('div', 'kv')
      box.append(el('span', '', k), el('strong', '', v))
      kv.append(box)
    }
  }
}

function switchTab(id) {
  $$('.tab').forEach((b) => {
    const on = b.dataset.tab === id
    b.classList.toggle('tab--on', on)
    b.setAttribute('aria-selected', String(on))
  })
  $$('.panel').forEach((p) => {
    p.hidden = p.dataset.panel !== id
  })
}

async function load() {
  $('#status').textContent = ''
  try {
    const res = await fetch('/alerts', { headers: { Authorization: `Bearer ${token}` } })
    if (res.status === 401) {
      token = ''
      $('#gate').hidden = false
      $('#workspace').hidden = true
      $('#lock').hidden = true
      $('#refresh').hidden = true
      $('#autorefresh').hidden = true
      $('#status').textContent = 'Invalid admin token.'
      return
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    latest = await res.json()
    $('#gate').hidden = true
    $('#workspace').hidden = false
    $('#lock').hidden = false
    $('#refresh').hidden = false
    $('#autorefresh').hidden = false
    $('#summary').textContent = `Updated ${new Date().toLocaleTimeString()}`
    renderSystem()
    renderFilters()
    renderAlerts()
  } catch (err) {
    $('#status').textContent = `Could not load admin data: ${err.message}`
  }
}

$('#auth-form').addEventListener('submit', (e) => {
  e.preventDefault()
  token = $('#key').value.trim()
  if (token) void load()
})

$('#lock').addEventListener('click', () => {
  token = ''
  latest = null
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null }
  $('#key').value = ''
  $('#gate').hidden = false
  $('#workspace').hidden = true
  $('#lock').hidden = true
  $('#refresh').hidden = true
  $('#autorefresh').hidden = true
})

$('#refresh').addEventListener('click', () => token && void load())
$('#autorefresh').addEventListener('click', (e) => {
  const btn = e.currentTarget
  if (autoTimer) {
    clearInterval(autoTimer)
    autoTimer = null
    btn.setAttribute('aria-pressed', 'false')
    btn.textContent = 'Auto-refresh: Off'
  } else {
    autoTimer = setInterval(() => token && void load(), 5000)
    btn.setAttribute('aria-pressed', 'true')
    btn.textContent = 'Auto-refresh: 5s'
  }
})

$$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)))
$$('[data-jump]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.jump)))
$$('.chip').forEach((c) => c.addEventListener('click', () => {
  activeFilter = c.dataset.filter
  $$('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === c)))
  renderAlerts()
}))
$('#search').addEventListener('input', renderAlerts)
$('#filter-search').addEventListener('input', renderFilters)
$('#filter-nonzero').addEventListener('change', renderFilters)
