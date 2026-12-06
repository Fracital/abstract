import { useEffect, useState, type FormEvent } from 'react'
import './decoy-gate.css'

const SHOW_MS = 1_500
const FADE_MS = 350
const SESSION_KEY = 'abstract:decoy:shown'

type TopicId = 'fractions' | 'algebra' | 'geometry' | 'statistics'

type Problem = {
  topic: TopicId
  prompt: string
  equation: string
  placeholder: string
  answer: string
  explanation: string
}

const PROBLEMS: Record<TopicId, Problem> = {
  algebra: {
    topic: 'algebra',
    prompt: 'Solve for x',
    equation: '3x  +  7  =  22',
    placeholder: 'x =',
    answer: '5',
    explanation: 'Subtract 7 from both sides to get 3x = 15, then divide by 3: x = 5.',
  },
  fractions: {
    topic: 'fractions',
    prompt: 'Simplify the sum',
    equation: '3/4  +  1/2  =  ?',
    placeholder: 'Answer',
    answer: '5/4',
    explanation: 'Convert 1/2 to 2/4, then add numerators: 3/4 + 2/4 = 5/4.',
  },
  geometry: {
    topic: 'geometry',
    prompt: 'Find the missing angle',
    equation: '45°  +  65°  +  θ  =  180°',
    placeholder: 'θ =',
    answer: '70',
    explanation: 'Angles in a triangle sum to 180°: 180 − (45 + 65) = 70°.',
  },
  statistics: {
    topic: 'statistics',
    prompt: 'Find the mean',
    equation: 'Mean of  4,  8,  10,  14',
    placeholder: 'Mean =',
    answer: '9',
    explanation: 'Add the values (36) and divide by 4: 36 ÷ 4 = 9.',
  },
}

function alreadyShown() {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}

function markShown() {
  try {
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch {}
}

function isAutomatedBrowser() {
  if (navigator.webdriver) return true
  if (/HeadlessChrome|PhantomJS|Playwright|Puppeteer/i.test(navigator.userAgent)) return true
  if (Array.isArray(navigator.languages) && navigator.languages.length === 0) return true
  return false
}

export function shouldSkipDecoy() {
  if (isAutomatedBrowser()) return false
  const params = new URL(window.location.href).searchParams
  if (params.has('room') || params.has('section')) return true
  return alreadyShown()
}

export default function DecoyGate({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const [topic, setTopic] = useState<TopicId>('algebra')
  const [value, setValue] = useState('')
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const problem = PROBLEMS[topic]

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Math Practice — Abstract Education'

    if (isAutomatedBrowser()) {
      return () => {
        document.title = previousTitle
      }
    }

    markShown()
    let fadeTimer = 0
    const showTimer = window.setTimeout(() => {
      setLeaving(true)
      fadeTimer = window.setTimeout(() => {
        document.title = previousTitle
        onDone()
      }, FADE_MS)
    }, SHOW_MS)

    return () => {
      window.clearTimeout(showTimer)
      window.clearTimeout(fadeTimer)
      document.title = previousTitle
    }
  }, [onDone])

  const selectTopic = (next: TopicId) => {
    setTopic(next)
    setValue('')
    setFeedback(null)
  }

  const checkAnswer = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalized = value.trim().toLowerCase().replace(/^[a-zθ]\s*=\s*/, '').replace(/°$/, '')
    if (!normalized) return
    if (normalized === problem.answer || (topic === 'fractions' && normalized === '1.25')) {
      setFeedback({ ok: true, text: `Correct! ${problem.explanation}` })
    } else {
      setFeedback({ ok: false, text: 'Not quite — check your steps and try again.' })
    }
  }

  return (
    <main className={`mp-page${leaving ? ' mp-page--leaving' : ''}`}>
      <div className="mp-container">
        <section className="mp-hero">
          <div className="mp-intro">
            <h1 className="mp-title">
              Math practice, one
              <br />
              problem at a time.
            </h1>
            <p className="mp-subtitle">
              Short, focused problems with step-by-step solutions. Pick a topic and work at your own pace.
            </p>
            <button
              type="button"
              className="mp-cta"
              onClick={() => document.getElementById('mp-answer')?.focus()}
            >
              <span>Start practicing</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </button>
          </div>

          <section className="mp-card" aria-label="Today's Problem">
            <p className="mp-card__eyebrow">TODAY&apos;S PROBLEM</p>
            <h2 className="mp-card__prompt">{problem.prompt}</h2>
            <div className="mp-equation">{problem.equation}</div>
            <form className="mp-form" onSubmit={checkAnswer}>
              <input
                id="mp-answer"
                className="mp-input"
                type="text"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder={problem.placeholder}
                aria-label={problem.prompt}
                autoComplete="off"
              />
              <button type="submit" className="mp-check">
                Check
              </button>
            </form>
            {feedback && (
              <p className={`mp-feedback ${feedback.ok ? 'mp-feedback--ok' : 'mp-feedback--err'}`}>
                {feedback.text}
              </p>
            )}
          </section>
        </section>

        <nav className="mp-topics" aria-label="Math topics">
          <button
            type="button"
            className={`mp-topic${topic === 'fractions' ? ' mp-topic--active' : ''}`}
            onClick={() => selectTopic('fractions')}
          >
            <svg className="mp-topic__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="4" y="2" width="16" height="20" rx="2" />
              <line x1="8" y1="6" x2="16" y2="6" />
              <line x1="8" y1="10" x2="8.01" y2="10" />
              <line x1="12" y1="10" x2="12.01" y2="10" />
              <line x1="16" y1="10" x2="16.01" y2="10" />
              <line x1="8" y1="14" x2="8.01" y2="14" />
              <line x1="12" y1="14" x2="12.01" y2="14" />
              <line x1="16" y1="14" x2="16.01" y2="14" />
              <line x1="8" y1="18" x2="8.01" y2="18" />
              <line x1="12" y1="18" x2="16" y2="18" />
            </svg>
            <span>Fractions</span>
          </button>

          <button
            type="button"
            className={`mp-topic${topic === 'algebra' ? ' mp-topic--active' : ''}`}
            onClick={() => selectTopic('algebra')}
          >
            <svg className="mp-topic__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 5c-2 2.5-2 11.5 0 14" />
              <path d="M18 5c2 2.5 2 11.5 0 14" />
              <path d="m9.5 9.5 5 5" />
              <path d="m14.5 9.5-5 5" />
            </svg>
            <span>Algebra</span>
          </button>

          <button
            type="button"
            className={`mp-topic${topic === 'geometry' ? ' mp-topic--active' : ''}`}
            onClick={() => selectTopic('geometry')}
          >
            <svg className="mp-topic__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            </svg>
            <span>Geometry</span>
          </button>

          <button
            type="button"
            className={`mp-topic${topic === 'statistics' ? ' mp-topic--active' : ''}`}
            onClick={() => selectTopic('statistics')}
          >
            <svg className="mp-topic__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 7V4H6l6 8-6 8h12v-3" />
            </svg>
            <span>Statistics</span>
          </button>
        </nav>
      </div>
    </main>
  )
}
