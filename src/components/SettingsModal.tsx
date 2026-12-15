import {
  AlertTriangle,
  Check,
  EyeOff,
  Heart,
  Palette,
  Radio,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import {
  ACCENTS,
  CLOAK_PRESETS,
  FONTS,
  updateV3Settings,
  useV3Settings,
  type AccentId,
  type BackgroundId,
  type FontId,
  type LaunchMode,
  type SearchEngine,
  type TabCloak,
  type UiScale,
  type WidgetMode,
} from '../store/settings'
import { Dropdown } from './Dropdown'
import './SettingsModal.css'

export type SettingsTab = 'account' | 'general' | 'appearance' | 'cloaking' | 'panic' | 'proxy' | 'credits'

const TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'account', label: 'Account', icon: <User size={16} /> },
  { id: 'general', label: 'General', icon: <SlidersHorizontal size={16} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={16} /> },
  { id: 'cloaking', label: 'Cloaking', icon: <EyeOff size={16} /> },
  { id: 'panic', label: 'Panic', icon: <AlertTriangle size={16} /> },
  { id: 'proxy', label: 'Proxy', icon: <Radio size={16} /> },
  { id: 'credits', label: 'Credits', icon: <Heart size={16} /> },
]

const BACKGROUNDS: { id: BackgroundId; label: string }[] = [
  { id: 'dotgrid', label: 'Dot Grid' },
  { id: 'starfield', label: 'Starfield' },
  { id: 'waves', label: 'Waves' },
  { id: 'mesh', label: 'Ambient Mesh' },
  { id: 'gridlines', label: 'Grid Lines' },
  { id: 'minimal', label: 'Minimal' },
]

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`sm-switch ${on ? 'sm-switch--on' : ''}`}
      onClick={() => onChange(!on)}
    >
      <span className="sm-switch__knob">{on && <Check size={11} strokeWidth={3} />}</span>
    </button>
  )
}

