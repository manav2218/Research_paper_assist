// Vertical stepper mirroring the backend pipeline. `stage` (from progress
// events) marks the active step; earlier steps render as done, and the
// active step's detail line is replaced by the live backend message.
const STAGES = [
  { id: 'ingest', label: 'Reading the paper', detail: 'Extracting text, running OCR where needed' },
  { id: 'guardrails', label: 'Guardrail checks', detail: 'Confirming it’s a safe, genuine research paper' },
  { id: 'prepare', label: 'Preparing content', detail: 'Condensing long papers to save tokens' },
  { id: 'compose', label: 'Writing the explainer', detail: 'Plain language, structured sections' },
]

export default function ProgressView({ stage, message }) {
  const currentIndex = Math.max(
    0,
    STAGES.findIndex((s) => s.id === stage),
  )

  return (
    <div className="progress-card">
      <h2 className="progress-heading">Working on your paper…</h2>
      <ol className="stage-list">
        {STAGES.map((s, i) => {
          const state =
            i < currentIndex ? 'done' : i === currentIndex ? 'active' : 'todo'
          return (
            <li key={s.id} className={`stage ${state}`}>
              <span className="stage-marker" aria-hidden>
                {state === 'done' ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : state === 'active' ? (
                  <span className="spinner" />
                ) : (
                  i + 1
                )}
              </span>
              <span>
                <span className="stage-label">{s.label}</span>
                <span className="stage-detail">
                  {state === 'active' && message ? message : s.detail}
                </span>
              </span>
            </li>
          )
        })}
      </ol>
      <p className="progress-note">
        This usually takes 20–60 seconds depending on the paper’s length.
      </p>
    </div>
  )
}
