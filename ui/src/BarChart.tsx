import type { CSSProperties } from 'react'
import { ChartFrame, Legend, seriesColor, useWidth } from './ChartFrame'
import { columnsOf, type Points, ranked, scale } from './chart-data'
import { formatNumber } from './format'
import { type Area, Plot, plotHeight } from './Plot'
import { text } from './text'
import type { ChartProps, NumberFormat } from './types'

const mostBars = 20
const thickest = 24

/** Square on the zero line, rounded at the other end. */
function column(x: number, w: number, zero: number, end: number): string {
  const r = Math.min(4, w / 2, Math.abs(end - zero))
  const back = end < zero ? r : -r
  return `M${x} ${zero}V${end + back}Q${x} ${end} ${x + r} ${end}H${x + w - r}Q${x + w} ${end} ${x + w} ${end + back}V${zero}Z`
}

function Columns({ title, points: given, format }: { title: string; points: Points; format: NumberFormat }) {
  const [width, watch] = useWidth()
  const count = given.series.length
  // At least 3px for each column, and 2px between.
  const { points, by } = columnsOf(given, Math.max(1, Math.floor((width - 60) / (count * 3 + 2))))
  const slot = ({ left, right }: Area) => (right - left) / points.keys.length
  const centersOf = (area: Area) => points.keys.map((_, i) => area.left + slot(area) * (i + 0.5))
  return (
    <>
      {count > 1 ? <Legend points={points} /> : null}
      <div ref={watch}>
        {width ? (
          <Plot
            title={title}
            points={points}
            scale={scale(points, true)}
            width={width}
            format={format}
            centersOf={centersOf}
            mark={(i, area) => (
              <rect
                className="aina-band"
                x={area.left + slot(area) * i}
                width={slot(area)}
                y={plotHeight.top}
                height={plotHeight.bottom - plotHeight.top}
              />
            )}
          >
            {(area) => {
              const gap = count > 1 ? 2 : 0
              const free = Math.max(slot(area) * 0.72, slot(area) - 14) - gap * (count - 1)
              const w = Math.max(0.5, Math.min(thickest, free / count))
              const whole = w * count + gap * (count - 1)
              const centers = centersOf(area)
              return points.series.map((s, i) => (
                <path
                  key={s.name}
                  className="aina-column"
                  data-series={seriesColor(points, i)}
                  d={s.values
                    .map((v, k) =>
                      v ? column((centers[k] ?? 0) - whole / 2 + i * (w + gap), w, area.at(0), area.at(v)) : '',
                    )
                    .join('')}
                />
              ))
            }}
          </Plot>
        ) : null}
      </div>
      {by ? <p className="aina-chart-note">{by === 'month' ? text.chart.monthly : text.chart.yearly}</p> : null}
    </>
  )
}

type Zero = CSSProperties & { '--aina-zero': string }

/** Named bars lie down: names stay readable, and every bar has its number, so there is nothing to point at. */
function Bars({ points: given, format }: { points: Points; format: NumberFormat }) {
  const { points, rest } = ranked(given, mostBars)
  const many = points.series.length > 1
  const all = points.series.flatMap((s) => s.values.map((v) => v ?? 0))
  const low = Math.min(0, ...all)
  const span = Math.max(0, ...all) - low || 1
  const zero: Zero = { '--aina-zero': `${(-low / span) * 100}%` }
  return (
    <>
      {many ? <Legend points={points} /> : null}
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets */}
      <ul className="aina-bars" role="list" data-many={many || undefined}>
        {points.keys.map((key, k) => (
          <li key={key}>
            <span className="aina-bar-name" style={{ gridRow: `span ${points.series.length}` }}>
              {key}
            </span>
            {points.series.map((s, i) => {
              const v = s.values[k] ?? null
              const part = v ?? 0
              return [
                <div key={s.name} className="aina-bar-track" data-zero={low < 0 || undefined} style={zero}>
                  {part ? (
                    <div
                      data-series={seriesColor(points, i)}
                      data-negative={part < 0 || undefined}
                      style={{
                        left: `${((Math.min(part, 0) - low) / span) * 100}%`,
                        width: `${(Math.abs(part) / span) * 100}%`,
                      }}
                    />
                  ) : null}
                </div>,
                <span key={`${s.name}#`} className="aina-bar-value">
                  {many ? <span className="aina-only-read">{s.name} </span> : null}
                  {v === null ? text.noValue : formatNumber(v, format)}
                </span>,
              ]
            })}
          </li>
        ))}
      </ul>
      {rest ? (
        <p className="aina-chart-note">
          {text.chart.rest(
            formatNumber(rest.count),
            text.joins.list(
              points.series.map((s, i) => `${many ? `${s.name} ` : ''}${formatNumber(rest.sums[i] ?? 0, format)}`),
            ),
          )}
        </p>
      ) : null}
    </>
  )
}

export function BarChart(props: ChartProps) {
  const format = props.format ?? 'number'
  return (
    <ChartFrame
      {...props}
      draw={(points) =>
        points.kind === 'name' ? (
          <Bars points={points} format={format} />
        ) : (
          <Columns title={props.title} points={points} format={format} />
        )
      }
    />
  )
}
