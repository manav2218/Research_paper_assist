// Renders the generated explainer with meta chips (pages, mode, OCR use)
// and the actions: export to PDF, copy raw Markdown, start over.
import { useRef, useState } from 'react'
import { exportToPdf } from '../exportPdf.js'
import ChatPanel from './ChatPanel.jsx'
import MarkdownDoc from './MarkdownDoc.jsx'

export default function ResultView({ markdown, meta, onReset }) {
  const contentRef = useRef(null)
  const [copied, setCopied] = useState(false)

  // Hands the already-rendered HTML (not the raw Markdown) to the print
  // window, so the PDF matches exactly what's on screen.
  const handleExport = () => {
    if (contentRef.current) {
      exportToPdf(contentRef.current.innerHTML, meta?.title)
    }
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      alert('Could not access the clipboard.')
    }
  }

  const usage = meta?.usage
  const chips = [
    meta?.pages ? `${meta.pages} pages` : null,
    meta?.mode === 'dynamic' ? 'Adaptive outline' : 'Classic outline',
    meta?.ocr_pages ? `OCR on ${meta.ocr_pages} page(s)` : null,
    meta?.figures_ocr ? `${meta.figures_ocr} figure(s) read` : null,
    meta?.condensed ? 'Condensed (long paper)' : null,
    usage?.input_tokens
      ? `${((usage.input_tokens + usage.output_tokens) / 1000).toFixed(1)}k tokens · ~$${usage.cost.toFixed(4)}`
      : null,
  ].filter(Boolean)

  return (
    <div className="result-wrap">
      <div className="result-bar">
        <div className="result-chips">
          {chips.map((chip) => (
            <span className="chip" key={chip}>
              {chip}
            </span>
          ))}
        </div>
        <div className="result-actions">
          <button className="ghost-btn" onClick={onReset}>
            ← Another paper
          </button>
          <button className="ghost-btn" onClick={handleCopy}>
            {copied ? 'Copied ✓' : 'Copy Markdown'}
          </button>
          <button className="cta small" onClick={handleExport}>
            Export to PDF
          </button>
        </div>
      </div>

      <article className="markdown-body" ref={contentRef}>
        <MarkdownDoc>{markdown}</MarkdownDoc>
      </article>

      <ChatPanel paperId={meta?.paper_id} />
    </div>
  )
}
