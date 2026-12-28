import type { CSSProperties } from 'react'
import { ChartFrame, Legend, seriesColor, useWidth } from './ChartFrame'
import { columnsOf, type Points, ranked, scale } from './chart-data'
import { formatNumber } from './format'
import { type Area, Plot, plotHeight } from './Plot'
import { text } from './text'
import type { BarChartProps, NumberFormat } from './types'

const mostBars = 20
const thickest = 24
/** As narrow as a slot may be that is pressed: a finger finds it by its height. */
const pressable = 24

/** Square on the zero line, rounded at the other end. */
function column(x: number, w: number, zero: number, end: number): string {
  const r = Math.min(4, w / 2, Math.abs(end - zero))
  const back = end < zero ? r : -r
  return `M${x} ${zero}V${end + back}Q${x} ${end} ${x + r} ${end}H${x + w - r}Q${x + w} ${end} ${x + w} ${end + back}V${zero}Z`
}

const span = (points: Points) => {
  const all = points.series.flatMap((s) => s.values.map((v) => v ?? 0))
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)]
  return { low, high: high > low ? high : low + 1 }
}

type Picking = { points: Points; format: NumberFormat } & Pick<BarChartProps, 'main' | 'onPick'>

function Columns({ title, points: given, format, main, onPick, quiet }: Picking & { title: string; quiet: boolean }) {
  const [width, watch] = useWidth()
  const count = given.series.length
  // At least 3px for each column, and 2px between.
  const bare = count === 1 && (main !== undefined || onPick !== undefined)
  const least = Math.max(count * 3 + 2, onPick ? pressable : 0)
  const { points, by } = columnsOf(given, Math.max(1, Math.floor((width - (bare ? 0 : 60)) / least)))
  // Added up by month, the month that day is in.
  const at = main ? points.keys.findIndex((k) => k === main || (by && main.startsWith(k))) : -1
  const picked = at < 0 ? undefined : at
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
            // Nothing up the side to round to, so the tallest bar takes all the height.
            scale={bare ? { ...span(points), ticks: [0] } : scale(points, true)}
            width={width}
            format={format}
            centersOf={centersOf}
            bare={bare}
            quiet={quiet}
            picked={picked}
            onPick={onPick}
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
              const w = Math.max(0.5, Math.min(bare ? 2 * thickest : thickest, free / count))
              const whole = w * count + gap * (count - 1)
              const centers = centersOf(area)
              const drawn = (which: (k: number) => boolean, pale?: boolean) =>
                points.series.map((s, i) => (
                  <path
                    key={s.name}
                    className="aina-column"
                    data-series={seriesColor(points, i)}
                    data-pale={pale}
                    d={s.values
                      .map((v, k) =>
                        v && which(k)
                          ? column((centers[k] ?? 0) - whole / 2 + i * (w + gap), w, area.at(0), area.at(v))
                          : '',
                      )
                      .join('')}
                  />
                ))
              if (picked === undefined) return drawn(() => true)
              return (
                <>
                  <g>{drawn((k) => k !== picked, true)}</g>
                  <g>{drawn((k) => k === picked)}</g>
                </>
              )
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
function Bars({ points: given, format, main, onPick }: Picking) {
  const { points, rest } = ranked(given, mostBars)
  const many = points.series.length > 1
  const all = points.series.flatMap((s) => s.values.map((v) => v ?? 0))
  const low = Math.min(0, ...all)
  const span = Math.max(0, ...all) - low || 1
  const found = points.keys.includes(main ?? '')
  const zero: Zero = { '--aina-zero': `${(-low / span) * 100}%` }
  return (
    <>
      {many ? <Legend points={points} /> : null}
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets */}
      <ul className="aina-bars" role="list" data-many={many || undefined} data-picks={onPick ? '' : undefined}>
        {points.keys.map((key, k) => (
          <li key={key} data-pale={(found && key !== main) || undefined}>
            <span className="aina-bar-name" style={{ gridRow: `span ${points.series.length}` }}>
              {onPick ? (
                <button
                  type="button"
                  aria-pressed={key === main}
                  aria-label={text.joins.details([
                    key,
                    ...points.series.map((s) => {
                      const v = s.values[k] ?? null
                      const said = v === null ? text.noValue : formatNumber(v, format)
                      return many ? `${s.name} ${said}` : said
                    }),
                  ])}
                  onClick={() => onPick(key)}
                >
                  {key}
                </button>
              ) : (
                key
              )}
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

export function BarChart({ main, onPick, ...props }: BarChartProps) {
  const format = props.format ?? 'number'
  const picking = { format, main, onPick }
  return (
    <ChartFrame
      {...props}
      draw={(points) =>
        points.kind === 'name' ? (
          <Bars points={points} {...picking} />
        ) : (
          <Columns title={props.title} quiet={props.value !== undefined} points={points} {...picking} />
        )
      }
    />
  )
}
