import {
  PROFILE_BADGES,
  PROFILE_BANNERS,
  updateV3Settings,
  type LocalAccount,
  type ProfileStatus,
} from '../store/settings'

const STATUS_OPTIONS: readonly { value: ProfileStatus; label: string; color: string }[] = [
  { value: 'online', label: 'Online', color: '#22c55e' },
  { value: 'idle', label: 'Idle', color: '#f59e0b' },
  { value: 'dnd', label: 'Do Not Disturb', color: '#ef4444' },
  { value: 'invisible', label: 'Invisible', color: '#71717a' },
]

export function ProfileCustomization({ account }: { account: LocalAccount }) {
  const activeBanner =
    PROFILE_BANNERS.find((b) => b.id === account.bannerGradient)?.css ?? PROFILE_BANNERS[0].css
  const activeStatus = STATUS_OPTIONS.find((s) => s.value === (account.status ?? 'online')) ?? STATUS_OPTIONS[0]
  const badges = account.badges ?? []

  function patch(next: Partial<LocalAccount>) {
    updateV3Settings({ account: { ...account, ...next } })
  }

  function toggleBadge(id: string) {
    const next = badges.includes(id) ? badges.filter((b) => b !== id) : [...badges, id].slice(0, 4)
    patch({ badges: next })
  }

  return (
    <>
      <div className="sm-card sm-card--span2" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          style={{
            height: 76,
            background: account.bannerUrl?.trim()
              ? `center/cover url(${account.bannerUrl.trim()})`
              : activeBanner,
          }}
        />
        <div style={{ padding: '0 16px 16px', marginTop: -24 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
            <div style={{ position: 'relative' }}>
              <div
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: '50%',
                  border: '3px solid var(--surface, #111114)',
                  background: account.avatarUrl?.trim()
                    ? `center/cover url(${account.avatarUrl.trim()})`
                    : 'var(--accent, #f4f4f5)',
                  color: '#0a0a0b',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 600,
                  fontSize: 18,
                }}
              >
                {!account.avatarUrl?.trim() && (account.displayName || account.username).slice(0, 1).toUpperCase()}
              </div>
              <span
                title={activeStatus.label}
                style={{
                  position: 'absolute',
                  right: 1,
                  bottom: 1,
                  width: 13,
                  height: 13,
                  borderRadius: '50%',
                  background: activeStatus.color,
                  border: '2px solid var(--surface, #111114)',
                }}
              />
            </div>
            <div style={{ paddingBottom: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15 }}>{account.displayName || account.username}</strong>
                {account.pronouns && <span style={{ fontSize: 11, opacity: 0.65 }}>{account.pronouns}</span>}
              </div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>
                @{account.username}
                {account.statusText ? ` · ${account.statusText}` : ''}
              </div>
            </div>
          </div>

          {badges.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {badges.map((id) => {
                const b = PROFILE_BADGES.find((x) => x.id === id)
                if (!b) return null
                return (
                  <span
                    key={id}
                    style={{
                      fontSize: 11,
                      padding: '2px 8px',
                      borderRadius: 999,
                      border: '1px solid rgba(255,255,255,0.14)',
                      background: 'rgba(255,255,255,0.06)',
                    }}
                  >
                    {b.icon} {b.label}
                  </span>
                )
              })}
            </div>
          )}
          {account.bio && <p style={{ margin: '8px 0 0', fontSize: 12.5, opacity: 0.8 }}>{account.bio}</p>}
        </div>
      </div>

      <div className="sm-card sm-card--span2">
        <span className="sm-card__title">Profile banner</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {PROFILE_BANNERS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => patch({ bannerGradient: b.id, bannerUrl: '' })}
              style={{
                width: 48,
                height: 28,
                borderRadius: 8,
                background: b.css,
                border: account.bannerGradient === b.id ? '2px solid var(--accent, #fff)' : '1px solid rgba(255,255,255,0.16)',
                cursor: 'pointer',
              }}
              title={b.label}
              aria-label={`Banner ${b.label}`}
            />
          ))}
        </div>
        <input
          className="sm-field"
          style={{ marginTop: 10 }}
          placeholder="Or custom banner image URL (https://...)"
          value={account.bannerUrl ?? ''}
          onChange={(e) => patch({ bannerUrl: e.target.value })}
        />
      </div>

      <div className="sm-card">
        <span className="sm-card__title">Presence status</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {STATUS_OPTIONS.map((st) => (
            <button
              key={st.value}
              type="button"
              className={`sm-pill-btn ${(account.status ?? 'online') === st.value ? 'sm-pill-btn--accent' : ''}`}
              onClick={() => patch({ status: st.value })}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      <label className="sm-card">
        <span className="sm-card__title">Custom status text</span>
        <input
          className="sm-field"
          maxLength={64}
          placeholder="Listening to music..."
          value={account.statusText ?? ''}
          onChange={(e) => patch({ statusText: e.target.value })}
        />
      </label>

      <div className="sm-card sm-card--span2">
        <span className="sm-card__title">Profile badges (up to 4)</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {PROFILE_BADGES.map((b) => {
            const on = badges.includes(b.id)
            return (
              <button
                key={b.id}
                type="button"
                className={`sm-pill-btn ${on ? 'sm-pill-btn--accent' : ''}`}
                onClick={() => toggleBadge(b.id)}
              >
                {b.icon} {b.label}
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