export function SettingsModal({
  initialTab,
  onClose,
}: {
  initialTab: SettingsTab
  onClose: () => void
}) {
  const s = useV3Settings()
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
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

  const submitAuth = (e: FormEvent, mode: 'signin' | 'signup') => {
    e.preventDefault()
    const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
    if (!clean || password.length < 3) {
      setStatusMsg('enter a username and password')
      return
    }
    updateV3Settings({
      account: { username: clean, displayName: username.trim(), bio: '', avatarUrl: '' },
    })
    setStatusMsg(mode === 'signup' ? 'account created' : 'signed in')
    setUsername('')
    setPassword('')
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
    <div className="sm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sm-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <aside className="sm-rail">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`sm-nav ${tab === t.id ? 'sm-nav--active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </aside>

        <div className="sm-content">
          <header className="sm-header">
            <h2>{TABS.find((t) => t.id === tab)?.label}</h2>
            <div className="sm-header__right">
              {statusMsg && <span className="sm-status">{statusMsg}</span>}
              <button type="button" className="sm-close" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
          </header>

          <div className="sm-body">
            {tab === 'account' && (
              s.account ? (
                <div className="sm-stack">
                  <div className="sm-profile-card">
                    <div className="sm-profile-banner" />
                    <div className="sm-profile-meta">
                      <div className="sm-profile-avatar">
                        {s.account.avatarUrl ? (
                          <img src={s.account.avatarUrl} alt="" />
                        ) : (
                          s.account.displayName.slice(0, 1).toUpperCase()
                        )}
                      </div>
                      <div className="sm-profile-name">{s.account.displayName}</div>
                      <div className="sm-profile-handle">@{s.account.username}</div>
                    </div>
                  </div>
                  <div className="sm-row">
                    <div>
                      <div className="sm-label">Display name</div>
                      <div className="sm-desc">Shown above your username.</div>
                    </div>
                    <input
                      className="sm-input"
                      value={s.account.displayName}
                      onChange={(e) =>
                        updateV3Settings({ account: { ...s.account!, displayName: e.target.value } })
                      }
                    />
                  </div>
                  <div className="sm-col">
                    <div className="sm-label">Bio</div>
                    <div className="sm-desc">A few words about you, up to 300 characters.</div>
                    <textarea
                      className="sm-textarea"
                      maxLength={300}
                      rows={3}
                      value={s.account.bio}
                      onChange={(e) => updateV3Settings({ account: { ...s.account!, bio: e.target.value } })}
                    />
                  </div>
                  <div className="sm-row">
                    <div>
                      <div className="sm-label">Profile picture</div>
                      <div className="sm-desc">Image URL for your avatar.</div>
                    </div>
                    <input
                      className="sm-input"
                      placeholder="https://..."
                      value={s.account.avatarUrl}
                      onChange={(e) =>
                        updateV3Settings({ account: { ...s.account!, avatarUrl: e.target.value } })
                      }
                    />
                  </div>
                  <div className="sm-actions">
                    <button
                      type="button"
                      className="sm-btn"
                      onClick={() => {
                        updateV3Settings({ account: null })
                        setStatusMsg('signed out')
                      }}
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              ) : (
                <form className="sm-stack" onSubmit={(e) => submitAuth(e, 'signin')}>
                  <p className="sm-desc">
                    Sign in to get a profile and keep your saves, bookmarks and settings synced. Just a username and a password, no email.
                  </p>
                  <input
                    className="sm-input sm-input--full"
                    placeholder="Username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                  <input
                    className="sm-input sm-input--full"
                    type="password"
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <div className="sm-actions">
                    <button type="submit" className="sm-btn sm-btn--primary">
                      Sign in
                    </button>
                    <button type="button" className="sm-btn" onClick={(e) => submitAuth(e, 'signup')}>
                      Create account
                    </button>
                  </div>
                </form>
              )
            )}

            {tab === 'general' && (
              <div className="sm-stack">
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Search engine</div>
                    <div className="sm-desc">Where homepage and address bar searches are sent.</div>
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
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Center widget</div>
                    <div className="sm-desc">Choose what appears in the top center pill.</div>
                  </div>
                  <Dropdown
                    label="Center widget"
                    value={s.widgetMode}
                    options={[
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
                    <div className="sm-row">
                      <div>
                        <div className="sm-label">24-hour clock</div>
                        <div className="sm-desc">Use 24-hour format in the center widget.</div>
                      </div>
                      <Switch on={s.clock24h} onChange={(clock24h) => updateV3Settings({ clock24h })} label="24-hour clock" />
                    </div>
                    <div className="sm-row">
                      <div>
                        <div className="sm-label">Show date</div>
                        <div className="sm-desc">Display the current weekday and date beside the time.</div>
                      </div>
                      <Switch on={s.showDate} onChange={(showDate) => updateV3Settings({ showDate })} label="Show date" />
                    </div>
                  </>
                )}
                {s.widgetMode === 'status' && (
                  <div className="sm-row">
                    <div>
                      <div className="sm-label">Status text</div>
                      <div className="sm-desc">Shown inside the top center pill.</div>
                    </div>
                    <input
                      className="sm-input"
                      value={s.customStatus}
                      onChange={(e) => updateV3Settings({ customStatus: e.target.value })}
                    />
                  </div>
                )}
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Music player</div>
                    <div className="sm-desc">Play, pause and skip from the toolbar while music is queued.</div>
                  </div>
                  <Switch on={s.musicPlayer} onChange={(musicPlayer) => updateV3Settings({ musicPlayer })} label="Music player" />
                </div>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="sm-stack">
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Appearance</div>
                    <div className="sm-desc">Light, dark, or follow your device.</div>
                  </div>
                  <div className="sm-seg">
                    {(['system', 'light', 'dark'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`sm-seg__btn ${s.appearance === m ? 'sm-seg__btn--on' : ''}`}
                        onClick={() => updateV3Settings({ appearance: m })}
                      >
                        {s.appearance === m && <Check size={12} />}
                        <span>{m[0].toUpperCase() + m.slice(1)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sm-col">
                  <div className="sm-label">Accent</div>
                  <div className="sm-desc">The color used for selected and active items.</div>
                  <div className="sm-chips">
                    {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
                      <button
                        key={id}
                        type="button"
                        className={`sm-chip ${s.accent === id ? 'sm-chip--on' : ''}`}
                        onClick={() => updateV3Settings({ accent: id })}
                      >
                        <span className="sm-chip__dot" style={{ background: ACCENTS[id].color }} />
                        <span>{ACCENTS[id].label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sm-row">
                  <div>
                    <div className="sm-label">Background</div>
                    <div className="sm-desc">React Bits monochrome canvas background.</div>
                  </div>
                  <Dropdown
                    label="Background"
                    value={s.background}
                    options={BACKGROUNDS.map((b) => ({ value: b.id, label: b.label }))}
                    onChange={(background) => updateV3Settings({ background: background as BackgroundId })}
                  />
                </div>

                <div className="sm-row">
                  <div>
                    <div className="sm-label">Font</div>
                    <div className="sm-desc">Used across the interface.</div>
                  </div>
                  <Dropdown
                    label="Font"
                    value={s.font}
                    options={(Object.keys(FONTS) as FontId[]).map((f) => ({ value: f, label: FONTS[f].label }))}
                    onChange={(font) => updateV3Settings({ font: font as FontId })}
                  />
                </div>

                <div className="sm-row">
                  <div>
                    <div className="sm-label">Interface size</div>
                    <div className="sm-desc">Scale text and controls up or down together.</div>
                  </div>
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

                <div className="sm-row">
                  <div>
                    <div className="sm-label">Animations</div>
                    <div className="sm-desc">Motion when menus, tabs and pages open.</div>
                  </div>
                  <Switch on={s.animations} onChange={(animations) => updateV3Settings({ animations })} label="Animations" />
                </div>

                <div className="sm-row">
                  <div>
                    <div className="sm-label">Transparent UI</div>
                    <div className="sm-desc">Makes panels, pills, tabs and menus frosted and transparent over your background.</div>
                  </div>
                  <Switch on={s.glass} onChange={(glass) => updateV3Settings({ glass })} label="Transparent UI" />
                </div>
              </div>
            )}

            {tab === 'cloaking' && (
              <div className="sm-stack">
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Preset</div>
                    <div className="sm-desc">Fills in the title and icon below in one click.</div>
                  </div>
                  <Dropdown
                    label="Preset"
                    value={s.tabCloak}
                    options={[
                      { value: 'custom', label: 'Custom' },
                      { value: 'docs', label: 'Google Docs' },
                      { value: 'classroom', label: 'Classroom' },
                      { value: 'drive', label: 'Google Drive' },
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
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Tab title</div>
                    <div className="sm-desc">Shown instead of "abstract". Blank keeps it.</div>
                  </div>
                  <input
                    className="sm-input"
                    placeholder="Google Docs"
                    value={s.cloakTitle}
                    onChange={(e) => updateV3Settings({ tabCloak: 'custom', cloakTitle: e.target.value })}
                  />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Tab icon</div>
                    <div className="sm-desc">An image url to use as the tab's icon.</div>
                  </div>
                  <input
                    className="sm-input"
                    placeholder="https://.../favicon.ico"
                    value={s.cloakIcon}
                    onChange={(e) => updateV3Settings({ tabCloak: 'custom', cloakIcon: e.target.value })}
                  />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Launch mode</div>
                    <div className="sm-desc">Reopen abstract inside an about:blank or blob tab.</div>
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
                    <button type="button" className="sm-btn sm-btn--primary" onClick={launchAboutBlank}>
                      Launch
                    </button>
                  </div>
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Disguise when away</div>
                    <div className="sm-desc">Only disguise while you are on another tab.</div>
                  </div>
                  <Switch
                    on={s.disguiseWhenAway}
                    onChange={(disguiseWhenAway) => updateV3Settings({ disguiseWhenAway })}
                    label="Disguise when away"
                  />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Confirm before leaving</div>
                    <div className="sm-desc">Ask before the tab closes or navigates away.</div>
                  </div>
                  <Switch
                    on={s.confirmBeforeLeaving}
                    onChange={(confirmBeforeLeaving) => updateV3Settings({ confirmBeforeLeaving })}
                    label="Confirm before leaving"
                  />
                </div>
              </div>
            )}

            {tab === 'panic' && (
              <div className="sm-stack">
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Panic key</div>
                    <div className="sm-desc">Sends you somewhere safe instantly. Esc cancels recording.</div>
                  </div>
                  <div className="sm-inline">
                    <button
                      type="button"
                      className="sm-btn"
                      onClick={() => setRecordingPanic(true)}
                    >
                      {recordingPanic ? 'Press a key…' : s.panicKey || 'not set'}
                    </button>
                    {s.panicKey && (
                      <button
                        type="button"
                        className="sm-close"
                        aria-label="Clear panic key"
                        onClick={() => updateV3Settings({ panicKey: '' })}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Panic url</div>
                    <div className="sm-desc">Where the panic key sends you.</div>
                  </div>
                  <input
                    className="sm-input"
                    value={s.panicUrl}
                    onChange={(e) => updateV3Settings({ panicUrl: e.target.value })}
                  />
                </div>
              </div>
            )}

            {tab === 'proxy' && (
              <div className="sm-stack">
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Proxy engine</div>
                    <div className="sm-desc">powerMouse (Fracital) is the primary proxy engine.</div>
                  </div>
                  <div className="sm-seg">
                    {(['powermouse', 'scramjet'] as const).map((eng) => (
                      <button
                        key={eng}
                        type="button"
                        className={`sm-seg__btn ${s.proxyEngine === eng ? 'sm-seg__btn--on' : ''}`}
                        onClick={() => updateV3Settings({ proxyEngine: eng })}
                      >
                        {s.proxyEngine === eng && <Check size={12} />}
                        <span>{eng === 'powermouse' ? 'powerMouse' : 'Scramjet'}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Wisp server</div>
                    <div className="sm-desc">The websocket server the proxy connects through. Blank uses default.</div>
                  </div>
                  <input
                    className="sm-input"
                    placeholder="wss://example.com/wisp/"
                    value={s.wispServer}
                    onChange={(e) => updateV3Settings({ wispServer: e.target.value })}
                  />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Transport</div>
                    <div className="sm-desc">How the proxy talks to the wisp server.</div>
                  </div>
                  <div className="sm-seg">
                    {(['epoxy', 'libcurl'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`sm-seg__btn ${s.transport === t ? 'sm-seg__btn--on' : ''}`}
                        onClick={() => updateV3Settings({ transport: t })}
                      >
                        {s.transport === t && <Check size={12} />}
                        <span>{t === 'epoxy' ? 'Epoxy' : 'libcurl'}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Scramjet 1.1.0</div>
                    <div className="sm-desc">Run the browser on the older, stable 1.1.0 engine instead of 2.x.</div>
                  </div>
                  <Switch on={s.scramjetLegacy} onChange={(scramjetLegacy) => updateV3Settings({ scramjetLegacy })} label="Scramjet 1.1.0" />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Catch pop-ups</div>
                    <div className="sm-desc">Open pop-ups and new-window links as tabs here.</div>
                  </div>
                  <Switch on={s.catchPopups} onChange={(catchPopups) => updateV3Settings({ catchPopups })} label="Catch pop-ups" />
                </div>
                <div className="sm-row">
                  <div>
                    <div className="sm-label">Hold my Tabs</div>
                    <div className="sm-desc">Keep your tabs open and loaded when you leave the browser.</div>
                  </div>
                  <Switch on={s.holdTabs} onChange={(holdTabs) => updateV3Settings({ holdTabs })} label="Hold my Tabs" />
                </div>
              </div>
            )}

            {tab === 'credits' && (
              <div className="sm-stack">
                <div>
                  <div className="sm-label" style={{ fontSize: 17 }}>abstract</div>
                  <div className="sm-desc">v3 · monochrome edition</div>
                </div>
                <div className="sm-credit"><span>Fracital / powerMouse</span><span>Primary proxy engine</span></div>
                <div className="sm-credit"><span>Mercury Workshop</span><span>Wisp &amp; Scramjet</span></div>
                <div className="sm-credit"><span>React Bits</span><span>Interactive backgrounds</span></div>
                <div className="sm-credit"><span>Lucide</span><span>Icon set</span></div>
                <a
                  className="sm-discord"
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
      </div>
    </div>
  )
}
