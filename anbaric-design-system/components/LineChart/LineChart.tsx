import './LineChart.css'
import { useState, type HTMLAttributes, type MouseEvent } from 'react'

export interface LinePoint {
  x: number
  y: number
}

export interface LineSeries {
  /** What the line is, shown in the legend and the tooltip. */
  label: string
  /** Its points, in order of x. Series need not share their x values. */
  points: LinePoint[]
  /** The line's colour. Defaults to the categorical order, by position. */
  color?: string
}

export interface LineChartProps extends HTMLAttributes<HTMLDivElement> {
  series: LineSeries[]
  /** What x is, such as "Step", shown as the tooltip's heading with the value. */
  xLabel?: string
  /** How values are written on the axis and in the tooltip. */
  formatValue?: (value: number) => string
  /** Height of the plot in pixels. Defaults to 160. */
  height?: number
}

/* Three hues in a fixed order, validated against each other for colour-blind
   separation; a fourth line folds back to the first with a dash, so it is never
   colour alone. */
const CATEGORICAL = ['var(--color-sequence-2)', 'var(--color-primary)', 'var(--color-magister)']

const PADDING = 0.08

const defaultFormat = (value: number) =>
  Math.abs(value) >= 1000 || value === 0 ? value.toLocaleString() : Number(value.toPrecision(3)).toString()

/**
 * LineChart — one to a few lines over a shared x, such as a model's loss and
 * validation loss over its training steps. Unstacked, on one y scale fitted to
 * the values rather than starting at zero. Inline SVG with no charting library.
 * Hovering shows a crosshair and each line's nearest value; a legend appears
 * once there are two or more lines. Pass an aria-label describing the lines.
 */
export function LineChart({ series, xLabel = 'Step', formatValue = defaultFormat, height = 160, className, ...rest }: LineChartProps) {
  const [hoveredX, setHoveredX] = useState<number | undefined>(undefined)

  const lines = series
    .filter((each) => each.points.length > 0)
    .map((each, index) => ({
      ...each,
      color: each.color ?? CATEGORICAL[index % CATEGORICAL.length],
      dashed: index >= CATEGORICAL.length,
    }))
  const all = lines.flatMap((line) => line.points)
  const xs = all.map((point) => point.x)
  const ys = all.map((point) => point.y)
  const [xMin, xMax] = [Math.min(...xs), Math.max(...xs)]
  const [yLow, yHigh] = [Math.min(...ys), Math.max(...ys)]
  const pad = (yHigh - yLow || Math.abs(yHigh) || 1) * PADDING
  const [yMin, yMax] = [yLow - pad, yHigh + pad]

  const xOf = (x: number) => (xMax > xMin ? ((x - xMin) / (xMax - xMin)) * 100 : 50)
  const yOf = (y: number) => 100 - ((y - yMin) / (yMax - yMin)) * 100

  const nearest = (points: LinePoint[], x: number) =>
    points.reduce((best, point) => (Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best), points[0])

  const hover = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const fraction = box.width > 0 ? Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) : 0
    setHoveredX(nearest(all, xMin + fraction * (xMax - xMin)).x)
  }

  if (lines.length === 0) return null

  const at = hoveredX === undefined ? undefined : xOf(hoveredX)

  return (
    <div className={['ds-line-chart', className].filter(Boolean).join(' ')} {...rest}>
      <div className="ds-line-chart__frame">
        <div className="ds-line-chart__axis" aria-hidden="true" style={{ height }}>
          <span>{formatValue(yHigh)}</span>
          <span>{formatValue(yLow)}</span>
        </div>
        <div
          className="ds-line-chart__plot"
          style={{ height }}
          role="img"
          onMouseMove={hover}
          onMouseLeave={() => setHoveredX(undefined)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {lines.map((line) => (
              <polyline
                key={line.label}
                className="ds-line-chart__line"
                points={line.points.map((point) => `${xOf(point.x)},${yOf(point.y)}`).join(' ')}
                stroke={line.color}
                strokeDasharray={line.dashed ? '6 4' : undefined}
              />
            ))}
          </svg>

          {hoveredX !== undefined && at !== undefined && (
            <>
              <div className="ds-line-chart__crosshair" style={{ left: `${at}%` }} />
              {lines.map((line) => {
                const point = nearest(line.points, hoveredX)
                return (
                  <span
                    key={line.label}
                    className="ds-line-chart__marker"
                    style={{ left: `${xOf(point.x)}%`, top: `${yOf(point.y)}%`, background: line.color }}
                  />
                )
              })}
              <div
                className={['ds-line-chart__tooltip', at > 50 ? 'ds-line-chart__tooltip--left' : ''].filter(Boolean).join(' ')}
                style={{ left: `${at}%` }}
              >
                <p className="ds-line-chart__tooltip-heading">
                  {xLabel} {hoveredX.toLocaleString()}
                </p>
                {lines.map((line) => (
                  <p key={line.label} className="ds-line-chart__tooltip-row">
                    <span className="ds-line-chart__swatch" style={{ background: line.color }} />
                    <span>{line.label}</span>
                    <strong>{formatValue(nearest(line.points, hoveredX).y)}</strong>
                  </p>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="ds-line-chart__range" aria-hidden="true">
        <span>
          {xLabel} {xMin.toLocaleString()}
        </span>
        <span>{xMax.toLocaleString()}</span>
      </div>

      {lines.length > 1 && (
        <ul className="ds-line-chart__legend">
          {lines.map((line) => (
            <li key={line.label}>
              <span
                className={['ds-line-chart__key', line.dashed ? 'ds-line-chart__key--dashed' : ''].filter(Boolean).join(' ')}
                style={{ color: line.color }}
              />
              {line.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
