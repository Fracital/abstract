import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import './TosGate.css'

const TOS_KEY = 'abstract-v4:tos-accepted:v1'

function hasAcceptedTos(): boolean {
  try {
    return localStorage.getItem(TOS_KEY) === '1'
  } catch {
    return false
  }
}

export function TosGate() {
  const [accepted, setAccepted] = useState(hasAcceptedTos)
  const [checked, setChecked] = useState(false)

  if (accepted) return null

  function confirm() {
    if (!checked) return
    try {
      localStorage.setItem(TOS_KEY, '1')
    } catch {}
    setAccepted(true)
  }

  return (
    <div className="tos-backdrop" role="dialog" aria-modal="true" aria-labelledby="tos-title">
      <div className="tos-card">
        <div className="tos-head">
          <span className="tos-icon" aria-hidden="true">
            <ShieldCheck size={20} />
          </span>
          <div>
            <h2 id="tos-title">Terms of Service</h2>
            <p>Please review and accept before using abstract</p>
          </div>
        </div>

        <div className="tos-body" tabIndex={0}>
          <p>
            <strong>1. Acceptable Use.</strong> You agree to use Abstract responsibly and in compliance with all
            applicable laws and local network policies. Do not use the proxy, chat, or AI tools for harassment,
            automated abuse, or unlawful activity.
          </p>
          <p>
            <strong>2. Third-Party Content.</strong> Abstract provides access to external websites, games, and music
            streams. We do not own, endorse, or control third-party content accessed through the proxy or media
            services.
          </p>
          <p>
            <strong>3. Privacy &amp; Anonymous Telemetry.</strong> Preferences and local profiles stay in your browser.
            Abstract may collect anonymous, non-identifying aggregate metrics (such as detected browser filter
            extensions and firewall rate-limit events) to keep the service fast and reliable.
          </p>
          <p>
            <strong>4. Service Availability.</strong> Abstract is provided &ldquo;as is&rdquo; without warranty. Access
            may be rate-limited or suspended to protect the server from abuse or DDoS traffic.
          </p>
        </div>

        <label className="tos-check">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>I have read and agree to the Abstract Terms of Service</span>
        </label>

        <div className="tos-actions">
          <button
            type="button"
            className="tos-btn"
            disabled={!checked}
            onClick={confirm}
          >
            Accept &amp; Continue
          </button>
        </div>
      </div>
    </div>
  )
}
