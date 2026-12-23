import {
  AlertTriangle,
  Check,
  ExternalLink,
  EyeOff,
  Heart,
  Palette,
  Radio,
  SlidersHorizontal,
  Shield,
  User,
  ArrowLeft,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import {
  ACCENTS,
  CLOAK_PRESETS,
  exportV3Settings,
  FONTS,
  importV3Settings,
  resetV3Settings,
  updateV3Settings,
  useV3Settings,
  type AccentId,
  type DynamoCodec,
  type DynamoTransport,
  type FontId,
  type LaunchMode,
  type ProxyEngine,
  type SearchEngine,
  type TabCloak,
  type UiScale,
  type WidgetMode,
} from '../store/settings'
import { ChatAccountForm } from './chat/ChatLogin'
import { ProfileCustomization } from './ProfileCustomization'
import { Dropdown } from './Dropdown'
import './SettingsPage.css'

export type SettingsTab = 'account' | 'general' | 'appearance' | 'cloaking' | 'panic' | 'proxy' | 'security' | 'credits'

const TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'account', label: 'Account', icon: <User size={14} /> },
  { id: 'general', label: 'General', icon: <SlidersHorizontal size={14} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={14} /> },
  { id: 'cloaking', label: 'Cloaking', icon: <EyeOff size={14} /> },
  { id: 'panic', label: 'Panic', icon: <AlertTriangle size={14} /> },
  { id: 'proxy', label: 'Proxy', icon: <Radio size={14} /> },
  { id: 'security', label: 'Security', icon: <Shield size={14} /> },
  { id: 'credits', label: 'Credits', icon: <Heart size={14} /> },
]

function ToggleTile({
  title,
  desc,
  on,
  onChange,
}: {
  title: string
  desc: string
  on: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`sm-card sm-card--toggle ${on ? 'sm-card--on' : ''}`}
      onClick={() => onChange(!on)}
    >
      <div className="sm-card__text">
        <span className="sm-card__title">{title}</span>
        <span className="sm-card__desc">{desc}</span>
      </div>
      <span className={`sm-pill-switch ${on ? 'sm-pill-switch--on' : ''}`} aria-hidden="true">
        <span className="sm-pill-switch__knob">{on && <Check size={10} strokeWidth={3} />}</span>
      </span>
    </button>
  )
}

