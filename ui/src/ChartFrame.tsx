import './base.css'
import './Chart.css'
import { type ReactNode, useCallback, useId, useState } from 'react'
import { IconButton } from './Button'
import { fullLabel, type Points, read } from './chart-data'
import { Figure } from './Figure'
import { formatNumber } from './format'
import { Bars, Grid } from './glyphs'
import { Loading } from './Loading'
import { Table } from './Table'
import { text } from './text'
import type { ChartProps } from './types'

/** Past this, colors stop being told apart. */
const mostSeries = 6

/** Which color a series has: the app's own for a single one, else its place in the order. */
export const seriesColor = (points: Points, i: number) => (points.series.length > 1 ? i + 1 : 0)

/** The width an element has now, for drawing in real pixels: text in a scaled drawing changes size. */
export function useWidth(): [number, (el: Element | null) => (() => void) | undefined] {
  const [width, setWidth] = useState(0)
  const watch = useCallback((el: Element | null) => {
    if (!el) return
    const seen = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)))
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return [width, watch]
}

export function Legend({ points, line }: { points: Points; line?: boolean }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
    <ul className="aina-legend" role="list">
      {points.series.map((s, i) => (
        <li key={s.name}>
          <span className="aina-key" data-series={seriesColor(points, i)} data-line={line || undefined} />
          {s.name}
        </li>
      ))}
    </ul>
  )
}

/**
 * What every chart has around it: the title, a table with the same numbers, and what to say when there
 * is nothing to draw. `draw` gets the numbers, with at most `mostSeries` series.
 */
export function ChartFrame({
  title,
  data,
  x,
  y,
  format = 'number',
  empty = text.chart.empty,
  value,
  meta,
  draw,
}: ChartProps & { draw: (points: Points) => ReactNode }) {
  const id = useId()
  const [asTable, setAsTable] = useState(false)
  const names = typeof y === 'string' ? [y] : y
  const found = data ? read(data, x, names) : null
  const points = found?.missing === null ? found.points : null
  const drawn = points?.series.some((s) => s.values.some((v) => v !== null)) ? points : null
  const partial = found?.missing === null ? found.partial : null
  return (
    <figure className="aina-chart aina-block" data-headline={value ? '' : undefined} aria-labelledby={id}>
      <figcaption>
        {value ? (
          <div>
            <span id={id}>{title}</span>
            <div className="aina-stat-value">
              <Figure>{value}</Figure>
            </div>
            {meta ? <div className="aina-meta">{meta}</div> : null}
          </div>
        ) : (
          <span id={id}>{title}</span>
        )}
        {drawn ? (
          <IconButton
            small
            label={asTable ? text.chart.asChart : text.chart.asTable}
            onClick={() => setAsTable(!asTable)}
          >
            {asTable ? <Bars /> : <Grid />}
          </IconButton>
        ) : null}
      </figcaption>
      {!drawn ? (
        <div className="aina-chart-blank">
          {!found ? <Loading of="spinner" /> : found.missing === null ? empty : text.chart.missing(found.missing)}
        </div>
      ) : asTable ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the arrow keys need it focused
        <section className="aina-chart-table" aria-label={title} tabIndex={0}>
          <Table
            label={title}
            columns={[
              { label: x, cell: (i: number) => fullLabel(drawn, drawn.keys[i] ?? '') },
              ...drawn.series.map((s) => ({
                label: s.name,
                number: true,
                cell: (i: number) => {
                  const v = s.values[i] ?? null
                  return v === null ? text.noValue : formatNumber(v, format)
                },
              })),
            ]}
            rows={drawn.keys.map((_, i) => i)}
            rowKey={(i) => drawn.keys[i] ?? ''}
          />
        </section>
      ) : (
        draw({ ...drawn, series: drawn.series.slice(0, mostSeries) })
      )}
      {drawn && names.length > mostSeries && !asTable ? (
        <p className="aina-chart-note">{text.chart.tooMany(mostSeries)}</p>
      ) : null}
      {partial ? (
        <p className="aina-chart-note">
          {text.chart.partial(formatNumber(partial.shown), formatNumber(partial.total))}
        </p>
      ) : null}
    </figure>
  )
}
