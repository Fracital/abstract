import { useEffect, useState } from 'react'

type ShieldDomain = {
  domain: string
  blocked: boolean
  vendors: string[]
  hits: number
  custom: boolean
}

type ShieldVendor = {
  id: string
  name: string
  enabled: boolean
  asns: string[]
  uaCount: number
  hits: number
}

type ShieldHit = {
  at: number
  domain: string
  ip: string
  asn: string
  org: string
  ua: string
  reason: string
}

type ShieldSnapshot = {
  action: 'decoy' | '403' | '404'
  totalHits?: number
  domains: ShieldDomain[]
  vendors: ShieldVendor[]
  customAsns: string[]
  customIps: string[]
  customUas: string[]
  recentHits: ShieldHit[]
}

export function AdminShield() {
  const [data, setData] = useState<ShieldSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [expandedDomain, setExpandedDomain] = useState<string | null>(null)
  const [newDomain, setNewDomain] = useState('')
  const [asnsText, setAsnsText] = useState('')
  const [ipsText, setIpsText] = useState('')
  const [uasText, setUasText] = useState('')

  const syncInputs = (snap: ShieldSnapshot) => {
    setData(snap)
    setAsnsText(snap.customAsns.join('\n'))
    setIpsText(snap.customIps.join('\n'))
    setUasText(snap.customUas.join('\n'))
  }

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/admin/shield', { credentials: 'include' })
      const json = (await res.json()) as ShieldSnapshot & { error?: string }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      syncInputs(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load filter shield')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const post = async (url: string, body: Record<string, unknown>, msg?: string) => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as ShieldSnapshot & { error?: string }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      syncInputs(json)
      if (msg) {
        setNotice(msg)
        setTimeout(() => setNotice(''), 2500)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setSaving(false)
    }
  }

  const toggleDomain = (domain: string, blocked: boolean) => {
    void post('/api/admin/shield/domain', { domain, blocked }, `${domain}: ${blocked ? 'Blocking filter bots' : 'Unblocked'}`)
  }

  const toggleDomainVendor = (item: ShieldDomain, vendorId: string) => {
    const current = item.vendors ?? []
    const next = current.includes(vendorId)
      ? current.filter((id) => id !== vendorId)
      : [...current, vendorId]
    void post('/api/admin/shield/domain-vendors', { domain: item.domain, vendors: next }, `Updated filters for ${item.domain}`)
  }

  const resetDomainVendors = (domain: string) => {
    void post('/api/admin/shield/domain-vendors', { domain, vendors: [] }, `${domain}: using all enabled filters`)
  }

  const bulkToggle = (blocked: boolean) => {
    if (!data) return
    const domains = data.domains.map((d) => d.domain)
    void post('/api/admin/shield/domain', { domains, blocked }, blocked ? 'Blocking filter bots on all domains' : 'Unblocked all domains')
  }

  const addDomain = () => {
    const clean = newDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (!clean) return
    setNewDomain('')
    void post('/api/admin/shield/domain', { domain: clean, blocked: true }, `Added & enabled ${clean}`)
  }

  const saveRules = () => {
    const splitLines = (text: string) =>
      text
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    void post(
      '/api/admin/shield/rules',
      {
        customAsns: splitLines(asnsText),
        customIps: splitLines(ipsText),
        customUas: splitLines(uasText),
      },
      'Saved custom ASN / IP / UA rules',
    )
  }

  if (loading && !data) {
    return (
      <section className="settings__card">
        <h2 className="settings__card-header">Filter Shield</h2>
        <p className="admin__empty">Loading…</p>
      </section>
    )
  }

  const filteredDomains = (data?.domains ?? []).filter((d) =>
    !search.trim() ? true : d.domain.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const activeCount = (data?.domains ?? []).filter((d) => d.blocked).length
  const totalHits = data?.totalHits ?? (data?.domains ?? []).reduce((sum, d) => sum + d.hits, 0)

  return (
    <>
      {error && <p className="admin__error">{error}</p>}
      {notice && <div className="admin__toast">{notice}</div>}

      <section className="settings__card">
        <h2 className="settings__card-header">SVG Domains ({activeCount}/{data?.domains.length ?? 0} protected · {totalHits} blocked hits)</h2>
        <div className="admin__search-wrap">
          <input
            className="admin__search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter domains…"
            aria-label="Filter domains"
          />
          <select
            className="admin__filter"
            value={data?.action ?? 'decoy'}
            disabled={saving}
            onChange={(e) => void post('/api/admin/shield/rules', { action: e.target.value }, `Action set to ${e.target.value}`)}
            aria-label="Block response"
          >
            <option value="decoy">Serve Math Decoy</option>
            <option value="403">Return 403 Forbidden</option>
            <option value="404">Return 404 Not Found</option>
          </select>
          <button type="button" className="admin__chip" disabled={saving} onClick={() => bulkToggle(true)}>
            Block All
          </button>
          <button type="button" className="admin__chip" disabled={saving} onClick={() => bulkToggle(false)}>
            Unblock All
          </button>
          <button type="button" className="admin__chip" disabled={loading} onClick={() => void load()}>
            Refresh
          </button>
        </div>

        <div className="admin__search-wrap" style={{ marginTop: 8 }}>
          <input
            className="admin__search"
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addDomain()}
            placeholder="Add extra domain (e.g. example.org)"
            aria-label="Add extra domain"
          />
          <button type="button" className="admin__chip" disabled={saving || !newDomain.trim()} onClick={addDomain}>
            Add & Block
          </button>
        </div>

        <div className="admin__users" style={{ marginTop: 12 }}>
          {filteredDomains.map((item) => {
            const isExpanded = expandedDomain === item.domain
            const selectedNames = (item.vendors ?? [])
              .map((id) => data?.vendors.find((v) => v.id === id)?.name.split(' / ')[0] ?? id)
            return (
              <div
                key={item.domain}
                style={{
                  borderBottom: '1px solid rgba(255,255,255,0.06)',
                  padding: '10px 14px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <strong style={{ fontSize: 14 }}>{item.domain}</strong>
                    <span style={{ fontSize: 12, color: '#9398a0' }}>
                      {!item.blocked
                        ? 'Unblocked (normal traffic)'
                        : selectedNames.length > 0
                          ? `Blocking only: ${selectedNames.join(', ')}`
                          : 'Blocking all enabled web filters'}
                      {item.hits > 0 ? ` · ${item.hits} blocked` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="admin__chip"
                      onClick={() => setExpandedDomain(isExpanded ? null : item.domain)}
                    >
                      {selectedNames.length > 0 ? `Filters (${selectedNames.length})` : 'Pick Filters'}
                    </button>
                    <button
                      type="button"
                      className="admin__chip"
                      disabled={saving}
                      style={{
                        background: item.blocked ? 'rgba(239, 68, 68, 0.18)' : 'rgba(34, 197, 94, 0.14)',
                        borderColor: item.blocked ? 'rgba(239, 68, 68, 0.5)' : 'rgba(34, 197, 94, 0.4)',
                        color: item.blocked ? '#fca5a5' : '#86efac',
                      }}
                      onClick={() => toggleDomain(item.domain, !item.blocked)}
                    >
                      {item.blocked ? 'Blocked' : 'Unblocked'}
                    </button>
                  </div>
                </div>
                {isExpanded && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10, paddingTop: 10, borderTop: '1px dashed rgba(255,255,255,0.08)' }}>
                    <button
                      type="button"
                      className="admin__chip"
                      disabled={saving}
                      style={{
                        fontSize: 11.5,
                        background: !item.vendors?.length ? 'rgba(139, 92, 246, 0.25)' : 'transparent',
                        borderColor: !item.vendors?.length ? 'rgba(139, 92, 246, 0.6)' : 'rgba(255,255,255,0.12)',
                      }}
                      onClick={() => resetDomainVendors(item.domain)}
                    >
                      All Enabled
                    </button>
                    {(data?.vendors ?? []).map((v) => {
                      const active = item.vendors?.includes(v.id)
                      return (
                        <button
                          key={v.id}
                          type="button"
                          className="admin__chip"
                          disabled={saving}
                          style={{
                            fontSize: 11.5,
                            background: active ? 'rgba(239, 68, 68, 0.22)' : 'rgba(255,255,255,0.03)',
                            borderColor: active ? 'rgba(239, 68, 68, 0.6)' : 'rgba(255,255,255,0.12)',
                            color: active ? '#fca5a5' : '#cbd5e1',
                          }}
                          onClick={() => toggleDomainVendor(item, v.id)}
                        >
                          {v.name.split(' / ')[0]}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section className="settings__card">
        <h2 className="settings__card-header">Web Filter Vendors</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10, padding: '12px 16px' }}>
          {(data?.vendors ?? []).map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={saving}
              onClick={() => void post('/api/admin/shield/vendor', { id: v.id, enabled: !v.enabled }, `${v.name}: ${!v.enabled ? 'Enabled' : 'Disabled'}`)}
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 10,
                border: `1px solid ${v.enabled ? 'rgba(139, 92, 246, 0.55)' : 'rgba(255,255,255,0.08)'}`,
                background: v.enabled ? 'rgba(139, 92, 246, 0.14)' : 'rgba(255,255,255,0.02)',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: 13.5 }}>
                <span>{v.name}</span>
                <span style={{ fontSize: 11, color: v.enabled ? '#c4b5fd' : '#71717a' }}>{v.enabled ? 'ON' : 'OFF'}</span>
              </div>
              <div style={{ fontSize: 11.5, color: '#9398a0', marginTop: 4 }}>
                {v.asns.length ? v.asns.join(', ') : 'UA & Org match'} · {v.uaCount} UAs
                {v.hits > 0 ? ` · ${v.hits} hits` : ''}
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="settings__card">
        <h2 className="settings__card-header">Custom ASNs, IPs / CIDRs & User-Agents</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, padding: '12px 16px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: '#cbd5e1' }}>
            Custom ASNs (one per line, e.g. AS398101)
            <textarea
              rows={4}
              value={asnsText}
              onChange={(e) => setAsnsText(e.target.value)}
              placeholder="AS398101&#10;AS22405"
              style={{ background: 'rgba(0,0,0,0.3)', color: '#fff', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, padding: 8, fontFamily: 'monospace', fontSize: 12 }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: '#cbd5e1' }}>
            Custom IPs / CIDRs (one per line)
            <textarea
              rows={4}
              value={ipsText}
              onChange={(e) => setIpsText(e.target.value)}
              placeholder="198.51.100.12&#10;203.0.113.0/24"
              style={{ background: 'rgba(0,0,0,0.3)', color: '#fff', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, padding: 8, fontFamily: 'monospace', fontSize: 12 }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: '#cbd5e1' }}>
            Custom User-Agent substrings (one per line)
            <textarea
              rows={4}
              value={uasText}
              onChange={(e) => setUasText(e.target.value)}
              placeholder="securly&#10;goguardian"
              style={{ background: 'rgba(0,0,0,0.3)', color: '#fff', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8, padding: 8, fontFamily: 'monospace', fontSize: 12 }}
            />
          </label>
        </div>
        <div style={{ padding: '0 16px 14px', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="admin__send" disabled={saving} onClick={saveRules}>
            {saving ? 'Saving…' : 'Save Custom Rules'}
          </button>
        </div>
      </section>

      <section className="settings__card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16 }}>
          <h2 className="settings__card-header">Recent Blocked Bot Hits ({data?.recentHits.length ?? 0})</h2>
          {(data?.recentHits.length ?? 0) > 0 && (
            <button type="button" className="admin__chip" disabled={saving} onClick={() => void post('/api/admin/shield/clear-hits', {}, 'Cleared hit log')}>
              Clear
            </button>
          )}
        </div>
        {!data?.recentHits.length ? (
          <p className="admin__empty">No filter bots blocked yet.</p>
        ) : (
          <div className="admin__users">
            {data.recentHits.map((hit, idx) => (
              <div key={`${hit.at}-${idx}`} style={{ padding: '8px 16px', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong>{hit.domain}</strong>
                  <span style={{ color: '#fca5a5' }}>{hit.reason}</span>
                </div>
                <div style={{ color: '#9398a0', marginTop: 2 }}>
                  {hit.ip} {hit.asn ? `(${hit.asn})` : ''} · {new Date(hit.at).toLocaleTimeString()}
                </div>
                {hit.ua && <div style={{ color: '#64748b', fontSize: 11.5, marginTop: 2, wordBreak: 'break-all' }}>{hit.ua}</div>}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
