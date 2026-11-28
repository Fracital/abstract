import { useState } from 'react'
import { Check } from 'lucide-react'
import './plans.css'

type Tier = {
  id: string
  name: string
  tagline: string
  monthly: number
  yearly: number
  cta: string
  highlight?: boolean
  features: string[]
}

const TIERS: Tier[] = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'Control one computer from your browser.',
    monthly: 0,
    yearly: 0,
    cta: 'Current plan',
    features: [
      '1 computer',
      'Direct peer-to-peer connection',
      'Up to 30 fps',
      'Community support',
    ],
  },
  {
    id: 'basic',
    name: 'Basic',
    tagline: 'More computers, and relay for any network.',
    monthly: 4,
    yearly: 38,
    cta: 'Upgrade to Basic',
    features: [
      'Up to 3 computers',
      'Relay — connect on any network',
      'Up to 60 fps',
      'Higher-quality streaming',
      'Gamepad support',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'Unlimited computers at the highest quality.',
    monthly: 8,
    yearly: 76,
    cta: 'Go Pro',
    highlight: true,
    features: [
      'Unlimited computers',
      'Priority relay — fastest routes',
      '60 fps + adaptive quality',
      'Multi-monitor',
      'Gamepad & Xbox',
      'Priority support',
    ],
  },
]

export default function Plans() {
  const [yearly, setYearly] = useState(false)

  const price = (t: Tier) => {
    if (t.monthly === 0) return { big: 'Free', small: 'forever' }
    if (yearly) return { big: `$${t.yearly}`, small: `/year · $${(t.yearly / 12).toFixed(2)}/mo` }
    return { big: `$${t.monthly}`, small: '/month' }
  }

  return (
    <div className="plans">
      <div className="plans__wrap">
        <header className="plans__head">
          <h1>Choose your plan</h1>
          <p className="plans__sub">Simple, student-friendly pricing. Cancel anytime — no account lock-in.</p>
          <div className="plans__toggle" role="tablist" aria-label="Billing period">
            <button className={!yearly ? 'on' : ''} onClick={() => setYearly(false)} role="tab" aria-selected={!yearly}>Monthly</button>
            <button className={yearly ? 'on' : ''} onClick={() => setYearly(true)} role="tab" aria-selected={yearly}>
              Yearly <span className="plans__save">2 months free</span>
            </button>
          </div>
        </header>

        <div className="plans__grid">
          {TIERS.map((t) => {
            const p = price(t)
            return (
              <div key={t.id} className={`plan ${t.highlight ? 'plan--pro' : ''}`}>
                <div className="plan__name">{t.name}</div>
                <div className="plan__tagline">{t.tagline}</div>
                <div className="plan__price">
                  <span className="plan__big">{p.big}</span>
                  <span className="plan__small">{p.small}</span>
                </div>
                <button className={`plan__cta ${t.highlight ? 'plan__cta--pro' : ''} ${t.id === 'free' ? 'plan__cta--ghost' : ''}`} disabled={t.id === 'free'}>
                  {t.cta}
                </button>
                <ul className="plan__features">
                  {t.features.map((f) => (
                    <li key={f}><Check size={15} className="plan__check" /><span>{f}</span></li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>

        <p className="plans__foot">Prices in USD. Taxes may apply. Upgrades are instant; downgrades take effect next cycle.</p>
      </div>
    </div>
  )
}
