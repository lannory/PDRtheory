/**
 * Small SVG chart over days: a line (with gaps for empty days) or columns.
 * One series per chart (no legend: the title names it). Hover/focus shows a
 * crosshair and a tooltip; arrow keys move between days.
 */
import { useEffect, useRef, useState } from 'react'

export interface DayValue {
  /** YYYY-MM-DD */
  day: string
  value: number | null
}

interface Props {
  kind: 'line' | 'bar'
  data: DayValue[]
  /** Accessible name / description of the chart. */
  label: string
  format: (v: number) => string
  /** Fixed y domain top (e.g. 1 for 100%); otherwise derived from data. */
  yMax?: number
  height?: number
}

const M = { top: 12, right: 12, bottom: 26, left: 44 }

/** Round tick step (1, 2 or 5 × 10^k) giving about `count` intervals up to v. */
function niceStep(v: number, count: number): number {
  const raw = Math.max(v, 1) / count
  const p = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return Math.max(1, m * p)
  return 10 * p
}

const shortDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`
const longDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'long' })

export function DayChart({ kind, data, label, format, yMax, height = 190 }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [active, setActive] = useState<number | null>(null)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = data.length
  const innerW = width - M.left - M.right
  const innerH = height - M.top - M.bottom
  const dataMax = Math.max(0, ...data.map((d) => d.value ?? 0))
  const step = yMax ? yMax / 4 : niceStep(dataMax, 4)
  const top = yMax ?? Math.max(step, Math.ceil(dataMax / step) * step)
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  const band = innerW / Math.max(1, n)
  const x = (i: number) => M.left + band * (i + 0.5)
  const y = (v: number) => M.top + innerH - (v / top) * innerH

  // line segments broken at days without data
  const segments: string[] = []
  let cur = ''
  data.forEach((d, i) => {
    if (d.value === null) {
      if (cur) segments.push(cur)
      cur = ''
    } else cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`
  })
  if (cur) segments.push(cur)

  const barW = Math.max(2, Math.min(24, band - 2))
  const barPath = (i: number, v: number) => {
    const h = Math.max(0, (v / top) * innerH)
    if (h <= 0) return ''
    const r = Math.min(4, h, barW / 2)
    const x0 = x(i) - barW / 2
    const y0 = M.top + innerH - h
    const yb = M.top + innerH
    return `M${x0},${yb}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + barW - r}Q${x0 + barW},${y0} ${x0 + barW},${y0 + r}V${yb}Z`
  }

  const labelIdx = n <= 1 ? [0] : [...new Set([0, Math.floor((n - 1) / 2), n - 1])]
  const indexAt = (clientX: number) => {
    const rect = wrap.current!.getBoundingClientRect()
    const i = Math.floor((clientX - rect.left - M.left) / band)
    return Math.max(0, Math.min(n - 1, i))
  }

  const act = active !== null ? data[active] : null
  const tipLeft = active !== null ? Math.min(Math.max(x(active), 70), width - 70) : 0

  return (
    <div ref={wrap} className="chart">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={(e) => setActive(indexAt(e.clientX))}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive(n - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n - 1) - 1))
          else if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? 0) + 1))
          else return
          e.preventDefault()
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className="chart-grid" />
            <text x={M.left - 8} y={y(t)} className="chart-tick" textAnchor="end" dominantBaseline="middle">
              {format(t)}
            </text>
          </g>
        ))}
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={height - 8} className="chart-tick" textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}>
            {shortDay(data[i].day)}
          </text>
        ))}

        {kind === 'bar' &&
          data.map((d, i) => (d.value ? <path key={d.day} d={barPath(i, d.value)} className={`chart-bar ${active === i ? 'active' : ''}`} /> : null))}

        {kind === 'line' && active !== null && <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} className="chart-crosshair" />}
        {kind === 'line' && segments.map((s) => <path key={s} d={s} className="chart-line" />)}
        {kind === 'line' &&
          data.map((d, i) =>
            d.value === null ? null : <circle key={d.day} cx={x(i)} cy={y(d.value)} r={active === i ? 5.5 : 4} className="chart-dot" />,
          )}
      </svg>
      {act && (
        <div className="chart-tip" style={{ left: tipLeft }} role="status">
          <strong>{act.value === null ? 'немає відповідей' : format(act.value)}</strong>
          <span>{longDay(act.day)}</span>
        </div>
      )}
    </div>
  )
}
