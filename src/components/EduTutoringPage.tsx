import { useEffect, useState } from 'react'
import './EduTutoringPage.css'

type Category = 'All' | 'Math' | 'Science' | 'Humanities' | 'Test Prep'

interface StudyModule {
  id: string
  title: string
  category: Exclude<Category, 'All'>
  grade: string
  lessons: number
  summary: string
}

const MODULES: readonly StudyModule[] = [
  {
    id: 'alg2',
    title: 'Algebra II & Functions',
    category: 'Math',
    grade: 'Grades 9–11',
    lessons: 24,
    summary: 'Polynomials, exponential growth, logarithms, and graphing transformations with worked examples.',
  },
  {
    id: 'calc',
    title: 'AP Calculus AB Foundations',
    category: 'Math',
    grade: 'Grades 11–12',
    lessons: 18,
    summary: 'Limits, continuity, derivative rules, optimization, and definite integrals aligned to College Board units.',
  },
  {
    id: 'bio',
    title: 'Cellular Biology & Genetics',
    category: 'Science',
    grade: 'Grades 9–12',
    lessons: 21,
    summary: 'Mitosis, meiosis, transcription, Punnett squares, and NGSS-aligned lab report templates.',
  },
  {
    id: 'chem',
    title: 'Stoichiometry & Chemical Bonding',
    category: 'Science',
    grade: 'Grades 10–12',
    lessons: 16,
    summary: 'Balancing equations, molar ratios, VSEPR geometry, and thermochemistry practice sets.',
  },
  {
    id: 'writing',
    title: 'Analytical Essay & Thesis Workshop',
    category: 'Humanities',
    grade: 'Grades 8–12',
    lessons: 14,
    summary: 'Claim-evidence-reasoning outlines, MLA/APA citation guides, and peer-review rubrics.',
  },
  {
    id: 'sat',
    title: 'Digital SAT Math & Reading Prep',
    category: 'Test Prep',
    grade: 'Grades 10–12',
    lessons: 20,
    summary: 'Timed adaptive drills, linear systems shortcuts, and evidence-based reading strategies.',
  },
]

const CATEGORIES: readonly Category[] = ['All', 'Math', 'Science', 'Humanities', 'Test Prep']

const PRACTICE_CHOICES = [
  { id: 'a', label: 'x = 2', correct: false },
  { id: 'b', label: 'x = 4', correct: true },
  { id: 'c', label: 'x = 6', correct: false },
  { id: 'd', label: 'x = 8', correct: false },
] as const

export function EduTutoringPage() {
  const [category, setCategory] = useState<Category>('All')
  const [picked, setPicked] = useState<string | null>(null)
  const [booked, setBooked] = useState(false)

  useEffect(() => {
    const prevTitle = document.title
    document.title = 'Northstar Learning — Free K-12 Tutoring & Study Guides'
    return () => {
      document.title = prevTitle
    }
  }, [])

  const visible = category === 'All' ? MODULES : MODULES.filter((m) => m.category === category)
  const selectedChoice = PRACTICE_CHOICES.find((c) => c.id === picked)

  return (
    <div className="edu-shell">
      <header className="edu-nav">
        <div className="edu-nav__inner">
          <div className="edu-brand">
            <span className="edu-brand__mark" aria-hidden="true">N</span>
            <div>
              <strong>Northstar Learning</strong>
              <span>K-12 Tutoring &amp; Curriculum Lab</span>
            </div>
          </div>
          <nav className="edu-links" aria-label="Academic sections">
            <a href="#subjects">Study Guides</a>
            <a href="#practice">Daily Practice</a>
            <a href="#hours">Tutoring Hours</a>
          </nav>
          <button
            type="button"
            className="edu-btn edu-btn--primary"
            onClick={() => setBooked(true)}
          >
            {booked ? 'Session Requested' : 'Book Free Tutor'}
          </button>
        </div>
      </header>

      <main className="edu-main">
        <section className="edu-hero">
          <span className="edu-pill">Common Core &amp; NGSS Aligned · 2026–2027</span>
          <h1>Structured 1-on-1 Tutoring &amp; Guided Practice for Every Classroom</h1>
          <p>
            Free after-school homework support, standards-aligned study guides, and step-by-step practice sets
            for middle and high school students and educators.
          </p>
          <div className="edu-metrics">
            <div><strong>42,000+</strong><span>Practice problems</span></div>
            <div><strong>Mon–Fri</strong><span>3:00 PM – 8:00 PM ET live tutors</span></div>
            <div><strong>100% Free</strong><span>No account required to study</span></div>
          </div>
        </section>

        <section id="subjects" className="edu-section">
          <div className="edu-section__head">
            <div>
              <h2>Subject Study Guides</h2>
              <p>Browse self-paced review units and printable classroom worksheets.</p>
            </div>
            <div className="edu-tabs" role="tablist" aria-label="Filter by subject">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={category === cat}
                  className={`edu-tab ${category === cat ? 'edu-tab--active' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="edu-grid">
            {visible.map((mod) => (
              <article key={mod.id} className="edu-card">
                <div className="edu-card__meta">
                  <span className="edu-badge">{mod.category}</span>
                  <span>{mod.grade}</span>
                </div>
                <h3>{mod.title}</h3>
                <p>{mod.summary}</p>
                <div className="edu-card__foot">
                  <span>{mod.lessons} guided lessons</span>
                  <a href="#practice">Open practice →</a>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="practice" className="edu-practice">
          <div className="edu-practice__card">
            <span className="edu-badge">Daily Warm-Up · Algebra I</span>
            <h2>Quick Practice Check</h2>
            <p className="edu-question">
              Solve for <strong>x</strong>: <code>3(x - 2) + 5 = 11</code>
            </p>
            <div className="edu-choices">
              {PRACTICE_CHOICES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`edu-choice ${picked === c.id ? (c.correct ? 'is-right' : 'is-wrong') : ''}`}
                  onClick={() => setPicked(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {selectedChoice && (
              <p className={`edu-feedback ${selectedChoice.correct ? 'is-right' : 'is-wrong'}`}>
                {selectedChoice.correct
                  ? 'Correct! Subtract 5 from both sides to get 3(x - 2) = 6, divide by 3 to get x - 2 = 2, so x = 4.'
                  : 'Not quite — try subtracting 5 from both sides first: 3(x - 2) = 6, then divide both sides by 3.'}
              </p>
            )}
          </div>
        </section>
      </main>

      <footer id="hours" className="edu-footer">
        <div className="edu-footer__inner">
          <span>© 2026 Northstar Learning Initiative · Open Educational Resource</span>
          <span>Live Tutor Desk: Mon–Fri 3:00 PM – 8:00 PM ET · FERPA &amp; COPPA Compliant</span>
        </div>
      </footer>
    </div>
  )
}
