// Renders the ```chart JSON blocks the LLM emits into small inline charts.
// Single-series only by design: identity lives in the labels, so one
// validated hue is correct (no legend needed). Everything is styled inline
// so charts survive the innerHTML copy that PDF export does.

const MARK = '#0f8a68' // validated: chroma, lightness band, 3:1 on white
const INK = '#21201b'
const MUTED = '#85806f'
const GRID = '#e9e4d8'

export function parseChartSpec(raw) {
  let spec
  try {
    spec = JSON.parse(raw)
  } catch {
    return null
  }
  if (!spec || (spec.type !== 'bar' && spec.type !== 'line')) return null
  if (!Array.isArray(spec.data) || spec.data.length < 1 || spec.data.length > 12) {
    return null
  }
  const data = spec.data
    .filter((d) => d && typeof d.label === 'string' && Number.isFinite(Number(d.value)))
    .map((d) => ({ label: d.label, value: Number(d.value) }))
  if (data.length < 1) return null
  return { type: spec.type, title: spec.title || '', unit: spec.unit || '', data }
}

const wrapStyle = {
  margin: '1.4em 0',
  padding: '18px 20px',
  border: `1px solid ${GRID}`,
  borderRadius: 12,
  background: '#fdfcf9',
  breakInside: 'avoid',
}

function ChartTitle({ title, unit }) {
  if (!title && !unit) return null
  return (
    <div style={{ fontSize: '0.88rem', fontWeight: 600, color: INK, marginBottom: 12 }}>
      {title}
      {unit && (
        <span style={{ color: MUTED, fontWeight: 500 }}> ({unit})</span>
      )}
    </div>
  )
}

function formatValue(value) {
  return Math.abs(value) >= 1000
    ? value.toLocaleString()
    : String(Math.round(value * 100) / 100)
}

function BarChart({ spec }) {
  // Bars are scaled to the max value with a zero baseline; negatives are
  // rare in "key numbers" and render as zero-width bars with their real
  // value still printed beside them.
  const max = Math.max(...spec.data.map((d) => d.value), 0) || 1
  return (
    <figure style={wrapStyle} role="img" aria-label={spec.title || 'Bar chart'}>
      <ChartTitle title={spec.title} unit={spec.unit} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {spec.data.map((d) => (
          <div
            key={d.label}
            title={`${d.label}: ${formatValue(d.value)}${spec.unit ? ' ' + spec.unit : ''}`}
            style={{ display: 'flex', alignItems: 'center', gap: 10 }}
          >
            <span
              style={{
                flex: '0 0 34%',
                fontSize: '0.8rem',
                color: INK,
                textAlign: 'right',
                lineHeight: 1.25,
              }}
            >
              {d.label}
            </span>
            <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 7 }}>
              <span
                style={{
                  width: `${Math.max((Math.max(d.value, 0) / max) * 100, 0.5)}%`,
                  height: 15,
                  background: MARK,
                  borderRadius: '0 4px 4px 0', // rounded data-end, square baseline
                  boxShadow: '0 0 0 2px #fdfcf9', // 2px surface gap between marks
                }}
              />
              <span
                style={{
                  fontSize: '0.78rem',
                  color: MUTED,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {formatValue(d.value)}
              </span>
            </span>
          </div>
        ))}
      </div>
    </figure>
  )
}

function LineChart({ spec }) {
  const W = 560
  const H = 200
  const PAD = { top: 16, right: 24, bottom: 34, left: 46 }
  const values = spec.data.map((d) => d.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const lo = min - span * 0.08
  const hi = max + span * 0.08

  const x = (i) =>
    PAD.left +
    (spec.data.length === 1
      ? (W - PAD.left - PAD.right) / 2
      : (i * (W - PAD.left - PAD.right)) / (spec.data.length - 1))
  const y = (v) => PAD.top + ((hi - v) / (hi - lo)) * (H - PAD.top - PAD.bottom)

  const path = spec.data
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`)
    .join(' ')

  // Keep the x axis readable: show at most ~6 tick labels.
  const step = Math.ceil(spec.data.length / 6)

  return (
    <figure style={wrapStyle} role="img" aria-label={spec.title || 'Line chart'}>
      <ChartTitle title={spec.title} unit={spec.unit} />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        {/* recessive grid: just the min and max value lines */}
        {[max, min].map((v) => (
          <g key={v}>
            <line
              x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)}
              stroke={GRID} strokeWidth="1"
            />
            <text
              x={PAD.left - 8} y={y(v) + 3.5} textAnchor="end"
              fontSize="10.5" fill={MUTED}
            >
              {formatValue(v === max ? max : min)}
            </text>
          </g>
        ))}
        <path d={path} fill="none" stroke={MARK} strokeWidth="2" strokeLinejoin="round" />
        {spec.data.map((d, i) => (
          <g key={d.label + i}>
            <circle
              cx={x(i)} cy={y(d.value)} r="4"
              fill={MARK} stroke="#fdfcf9" strokeWidth="2"
            >
              <title>{`${d.label}: ${formatValue(d.value)}${spec.unit ? ' ' + spec.unit : ''}`}</title>
            </circle>
            {/* selective direct labels: first and last point only */}
            {(i === 0 || i === spec.data.length - 1) && (
              <text
                x={x(i)} y={y(d.value) - 9} textAnchor="middle"
                fontSize="10.5" fontWeight="600" fill={INK}
              >
                {formatValue(d.value)}
              </text>
            )}
            {i % step === 0 && (
              <text
                x={x(i)} y={H - 10} textAnchor="middle"
                fontSize="10.5" fill={MUTED}
              >
                {d.label.length > 12 ? d.label.slice(0, 11) + '…' : d.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  )
}

export default function SimpleChart({ spec }) {
  return spec.type === 'bar' ? <BarChart spec={spec} /> : <LineChart spec={spec} />
}
