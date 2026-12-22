import { ChartFrame, Legend, seriesColor, useWidth } from './ChartFrame'
import { type Points, positions, scale } from './chart-data'
import { type Area, Plot, plotHeight, textWidth } from './Plot'
import type { ChartProps, NumberFormat } from './types'

type XY = { x: number; y: number }

/** The stretches between missing values. */
function runs(values: readonly (number | null)[], centers: readonly number[], { at }: Area): XY[][] {
  const all: XY[][] = []
  let open: XY[] | null = null
  values.forEach((v, i) => {
    if (v === null) {
      open = null
      return
    }
    if (!open) {
      open = []
      all.push(open)
    }
    open.push({ x: centers[i] ?? 0, y: at(v) })
  })
  return all
}

function Lines({ title, points, format }: { title: string; points: Points; format: NumberFormat }) {
  const [width, watch] = useWidth()
  const s = scale(points, false)
  const many = points.series.length > 1
  const where = positions(points)
  const from = where[0] ?? 0
  const span = (where.at(-1) ?? 0) - from
  const centersOf = ({ left, right }: Area) =>
    where.map((p) => (span ? left + 5 + ((p - from) / span) * (right - left - 10) : (left + right) / 2))

  // Names at the ends of the lines, where there is width for them and none would cover another.
  const names = Math.ceil(Math.max(...points.series.map((x) => textWidth(x.name)))) + 8
  const endAt = (values: readonly (number | null)[]) => {
    const v = values.at(-1) ?? null
    return v === null ? null : ((s.high - v) / (s.high - s.low)) * (plotHeight.bottom - plotHeight.top)
  }
  const ends = points.series.map((x) => endAt(x.values)).sort((a, b) => (a ?? 0) - (b ?? 0))
  const apart = ends.every((e, i) => e !== null && (i === 0 || e - (ends[i - 1] ?? 0) >= 16))
  const named = many && points.keys.length > 1 && points.series.length <= 4 && names < width * 0.25 && apart

  return (
    <>
      {many && !named ? <Legend points={points} line /> : null}
      <div ref={watch}>
        {width ? (
          <Plot
            title={title}
            points={points}
            scale={s}
            width={width}
            room={named ? names : 0}
            format={format}
            centersOf={centersOf}
            mark={(i, area) => {
              const x = centersOf(area)[i] ?? 0
              return <line className="aina-crosshair" x1={x} x2={x} y1={plotHeight.top} y2={plotHeight.bottom} />
            }}
          >
            {(area) => {
              const centers = centersOf(area)
              return points.series.map((one, i) => {
                const stretches = runs(one.values, centers, area)
                const end = stretches.at(-1)?.at(-1)
                const alone = stretches.filter((r) => r.length === 1).flat()
                return (
                  <g key={one.name} data-series={seriesColor(points, i)}>
                    <path
                      className="aina-line"
                      d={stretches
                        .map((r) => `M${r.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}`)
                        .join('')}
                    />
                    {[...alone, ...(end && !alone.includes(end) ? [end] : [])].map((p) => (
                      <circle key={p.x} className="aina-dot" cx={p.x} cy={p.y} r={5} />
                    ))}
                    {named && end ? (
                      <text x={end.x + 9} y={end.y + 4}>
                        {one.name}
                      </text>
                    ) : null}
                  </g>
                )
              })
            }}
          </Plot>
        ) : null}
      </div>
    </>
  )
}

export function LineChart(props: ChartProps) {
  return (
    <ChartFrame
      {...props}
      draw={(points) => <Lines title={props.title} points={points} format={props.format ?? 'number'} />}
    />
  )
}
