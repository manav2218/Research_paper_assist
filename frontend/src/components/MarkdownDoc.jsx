// Shared markdown renderer for the explainer (result view and live stream).
// Fenced ```chart blocks become inline SVG/HTML charts; anything that
// doesn't parse as a valid chart spec falls back to a plain code block so
// no content is ever lost.
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import SimpleChart, { parseChartSpec } from './SimpleChart.jsx'

function CodeBlock({ className, children, ...props }) {
  if (/language-chart/.test(className || '')) {
    const raw = String(children).trim()
    const spec = parseChartSpec(raw)
    if (spec) return <SimpleChart spec={spec} />
    // While streaming, the JSON is incomplete — show a quiet placeholder
    // instead of flashing raw JSON. A block that *looks* finished but still
    // doesn't parse falls through to a code block so no data is lost.
    if (!raw.endsWith('}')) {
      return <span className="chart-pending">📊 chart loading…</span>
    }
  }
  return (
    <code className={className} {...props}>
      {children}
    </code>
  )
}

export default function MarkdownDoc({ children }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ code: CodeBlock }}>
      {children}
    </ReactMarkdown>
  )
}
