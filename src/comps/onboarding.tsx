import { useEffect, useState } from 'react'
import { BACKGROUNDS, backgroundName } from '../backgrounds'
import { THEMES, updateSettings, useSettings } from '../settings-store'
import { ChatIcon, GamesIcon, Icon, MusicIcon, SearchIcon, SparklesIcon } from './icons'
import './onboarding.css'

type OnboardingProps = {
  onClose: () => void
  onNavigate: (section: string) => void
}

const FEATURES = [
  { id: 'ai', title: 'AI', text: 'Chat with models, attach files, and keep separate conversations.', icon: <SparklesIcon /> },
  { id: 'chat', title: 'Community chat', text: 'Join rooms, message people, and customize your profile.', icon: <ChatIcon /> },
  { id: 'games', title: 'Games', text: 'Open the games shelf and pick up where you left off.', icon: <GamesIcon /> },
  { id: 'music', title: 'Music', text: 'Search tracks and keep the mini player open while you browse.', icon: <MusicIcon /> },
  { id: 'home', title: 'Web search', text: 'Search from Home or type a web address to browse.', icon: <SearchIcon /> },
  { id: 'settings', title: 'Settings', text: 'Change these choices later, along with your other preferences.', icon: <SettingsIcon /> },
]

function SettingsIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 1.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2h-2.6v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-1.8-1.8.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H6.3v-2.6h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 1.8-1.8.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5v-.2H15v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 1.8 1.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2V14h-.2a1.7 1.7 0 0 0-1.5 1Z" />
    </Icon>
  )
}

function Onboarding({ onClose, onNavigate }: OnboardingProps) {
  const [step, setStep] = useState(0)
  const { theme, background } = useSettings()
  const backgroundOptions = [background, ...BACKGROUNDS.filter((item) => item !== background)].slice(0, 6)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const next = () => (step === 2 ? onClose() : setStep((current) => current + 1))

  return (
    <div className="onboarding" role="presentation">
      <button className="onboarding__backdrop" type="button" onClick={onClose} aria-label="Close welcome guide" />
      <section className="onboarding__panel" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
        <div className="onboarding__progress" aria-label={`Step ${step + 1} of 3`}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={`onboarding__progress-dot ${index <= step ? 'onboarding__progress-dot--active' : ''}`} />
          ))}
        </div>

        {step === 0 && (
          <div className="onboarding__welcome">
            <img className="onboarding__logo" src="/logo.png" alt="" />
            <p className="onboarding__kicker">ABSTRACT</p>
            <h1 id="onboarding-title">Welcome to abstract.</h1>
            <p className="onboarding__intro">A little space for browsing, AI, games, music, and community. Take a few seconds to make it yours.</p>
            <div className="onboarding__welcome-note">
              <span className="onboarding__welcome-mark"><SearchIcon /></span>
              <span>Two quick steps to get started. You can change everything later in Settings.</span>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="onboarding__customize">
            <p className="onboarding__kicker">STEP 2 · PERSONALIZE</p>
            <h1 id="onboarding-title">Make it yours.</h1>
            <p className="onboarding__intro">Choose an accent and a background. Your picks save on this device.</p>

            <section className="onboarding__choice-group" aria-labelledby="onboarding-theme-title">
              <h2 id="onboarding-theme-title">Accent color</h2>
              <div className="onboarding__themes">
                {(Object.entries(THEMES) as [keyof typeof THEMES, (typeof THEMES)[keyof typeof THEMES]][]).map(([id, option]) => (
                  <button
                    key={id}
                    type="button"
                    className={`onboarding__theme ${theme === id ? 'onboarding__theme--selected' : ''}`}
                    onClick={() => updateSettings({ theme: id })}
                    aria-label={`${option.name} accent`}
                    aria-pressed={theme === id}
                  >
                    <span style={{ background: option.color }} />
                    <span>{option.name}</span>
                    {theme === id && <CheckIcon />}
                  </button>
                ))}
              </div>
            </section>

            <section className="onboarding__choice-group" aria-labelledby="onboarding-wallpaper-title">
              <h2 id="onboarding-wallpaper-title">Background</h2>
              <div className="onboarding__wallpapers">
                {backgroundOptions.map((id, index) => (
                  <button
                    key={id}
                    type="button"
                    className={`onboarding__wallpaper onboarding__wallpaper--${index} ${background === id ? 'onboarding__wallpaper--selected' : ''}`}
                    onClick={() => updateSettings({ background: id })}
                    aria-pressed={background === id}
                  >
                    <span className="onboarding__wallpaper-art" aria-hidden="true" />
                    <span className="onboarding__wallpaper-name">{backgroundName(id)}</span>
                    {background === id && <CheckIcon />}
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {step === 2 && (
          <div className="onboarding__explore">
            <p className="onboarding__kicker">STEP 3 · READY WHEN YOU ARE</p>
            <h1 id="onboarding-title">Where to first?</h1>
            <p className="onboarding__intro">Pick something to explore, or finish and look around on your own.</p>
            <div className="onboarding__features">
              {FEATURES.map((feature) => (
                <button
                  key={feature.id}
                  type="button"
                  className="onboarding__feature"
                  onClick={() => onNavigate(feature.id)}
                >
                  <span className="onboarding__feature-icon">{feature.icon}</span>
                  <span className="onboarding__feature-copy">
                    <span className="onboarding__feature-title">{feature.title}</span>
                    <span className="onboarding__feature-text">{feature.text}</span>
                  </span>
                  <span className="onboarding__arrow" aria-hidden="true">↗</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="onboarding__foot">
          {step === 0 ? (
            <button type="button" className="onboarding__secondary" onClick={onClose}>Skip</button>
          ) : (
            <button type="button" className="onboarding__secondary" onClick={() => setStep((current) => current - 1)}>Back</button>
          )}
          <div className="onboarding__foot-actions">
            {step > 0 && <button type="button" className="onboarding__skip" onClick={onClose}>Skip</button>}
            <button type="button" className="onboarding__next" onClick={next}>{step === 2 ? 'Finish' : 'Next'}</button>
          </div>
        </div>
      </section>
    </div>
  )
}

function CheckIcon() {
  return (
    <Icon>
      <path d="m5 12 4 4L19 6" />
    </Icon>
  )
}

export default Onboarding