export function SettingsPage({
  initialTab,
  onClose,
}: {
  initialTab: SettingsTab
  onClose: () => void
}) {
  const s = useV3Settings()
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [username, setUsername] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [recordingPanic, setRecordingPanic] = useState(false)

  useEffect(() => setTab(initialTab), [initialTab])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (recordingPanic) {
        e.preventDefault()
        if (e.key === 'Escape') {
          setRecordingPanic(false)
          return
        }
        updateV3Settings({ panicKey: e.key })
        setRecordingPanic(false)
        return
      }
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, recordingPanic])

  const createProfile = (e: FormEvent) => {
    e.preventDefault()
    const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
    if (!/[a-z0-9]/.test(clean)) {
      setStatusMsg('Enter a username with at least one letter or number.')
      return
    }
    updateV3Settings({
      account: { username: clean, displayName: username.trim(), bio: '', avatarUrl: '' },
    })
    setStatusMsg('')
    setUsername('')
  }

  const launchAboutBlank = () => {
    const win = window.open('about:blank', '_blank')
    if (!win) return
    const doc = win.document
    doc.title = s.cloakTitle.trim() || 'about:blank'
    doc.body.style.margin = '0'
    doc.body.style.background = '#0a0a0b'
    doc.body.style.overflow = 'hidden'
    const iframe = doc.createElement('iframe')
    iframe.src = window.location.origin
    iframe.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:none'
    iframe.allow = 'fullscreen; autoplay; clipboard-read; clipboard-write; gamepad'
    doc.body.appendChild(iframe)
    window.location.replace(s.panicUrl || 'https://www.google.com')
  }

  return (
    <div className="sp">
      <div className="sp__main">
        <header className="sp__head">
          <button type="button" className="sp__back" onClick={onClose} aria-label="Close settings">
            <ArrowLeft size={16} />
          </button>
          <h1>{TABS.find((t) => t.id === tab)?.label}</h1>
        </header>
        {/* Scrollable bento workspace */}
        <div className="sm-stage">
          {tab === 'account' && <ChatAccountForm />}
          {tab === 'security' && (
            <section className="sm-card">
              <h2 className="sm-card__title">Firewall alerts</h2>
              <p className="sm-card__desc">Review blocked requests and rate limits with your admin token.</p>
              <a className="sm-pill-btn" href="/__waf/admin" target="_blank" rel="noopener noreferrer">Open admin panel <ExternalLink size={14} /></a>
            </section>
          )}
          {tab === 'account' && (
            s.account ? (
              <div className="sm-bento">
                <div className="sm-card sm-card--span2 sm-hero">
                  <div className="sm-hero__left">
                    <div className="sm-avatar">
                      {s.account.avatarUrl ? (
                        <img src={s.account.avatarUrl} alt="" />
                      ) : (
                        s.account.displayName.slice(0, 1).toUpperCase()
                      )}
                    </div>
                    <div>
                      <div className="sm-hero__name">{s.account.displayName}</div>
                      <div className="sm-hero__handle">@{s.account.username}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sm-pill-btn"
                    onClick={() => {
                      updateV3Settings({ account: null })
                      setStatusMsg('')
                    }}
                  >
                    Remove profile
                  </button>
                </div>

                <label className="sm-card">
                  <span className="sm-card__title">Display name</span>
                  <input
                    className="sm-field"
                    value={s.account.displayName}
                    maxLength={60}
                    onChange={(e) =>
                      updateV3Settings({ account: { ...s.account!, displayName: e.target.value } })
                    }
                  />
                </label>

                <label className="sm-card">
                  <span className="sm-card__title">Avatar URL</span>
                  <input
                    className="sm-field"
                    placeholder="https://..."
                    value={s.account.avatarUrl}
                    onChange={(e) =>
                      updateV3Settings({ account: { ...s.account!, avatarUrl: e.target.value } })
                    }
                  />
                </label>

                {([
                  ['pronouns', 'Pronouns', 'e.g. they/them', 40],
                  ['location', 'Location', 'City or region', 80],
                  ['website', 'Website', 'https://example.com', 250],
                ] as const).map(([field, label, placeholder, maxLength]) => (
                  <label key={field} className="sm-card">
                    <span className="sm-card__title">{label}</span>
                    <input
                      className="sm-field"
                      placeholder={placeholder}
                      maxLength={maxLength}
                      value={s.account?.[field] ?? ''}
                      onChange={(e) => updateV3Settings({ account: { ...s.account!, [field]: e.target.value } })}
                    />
                  </label>
                ))}

                <label className="sm-card sm-card--span2">
                  <span className="sm-card__title">Bio</span>
                  <textarea
                    className="sm-area"
                    rows={3}
                    maxLength={300}
                    placeholder="A few words about you..."
                    value={s.account.bio}
                    onChange={(e) => updateV3Settings({ account: { ...s.account!, bio: e.target.value } })}
                  />
                </label>

                <ProfileCustomization account={s.account} />
              </div>
            ) : (
              <form className="sm-auth" onSubmit={createProfile}>
                <div className="sm-card sm-card--span2 sm-auth__card">
                  <h3>Create a local profile</h3>
                  <p className="sm-card__desc">
                    Your profile and preferences are stored in this browser.
                  </p>
                  <div className="sm-auth__inputs">
                    <input
                      className="sm-field"
                      placeholder="Username"
                      aria-label="Username"
                      maxLength={32}
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </div>
                  {statusMsg && <span className="sm-note">{statusMsg}</span>}
                  <div className="sm-auth__btns">
                    <button type="submit" className="sm-pill-btn sm-pill-btn--accent">
                      Create profile
                    </button>
                  </div>
                </div>
              </form>
            )
          )}

          {tab === 'general' && (
            <div className="sm-bento">
              <div className="sm-card sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Search engine</span>
                  <span className="sm-card__desc">Default engine for homepage & browser</span>
                </div>
                <Dropdown
                  label="Search engine"
                  value={s.searchEngine}
                  options={[
                    { value: 'google', label: 'Google' },
                    { value: 'duckduckgo', label: 'DuckDuckGo' },
                    { value: 'bing', label: 'Bing' },
                    { value: 'brave', label: 'Brave' },
                  ]}
                  onChange={(searchEngine) => updateV3Settings({ searchEngine: searchEngine as SearchEngine })}
                />
              </div>

              <div className="sm-card sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Top widget</span>
                  <span className="sm-card__desc">Center pill display mode</span>
                </div>
                <Dropdown
                  label="Top widget"
                  value={s.widgetMode}
                  options={[
                    { value: 'quotes', label: 'Rotating quotes' },
                    { value: 'clock', label: 'Clock' },
                    { value: 'greeting', label: 'Greeting' },
                    { value: 'status', label: 'Custom status' },
                    { value: 'hidden', label: 'Hidden' },
                  ]}
                  onChange={(widgetMode) => updateV3Settings({ widgetMode: widgetMode as WidgetMode })}
                />
              </div>

              {s.widgetMode === 'clock' && (
                <>
                  <ToggleTile
                    title="24-hour clock"
                    desc="Display time in 24-hour format"
                    on={s.clock24h}
                    onChange={(clock24h) => updateV3Settings({ clock24h })}
                  />
                  <ToggleTile
                    title="Show date"
                    desc="Show weekday and date beside time"
                    on={s.showDate}
                    onChange={(showDate) => updateV3Settings({ showDate })}
                  />
                </>
              )}

              {s.widgetMode === 'status' && (
                <div className="sm-card sm-card--span2">
                  <span className="sm-card__title">Custom status text</span>
                  <input
                    className="sm-field"
                    value={s.customStatus}
                    onChange={(e) => updateV3Settings({ customStatus: e.target.value })}
                    placeholder="Type a short status..."
                  />
                </div>
              )}

              <ToggleTile
                title="Dynamic Island"
                desc="Curved top notch showing live music, active games, and status"
                on={s.dynamicIsland}
                onChange={(dynamicIsland) => updateV3Settings({ dynamicIsland })}
              />

              <ToggleTile
                title="Music player"
                desc="Show mini playback controls when music is queued"
                on={s.musicPlayer}
                onChange={(musicPlayer) => updateV3Settings({ musicPlayer })}
              />
            </div>
          )}

          {tab === 'appearance' && (
            <div className="sm-bento">
              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Theme mode</span>
                  <span className="sm-card__desc">Switch between dark, light, or system</span>
                </div>
                <div className="sm-seg">
                  {(['system', 'light', 'dark'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`sm-seg__btn ${s.appearance === m ? 'sm-seg__btn--on' : ''}`}
                      onClick={() => updateV3Settings({ appearance: m })}
                    >
                      {m[0].toUpperCase() + m.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm-card sm-card--span2">
                <span className="sm-card__title">Accent</span>
                <div className="sm-swatches">
                  {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`sm-swatch ${s.accent === id ? 'sm-swatch--on' : ''}`}
                      onClick={() => updateV3Settings({ accent: id })}
                    >
                      <span className="sm-swatch__dot" style={{ background: ACCENTS[id].color }} />
                      <span>{ACCENTS[id].label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm-card sm-card--row">
                <span className="sm-card__title">Font</span>
                <Dropdown
                  label="Font"
                  value={s.font}
                  options={(Object.keys(FONTS) as FontId[]).map((f) => ({ value: f, label: FONTS[f].label }))}
                  onChange={(font) => updateV3Settings({ font: font as FontId })}
                />
              </div>

              <div className="sm-card sm-card--row">
                <span className="sm-card__title">Interface size</span>
                <Dropdown
                  label="Interface size"
                  value={s.uiScale}
                  options={[
                    { value: 'compact', label: 'Compact' },
                    { value: 'default', label: 'Default' },
                    { value: 'large', label: 'Large' },
                  ]}
                  onChange={(uiScale) => updateV3Settings({ uiScale: uiScale as UiScale })}
                />
              </div>

              <ToggleTile
                title="Transparent UI"
                desc="Frosted see-through pills & panels"
                on={s.glass}
                onChange={(glass) => updateV3Settings({ glass })}
              />
              <ToggleTile
                title="Animations"
                desc="Smooth motion on menus and tabs"
                on={s.animations}
                onChange={(animations) => updateV3Settings({ animations })}
              />
              <ToggleTile
                title="Low-Power Mode"
                desc="Disables blur, aurora & shadows for low-end Chromebooks"
                on={s.lowPowerMode}
                onChange={(lowPowerMode) => updateV3Settings({ lowPowerMode })}
              />
              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Backup &amp; Reset</span>
                  <span className="sm-card__desc">Export settings JSON, import from clipboard, or reset defaults</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="sm-pill-btn"
                    onClick={() => {
                      const blob = new Blob([exportV3Settings()], { type: 'application/json' })
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = 'abstract-settings.json'
                      a.click()
                      URL.revokeObjectURL(url)
                    }}
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    className="sm-pill-btn"
                    onClick={() => {
                      const raw = window.prompt('Paste exported Abstract settings JSON:')
                      if (raw) importV3Settings(raw)
                    }}
                  >
                    Import
                  </button>
                  <button
                    type="button"
                    className="sm-pill-btn"
                    onClick={() => {
                      if (window.confirm('Reset all Abstract settings to defaults?')) resetV3Settings()
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'cloaking' && (
            <div className="sm-bento">
              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Tab preset</span>
                  <span className="sm-card__desc">Apply title & favicon in one click</span>
                </div>
                <Dropdown
                  label="Tab preset"
                  value={s.tabCloak}
                  options={[
                    { value: 'custom', label: 'Custom' },
                    { value: 'docs', label: 'Google Docs' },
                    { value: 'classroom', label: 'Classroom' },
                    { value: 'drive', label: 'Google Drive' },
                    { value: 'canvas', label: 'Canvas LMS' },
                    { value: 'clever', label: 'Clever Portal' },
                    { value: 'khan', label: 'Khan Academy' },
                    { value: 'desmos', label: 'Desmos Calculator' },
                  ]}
                  onChange={(val) => {
                    const next = val as TabCloak
                    if (next === 'custom') return updateV3Settings({ tabCloak: 'custom' })
                    updateV3Settings({
                      tabCloak: next,
                      cloakTitle: CLOAK_PRESETS[next].title,
                      cloakIcon: CLOAK_PRESETS[next].icon,
                    })
                  }}
                />
              </div>

              <div className="sm-card">
                <span className="sm-card__title">Tab title</span>
                <input
                  className="sm-field"
                  placeholder="Google Docs"
                  value={s.cloakTitle}
                  onChange={(e) => updateV3Settings({ tabCloak: 'custom', cloakTitle: e.target.value })}
                />
              </div>

              <div className="sm-card">
                <span className="sm-card__title">Tab icon URL</span>
                <input
                  className="sm-field"
                  placeholder="https://.../favicon.ico"
                  value={s.cloakIcon}
                  onChange={(e) => updateV3Settings({ tabCloak: 'custom', cloakIcon: e.target.value })}
                />
              </div>

              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Launch in about:blank</span>
                  <span className="sm-card__desc">Reopen abstract inside an about:blank or blob frame</span>
                </div>
                <div className="sm-inline">
                  <Dropdown
                    label="Launch mode"
                    value={s.launchMode}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'about:blank', label: 'about:blank' },
                      { value: 'blob', label: 'blob' },
                    ]}
                    onChange={(launchMode) => updateV3Settings({ launchMode: launchMode as LaunchMode })}
                  />
                  <button type="button" className="sm-pill-btn sm-pill-btn--accent" onClick={launchAboutBlank}>
                    <ExternalLink size={14} />
                    <span>Launch</span>
                  </button>
                </div>
              </div>

              <ToggleTile
                title="Disguise when away"
                desc="Only disguise while on another tab"
                on={s.disguiseWhenAway}
                onChange={(disguiseWhenAway) => updateV3Settings({ disguiseWhenAway })}
              />
              <ToggleTile
                title="Confirm before leaving"
                desc="Prompt before closing or navigating away"
                on={s.confirmBeforeLeaving}
                onChange={(confirmBeforeLeaving) => updateV3Settings({ confirmBeforeLeaving })}
              />
            </div>
          )}

          {tab === 'panic' && (
            <div className="sm-bento">
              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Panic hotkey</span>
                  <span className="sm-card__desc">Instantly redirects you to a safe URL. Esc cancels recording.</span>
                </div>
                <div className="sm-inline">
                  <button type="button" className="sm-pill-btn sm-pill-btn--accent" onClick={() => setRecordingPanic(true)}>
                    {recordingPanic ? 'Press any key…' : s.panicKey || 'Set key'}
                  </button>
                  {s.panicKey && (
                    <button type="button" className="sm-pill-btn" onClick={() => updateV3Settings({ panicKey: '' })}>
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="sm-card sm-card--span2">
                <span className="sm-card__title">Panic redirect URL</span>
                <input
                  className="sm-field"
                  value={s.panicUrl}
                  onChange={(e) => updateV3Settings({ panicUrl: e.target.value })}
                />
              </div>
            </div>
          )}

          {tab === 'proxy' && (
            <div className="sm-bento">
              <div className="sm-card sm-card--span2 sm-card--row">
                <div className="sm-card__text">
                  <span className="sm-card__title">Proxy engine</span>
                  <span className="sm-card__desc">
                    {s.proxyEngine === 'dynamo'
                      ? 'Dynamo: lightweight, high-fidelity service-worker proxy engine.'
                      : 'powerMouse (STomp): loads websites through Epoxy transport and Wisp relay.'}
                  </span>
                </div>
                <div className="sm-seg">
                  {([
                    ['powermouse', 'powerMouse'],
                    ['dynamo', 'Dynamo'],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`sm-seg__btn ${s.proxyEngine === id ? 'sm-seg__btn--on' : ''}`}
                      onClick={() => updateV3Settings({ proxyEngine: id as ProxyEngine })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {s.proxyEngine === 'dynamo' && (
                <>
                  <div className="sm-card sm-card--row">
                    <div className="sm-card__text">
                      <span className="sm-card__title">Dynamo transport</span>
                      <span className="sm-card__desc">Conduit uses Epoxy over Wisp; Relay uses HTTP/mux</span>
                    </div>
                    <Dropdown
                      label="Dynamo transport"
                      value={s.dynamoTransport}
                      options={[
                        { value: 'conduit', label: 'Conduit (Epoxy)' },
                        { value: 'auto', label: 'Relay (Auto)' },
                      ]}
                      onChange={(dynamoTransport) =>
                        updateV3Settings({ dynamoTransport: dynamoTransport as DynamoTransport })
                      }
                    />
                  </div>

                  <div className="sm-card sm-card--row">
                    <div className="sm-card__text">
                      <span className="sm-card__title">Dynamo URL codec</span>
                      <span className="sm-card__desc">How proxied origins appear in URLs</span>
                    </div>
                    <Dropdown
                      label="Dynamo URL codec"
                      value={s.dynamoCodec}
                      options={[
                        { value: 'xor', label: 'XOR (obfuscated)' },
                        { value: 'plain', label: 'Plain' },
                      ]}
                      onChange={(dynamoCodec) =>
                        updateV3Settings({ dynamoCodec: dynamoCodec as DynamoCodec })
                      }
                    />
                  </div>
                </>
              )}

              <div className="sm-card sm-card--span2">
                <span className="sm-card__title">Custom Wisp server</span>
                <span className="sm-card__desc">
                  Used by powerMouse and Dynamo Conduit. Leave blank for the built-in relay.
                </span>
                <input
                  className="sm-field"
                  placeholder="wss://example.com/wisp/ (leave blank for default)"
                  value={s.wispServer}
                  onChange={(e) => updateV3Settings({ wispServer: e.target.value })}
                />
              </div>

              <ToggleTile
                title="Catch pop-ups"
                desc="Open pop-ups as browser tabs"
                on={s.catchPopups}
                onChange={(catchPopups) => updateV3Settings({ catchPopups })}
              />
              <ToggleTile
                title="Hold my Tabs"
                desc="Keep tabs loaded when leaving Browser"
                on={s.holdTabs}
                onChange={(holdTabs) => updateV3Settings({ holdTabs })}
              />
            </div>
          )}

          {tab === 'credits' && (
            <div className="sm-bento">
              <div className="sm-card">
                <span className="sm-card__title">Astrine Works / Dynamo</span>
                <a href="https://github.com/astrine-works/dynamo" target="_blank" rel="noopener noreferrer">High-fidelity proxy engine option</a>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">Fracital / powerMouse</span>
                <span className="sm-card__desc">Primary web proxy engine</span>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">Mercury Workshop</span>
                <span className="sm-card__desc">Wisp, Epoxy & Scramjet</span>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">x8rr / dynamic-notch</span>
                <a href="https://github.com/x8rr/dynamic-notch" target="_blank" rel="noopener noreferrer">Curved Dynamic Island notch design</a>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">x8rr / cherri-v3</span>
                <a href="https://github.com/x8rr/cherri-v3" target="_blank" rel="noopener noreferrer">Music API, chat shop & cosmetics</a>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">Stoat for Web</span>
                <a href="https://github.com/stoatchat/for-web" target="_blank" rel="noopener noreferrer">Chat layout reference</a>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">x8rr / goose.ai</span>
                <a href="https://github.com/x8rr/goose.ai" target="_blank" rel="noopener noreferrer">AI chat backend integration</a>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">React Bits</span>
                <span className="sm-card__desc">Open-source UI kit</span>
              </div>
              <div className="sm-card">
                <span className="sm-card__title">Lucide</span>
                <span className="sm-card__desc">Minimal icon set</span>
              </div>
              <a
                className="sm-discord sm-card--span2"
                href="https://discord.gg/wasm"
                target="_blank"
                rel="noopener noreferrer"
              >
                Join our Discord
              </a>
            </div>
          )}
        </div>
      </div>

      <aside className="sp__tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`sp__tab ${tab === t.id ? 'sp__tab--active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </aside>
    </div>
  )
}
