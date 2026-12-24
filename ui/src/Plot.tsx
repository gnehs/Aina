import { type KeyboardEvent, type PointerEvent, type ReactNode, useState } from 'react'
import { seriesColor } from './ChartFrame'
import { axisLabel, fullLabel, type Points, type scale } from './chart-data'
import { axisNumber, formatNumber } from './format'
import { text } from './text'
import type { NumberFormat } from './types'

const height = 208
const top = 10
const bottom = 24
/** About how wide 12px text comes out, which is all placing it needs. */
export const textWidth = (s: string) => [...s].reduce((w, c) => w + (c > '\u2e80' ? 12 : 6.8), 0)

type Label = { readonly said: string; readonly half: number; readonly x: number }
/** Those with room after the one before. Every second or third where that works, so the steps are even. */
export function spaced(labels: readonly Label[]): Label[] {
  let free = Number.NEGATIVE_INFINITY
  const loose = labels.filter(({ x, half }) => {
    if (x - half < free) return false
    free = x + half + 14
    return true
  })
  for (let step = 1; labels.length / step > loose.length / 2; step++) {
    const even = labels.filter((_, i) => i % step === 0)
    if (even.every((l, i) => i === 0 || l.x - l.half >= (even[i - 1]?.x ?? 0) + (even[i - 1]?.half ?? 0) + 14))
      return even
  }
  return loose
}

export type Area = { left: number; right: number; at: (value: number) => number }

/**
 * The axes, and one readout for all series that follows the pointer, a finger or the arrow keys.
 * `centers` is where each key sits, from left to right.
 */
export function Plot({
  title,
  points,
  scale: { ticks, low, high },
  width,
  room = 0,
  format,
  centersOf,
  mark,
  children,
}: {
  title: string
  points: Points
  scale: ReturnType<typeof scale>
  width: number
  /** Kept free on the right, for names at the ends of lines. */
  room?: number
  format: NumberFormat
  centersOf: (area: Area) => readonly number[]
  /** Shows which key is read, under everything else. */
  mark: (i: number, area: Area) => ReactNode
  children: (area: Area) => ReactNode
}) {
  const [active, setActive] = useState<number | null>(null)
  const labels = ticks.map((t) => axisNumber(t, format))
  const area: Area = {
    left: Math.ceil(Math.max(...labels.map(textWidth))) + 8,
    right: width - room - 6,
    at: (v) => top + ((high - v) / (high - low)) * (height - top - bottom),
  }
  const centers = centersOf(area)
  const last = points.keys.length - 1
  const shown = active === null ? null : Math.min(active, last)

  const say = (i: number) =>
    text.joins.details([
      fullLabel(points, points.keys[i] ?? ''),
      ...points.series.map((s) => {
        const v = s.values[i] ?? null
        const said = v === null ? text.noValue : formatNumber(v, format)
        return points.series.length > 1 ? `${s.name} ${said}` : said
      }),
    ])

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const from = e.clientX - e.currentTarget.getBoundingClientRect().left
    let near = 0
    centers.forEach((c, i) => {
      if (Math.abs(c - from) < Math.abs((centers[near] ?? 0) - from)) near = i
    })
    setActive(near)
  }
  const move = (e: KeyboardEvent) => {
    const from = shown ?? last
    const to = { ArrowLeft: from - 1, ArrowRight: shown === null ? from : from + 1, Home: 0, End: last }[e.key]
    if (e.key === 'Escape') setActive(null)
    if (to === undefined) return
    e.preventDefault()
    setActive(Math.max(0, Math.min(last, to)))
  }

  const dates = spaced(
    centers.map((c, i) => {
      const said = axisLabel(points, points.keys[i] ?? '')
      const half = textWidth(said) / 2
      return { said, half, x: Math.max(half, Math.min(width - half, c)) }
    }),
  )

  const tipAt = shown === null ? 0 : (centers[shown] ?? 0)
  return (
    <div
      className="aina-plot"
      role="slider"
      aria-roledescription={text.chart.name}
      tabIndex={0}
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={shown ?? last}
      aria-valuetext={say(shown ?? last)}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      onKeyDown={move}
      onBlur={() => setActive(null)}
    >
      <svg height={height} aria-hidden="true">
        {shown === null ? null : mark(shown, area)}
        {ticks.map((t, i) => (
          <g key={t}>
            <line
              className="aina-gridline"
              data-zero={t === 0 || undefined}
              x1={area.left}
              x2={area.right}
              y1={area.at(t)}
              y2={area.at(t)}
            />
            <text x={area.left - 8} y={area.at(t) + 4} textAnchor="end">
              {labels[i]}
            </text>
          </g>
        ))}
        {dates.map((d) => (
          <text key={d.x} x={d.x} y={height - 6} textAnchor="middle">
            {d.said}
          </text>
        ))}
        {children(area)}
      </svg>
      {shown === null ? null : (
        <div className="aina-chart-tip" style={{ left: tipAt, transform: `translateX(-${(tipAt / width) * 100}%)` }}>
          {fullLabel(points, points.keys[shown] ?? '')}
          {points.series.map((s, i) => {
            const v = s.values[shown] ?? null
            return (
              <div key={s.name}>
                <span className="aina-key" data-line="" data-series={seriesColor(points, i)} />
                <strong>{v === null ? text.noValue : formatNumber(v, format)}</strong>
                {points.series.length > 1 ? s.name : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
export const plotHeight = { top, bottom: height - bottom }
