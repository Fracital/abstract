import { useEffect } from 'react'
import { ChatIcon, GamesIcon, Icon, MusicIcon, SearchIcon, SparklesIcon } from './icons'
import './onboarding.css'

type OnboardingProps = {
  onClose: () => void
  onNavigate: (section: string) => void
}

const FEATURES = [
  { id: 'ai', title: 'Ask abstract AI', text: 'Chat with models, attach files, and keep separate conversations.', icon: <SparklesIcon /> },
  { id: 'chat', title: 'Meet the community', text: 'Join rooms, message people, and customize your profile.', icon: <ChatIcon /> },
  { id: 'games', title: 'Play a game', text: 'Open the games shelf and pick up where you left off.', icon: <GamesIcon /> },
  { id: 'music', title: 'Listen to music', text: 'Search tracks and keep the mini player open while you browse.', icon: <MusicIcon /> },
  { id: 'settings', title: 'Make it yours', text: 'Choose a theme, background, search engine, and motion settings.', icon: <SettingsIcon /> },
]

function SettingsIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .1.1a2 2 0 0 1-2.8 2.8l-.1-.1a2 2 0 0 0-3.4 1.4v.3a2 2 0 0 1-4 0v-.2a2 2 0 0 0-3.4-1.4l-.1.1a2 2 0 0 1-2.8-2.8l.1-.1a2 2 0 0 0-1.4-3.4h-.3a2 2 0 0 1 0-4h.2a2 2 0 0 0 1.4-3.4l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a2 2 0 0 0 3.4-1.4v-.3a2 2 0 0 1 4 0v.2a2 2 0 0 0 3.4 1.4l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a2 2 0 0 0 1.4 3.4h.3a2 2 0 0 1 0 4h-.2a2 2 0 0 0-1.4 3.4Z" />
    </Icon>
  )
}

function Onboarding({ onClose, onNavigate }: OnboardingProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="onboarding" role="presentation">
      <button className="onboarding__backdrop" type="button" onClick={onClose} aria-label="Close welcome guide" />
      <section className="onboarding__panel" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
        <div className="onboarding__brand">
          <img src="/logo.png" alt="" />
          <span>abstract</span>
          <span className="onboarding__eyebrow">GETTING STARTED</span>
        </div>
        <h1 id="onboarding-title">Your space, your way.</h1>
        <p className="onboarding__intro">Pick a place to start. You can always open this guide from the help button in the sidebar.</p>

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
          <button type="button" className="onboarding__feature" onClick={() => onNavigate('home')}>
            <span className="onboarding__feature-icon"><SearchIcon /></span>
            <span className="onboarding__feature-copy">
              <span className="onboarding__feature-title">Search the web</span>
              <span className="onboarding__feature-text">Search from Home or type a web address to browse.</span>
            </span>
            <span className="onboarding__arrow" aria-hidden="true">↗</span>
          </button>
        </div>

        <div className="onboarding__foot">
          <span>Use the sidebar any time to switch sections.</span>
          <button type="button" className="onboarding__done" onClick={onClose}>Let’s go</button>
        </div>
      </section>
    </div>
  )
}

export default Onboarding
