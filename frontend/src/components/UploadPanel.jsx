// Upload card: PDF-file / paste-a-link tabs, the fixed-vs-dynamic outline
// toggle, and the submit button. Calls onSubmit({file|url, mode}).
import { useRef, useState } from 'react'

const MODES = [
  {
    id: 'fixed',
    name: 'Classic outline',
    blurb:
      'Every paper gets the same trusted structure — TL;DR, background, methods, findings, glossary.',
  },
  {
    id: 'dynamic',
    name: 'Adaptive outline',
    blurb:
      'The AI designs sections to fit this paper’s domain, complexity, and length.',
  },
]

export default function UploadPanel({ onSubmit, disabled }) {
  const [tab, setTab] = useState('file')
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState('')
  const [mode, setMode] = useState('fixed')
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef(null)

  // Shared by the file picker and drag-and-drop; PDFs only.
  const acceptFile = (candidate) => {
    if (!candidate) return
    if (!candidate.name.toLowerCase().endsWith('.pdf')) {
      alert('Please choose a PDF file.')
      return
    }
    setFile(candidate)
  }

  const canSubmit =
    !disabled && (tab === 'file' ? Boolean(file) : url.trim().length > 8)

  const submit = () => {
    if (!canSubmit) return
    onSubmit(tab === 'file' ? { file, mode } : { url: url.trim(), mode })
  }

  return (
    <div className="upload-card" id="upload">
      <div className="tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'file'}
          className={tab === 'file' ? 'tab active' : 'tab'}
          onClick={() => setTab('file')}
        >
          Upload a PDF
        </button>
        <button
          role="tab"
          aria-selected={tab === 'url'}
          className={tab === 'url' ? 'tab active' : 'tab'}
          onClick={() => setTab('url')}
        >
          Paste a link
        </button>
      </div>

      {tab === 'file' ? (
        <div
          className={dragOver ? 'dropzone drag-over' : 'dropzone'}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            acceptFile(e.dataTransfer.files?.[0])
          }}
          onClick={() => fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(e) => acceptFile(e.target.files?.[0])}
          />
          <div className="dropzone-icon" aria-hidden>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="12" y1="17" x2="12" y2="11" />
              <polyline points="9.5 13.5 12 11 14.5 13.5" />
            </svg>
          </div>
          {file ? (
            <>
              <p className="dropzone-title">{file.name}</p>
              <p className="dropzone-sub">
                {(file.size / 1024 / 1024).toFixed(1)} MB — click to choose a
                different file
              </p>
            </>
          ) : (
            <>
              <p className="dropzone-title">
                Drop your paper here, or <span className="link-ish">browse</span>
              </p>
              <p className="dropzone-sub">PDF up to 25 MB — scanned papers OK (OCR)</p>
            </>
          )}
        </div>
      ) : (
        <div className="url-zone">
          <input
            className="url-input"
            type="url"
            placeholder="https://arxiv.org/abs/1706.03762  or a direct PDF link"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <p className="url-hint">
            Works with arXiv abstract pages, PubMed Central articles, and any
            direct PDF link.
          </p>
        </div>
      )}

      <div className="mode-section">
        <p className="mode-label">How should the explainer be structured?</p>
        <div className="mode-toggle" role="radiogroup">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={mode === m.id}
              className={mode === m.id ? 'mode-option selected' : 'mode-option'}
              onClick={() => setMode(m.id)}
            >
              <span className="mode-radio" aria-hidden />
              <span>
                <span className="mode-name">{m.name}</span>
                <span className="mode-blurb">{m.blurb}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <button className="cta" disabled={!canSubmit} onClick={submit}>
        Explain this paper
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      </button>
    </div>
  )
}
