// Single-page app with a three-phase state machine:
//   idle    → landing page with the upload panel
//   working → live pipeline progress (streamed from the backend)
//   done    → rendered explainer with export/copy actions
import { useEffect, useRef, useState } from 'react'
import MarkdownDoc from './components/MarkdownDoc.jsx'
import UploadPanel from './components/UploadPanel.jsx'
import ProgressView from './components/ProgressView.jsx'
import ResultView from './components/ResultView.jsx'
import { analyzeUpload, analyzeUrl, fetchHealth } from './api.js'

const STEPS = [
  {
    n: '01',
    title: 'Drop in a paper',
    text: 'Upload a PDF or paste a link from arXiv, PubMed Central, or anywhere else. Scanned papers are read with OCR.',
  },
  {
    n: '02',
    title: 'The agent goes to work',
    text: 'Guardrails confirm it’s a genuine, safe research paper. Long papers are condensed section-by-section so no tokens are wasted.',
  },
  {
    n: '03',
    title: 'Read it in plain English',
    text: 'You get a clean, structured explainer — jargon defined, numbers translated, figures described — ready to export as a PDF.',
  },
]

const FEATURES = [
  {
    icon: '🛡️',
    title: 'Guardrails first',
    text: 'Every document is screened before analysis — invoices, resumes, and unsafe content are politely turned away.',
  },
  {
    icon: '🔀',
    title: 'Two outline styles',
    text: 'Choose the same trusted structure every time, or let the AI design sections to fit the paper’s domain and depth.',
  },
  {
    icon: '👁️',
    title: 'Reads figures too',
    text: 'Tesseract OCR pulls text out of charts, graphs, and scanned pages so the explainer doesn’t miss what the figures say.',
  },
  {
    icon: '⚡',
    title: 'Token-efficient',
    text: 'Short papers go to the model in one pass. Long ones are condensed in parallel first — quality output without burning tokens.',
  },
]

export default function App() {
  const [phase, setPhase] = useState('idle') // idle | working | done
  const [progress, setProgress] = useState({ stage: 'ingest', message: '' })
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [health, setHealth] = useState(null)
  const workRef = useRef(null)

  // The explainer streaming in live. Tokens accumulate in a ref and are
  // flushed to state on a timer — re-parsing the markdown on every single
  // token would make long documents janky.
  const draftRef = useRef('')
  const [draft, setDraft] = useState('')

  useEffect(() => {
    if (phase !== 'working') return
    const id = setInterval(() => {
      if (draftRef.current !== draft) setDraft(draftRef.current)
    }, 150)
    return () => clearInterval(id)
  }, [phase, draft])

  // Ping the backend once so we can warn about a missing server/API key
  // before the user wastes an upload.
  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => setHealth({ status: 'down' }))
  }, [])

  useEffect(() => {
    if (phase === 'done') {
      // The landing sections unmount in this phase, so the result already
      // sits at the top — jump there so the paper title is fully visible.
      window.scrollTo({ top: 0, behavior: 'auto' })
    } else if (phase === 'working' && workRef.current) {
      workRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [phase])

  // Called by UploadPanel with either {file, mode} or {url, mode}.
  const handleSubmit = async ({ file, url, mode }) => {
    setError('')
    setResult(null)
    setPhase('working')
    setProgress({ stage: 'ingest', message: '' })
    draftRef.current = ''
    setDraft('')
    const onProgress = (event) =>
      setProgress({ stage: event.stage, message: event.message })
    const onDelta = (text) => {
      draftRef.current += text
    }
    try {
      const outcome = file
        ? await analyzeUpload(file, mode, onProgress, onDelta)
        : await analyzeUrl(url, mode, onProgress, onDelta)
      setResult(outcome)
      setPhase('done')
    } catch (err) {
      setError(err.message || 'Something went wrong.')
      setPhase('idle')
    } finally {
      draftRef.current = ''
      setDraft('')
    }
  }

  const reset = () => {
    setPhase('idle')
    setResult(null)
    setError('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const backendWarning =
    health && health.status === 'down'
      ? 'The backend isn’t reachable. Start it with: uvicorn app.main:app --reload (in ./backend).'
      : health && !health.openai_key_configured
        ? 'The backend is running but OPENAI_API_KEY isn’t set — analysis will fail until you add it to backend/.env.'
        : ''

  return (
    <div className="page">
      <header className="nav">
        <div className="nav-inner">
          <span className="logo">
            <span className="logo-mark" aria-hidden>
              ¶
            </span>
            PlainPaper
          </span>
          <nav className="nav-links">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a className="nav-cta" href="#upload">
              Try it
            </a>
          </nav>
        </div>
      </header>

      <main>
        {phase === 'idle' && (
          <>
            <section className="hero">
              <span className="badge">AI research explainer · powered by LangGraph</span>
              <h1>
                Read any research paper.
                <br />
                <em>Understand every word.</em>
              </h1>
              <p className="hero-sub">
                Drop in a paper from arXiv, PubMed, or your desktop and get a
                clear, plain-English breakdown — the ideas, the methods, the
                results, and why they matter. No PhD required.
              </p>
              {backendWarning && <div className="warn-banner">{backendWarning}</div>}
              {error && <div className="error-banner">{error}</div>}
              <UploadPanel onSubmit={handleSubmit} disabled={false} />
              <p className="hero-footnote">
                Papers are analyzed on your own backend with your own OpenAI
                key. Nothing is stored.
              </p>
            </section>

            <section className="how" id="how">
              <h2 className="section-title">From dense to digestible in three steps</h2>
              <div className="steps">
                {STEPS.map((step) => (
                  <div className="step-card" key={step.n}>
                    <span className="step-number">{step.n}</span>
                    <h3>{step.title}</h3>
                    <p>{step.text}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="features" id="features">
              <h2 className="section-title">Built like an agent, not a chatbot</h2>
              <div className="feature-grid">
                {FEATURES.map((feature) => (
                  <div className="feature-card" key={feature.title}>
                    <span className="feature-icon" aria-hidden>
                      {feature.icon}
                    </span>
                    <h3>{feature.title}</h3>
                    <p>{feature.text}</p>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        <div ref={workRef}>
          {phase === 'working' && (
            <section className="work-section">
              {/* Once compose tokens start streaming, swap the tall stepper
                  for a slim status line so the live document takes over. */}
              {draft ? (
                <div className="live-status">
                  <span className="spinner" aria-hidden />
                  Writing your explainer live…
                </div>
              ) : (
                <ProgressView stage={progress.stage} message={progress.message} />
              )}
              {draft && (
                <div className="result-wrap live-doc">
                  <article className="markdown-body streaming">
                    <MarkdownDoc>{draft}</MarkdownDoc>
                  </article>
                </div>
              )}
            </section>
          )}
          {phase === 'done' && result && (
            <section className="work-section">
              <ResultView
                markdown={result.markdown}
                meta={result.meta}
                onReset={reset}
              />
            </section>
          )}
        </div>
      </main>

      <footer className="footer">
        <span>PlainPaper — research papers in plain English.</span>
        <span className="footer-dim">
          FastAPI · LangGraph · React · Tesseract OCR
        </span>
      </footer>
    </div>
  )
}
