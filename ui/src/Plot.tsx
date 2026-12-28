import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react'
import { seriesColor } from './ChartFrame'
import { axisLabel, fullLabel, type Points, type scale } from './chart-data'
import { axisNumber, formatNumber } from './format'
import { text } from './text'
import type { NumberFormat } from './types'

const tall = 208
/** One without a scale up its side can be lower and be read as well. */
const short = 184
const shorter = 156
const top = 10
const bottom = 24
/** About how wide 12px text comes out, which is all placing it needs. */
export const textWidth = (s: string) => [...s].reduce((w, c) => w + (c > '\u2e80' ? 12 : 6.8), 0)

type Label = { readonly said: string; readonly half: number; readonly x: number }
/** Those with room after the one before. Every second or third where that works, so the steps are even. */
export function spaced<L extends Label>(labels: readonly L[], gap = 14): L[] {
  let free = Number.NEGATIVE_INFINITY
  const loose = labels.filter(({ x, half }) => {
    if (x - half < free) return false
    free = x + half + gap
    return true
  })
  for (let step = 1; labels.length / step > loose.length / 2; step++) {
    const even = labels.filter((_, i) => i % step === 0)
    if (even.every((l, i) => i === 0 || l.x - l.half >= (even[i - 1]?.x ?? 0) + (even[i - 1]?.half ?? 0) + gap))
      return even
  }
  return loose
}

export type Area = { left: number; right: number; bottom: number; at: (value: number) => number }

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
  bare,
  picked,
  onPick,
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
  /** With no numbers up the side: the bars are there to compare, and what one comes to is said when it is pointed at. */
  bare?: boolean
  /** The key that is picked, and what a press on one does. With it each key is a button. */
  picked?: number
  onPick?: (key: string) => void
  children: (area: Area) => ReactNode
}) {
  const buttons = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const labels = ticks.map((t) => axisNumber(t, format))
  const height = bare ? (width < 420 ? shorter : short) : tall
  const head = bare && picked !== undefined ? 22 : top
  const area: Area = {
    left: bare ? 0 : Math.ceil(Math.max(...labels.map(textWidth))) + 8,
    right: width - room - (bare ? 0 : 6),
    bottom: height - bottom,
    at: (v) => head + ((high - v) / (high - low)) * (height - head - bottom),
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
    const next = Math.max(0, Math.min(last, to))
    setActive(next)
    buttons.current?.querySelectorAll('button')[next]?.focus()
  }

  const all = centers.map((c, i) => {
    const said = axisLabel(points, points.keys[i] ?? '')
    const half = textWidth(said) / 2
    return { said, half, at: c, x: Math.max(half, Math.min(width - half, c)) }
  })
  const own = picked === undefined ? undefined : all[picked]
  const even = spaced(all, bare ? 6 : 14)
  // The one to look at always has its name, and the others keep as far from it as from each other.
  const step = (even[1]?.at ?? 0) - (even[0]?.at ?? 0)
  const dates = own ? [...even.filter((d) => Math.abs(d.at - own.at) > step - 1), own] : even

  // With no numbers up the side the tallest says how much it is, and the others are read against it. The one looked at
  // is said beside the chart, where it stands alone.
  const values = points.series[0]?.values ?? []
  const most = bare ? values.indexOf(high) : -1
  const peak = most < 0 || most === picked ? null : { at: centers[most] ?? 0, said: axisNumber(high, format) }

  const tipAt = shown === null ? 0 : (centers[shown] ?? 0)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it has a role either way, which the linter does not follow
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the same
    <div
      className="aina-plot"
      role={onPick ? 'group' : 'slider'}
      aria-label={title}
      // With a button for each key, the buttons say what each is.
      {...(onPick
        ? {}
        : {
            'aria-roledescription': text.chart.name,
            tabIndex: 0,
            'aria-valuemin': 0,
            'aria-valuemax': last,
            'aria-valuenow': shown ?? last,
            'aria-valuetext': say(shown ?? last),
          })}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      onKeyDown={move}
      onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || setActive(null)}
    >
      <svg height={height} aria-hidden="true">
        {shown === null ? null : mark(shown, area)}
        {ticks.map((t, i) =>
          bare && t !== 0 ? null : (
            <g key={t}>
              <line
                className="aina-gridline"
                data-zero={t === 0 || undefined}
                x1={area.left}
                x2={area.right}
                y1={area.at(t)}
                y2={area.at(t)}
              />
              {bare ? null : (
                <text x={area.left - 8} y={area.at(t) + 4} textAnchor="end">
                  {labels[i]}
                </text>
              )}
            </g>
          ),
        )}
        {dates.map((d) => (
          <text key={d.x} x={d.x} y={height - 6} textAnchor="middle" data-main={d === own || undefined}>
            {d.said}
          </text>
        ))}
        {children(area)}
        {peak ? (
          <text
            x={Math.max(textWidth(peak.said) / 2, Math.min(width - textWidth(peak.said) / 2, peak.at))}
            y={area.at(high) - 7}
            textAnchor="middle"
          >
            {peak.said}
          </text>
        ) : null}
      </svg>
      {onPick ? (
        <div className="aina-picks" ref={buttons} style={{ left: area.left, width: area.right - area.left }}>
          {points.keys.map((key, i) => (
            <button
              key={key}
              type="button"
              aria-label={say(i)}
              aria-pressed={i === picked}
              // One stop for the Tab key, and the arrow keys go on from there.
              tabIndex={i === (shown ?? picked ?? last) ? 0 : -1}
              onFocus={() => setActive(i)}
              onClick={() => onPick(key)}
            />
          ))}
        </div>
      ) : null}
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
export const plotHeight = { top, bottom: tall - bottom }
