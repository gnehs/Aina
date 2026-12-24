import { text } from './text'
import type { ChartData } from './types'

/** Numbers by what they are of: one entry in every series' `values` for each key. */
export type Points = {
  readonly kind: 'date' | 'number' | 'name'
  readonly keys: readonly string[]
  readonly series: readonly { readonly name: string; readonly values: readonly (number | null)[] }[]
  /** Rows with the same key were added up. */
  readonly added: boolean
}
export type Reading =
  | { readonly missing: string }
  | { readonly missing: null; readonly points: Points; readonly partial: { shown: number; total: number } | null }

const isoDate = /^\d{4}(-\d{2}(-\d{2}([T ]\d{2}:\d{2})?)?)?$/
/** Links arrive as 「名稱 (編號)」. */
export const plain = (s: string) => s.replace(/ \([a-z]+_\w+\)$/, '')

const labelOf = (v: unknown): string => {
  if (Array.isArray(v)) return v.map((x) => plain(String(x))).join('、') || text.chart.blank
  if (v === null || v === undefined || v === '') return text.chart.blank
  return String(v)
}

export function table(data: NonNullable<ChartData>) {
  if (!('columns' in data)) return { has: (c: string) => data.some((r) => c in r), rows: [...data], total: null }
  const names = data.columns.map((c) => (typeof c === 'string' ? c : c.name))
  const isList = (r: unknown): r is readonly unknown[] => Array.isArray(r)
  return {
    has: (c: string) => names.includes(c),
    rows: data.rows.map((r) => {
      if (isList(r)) return Object.fromEntries(names.map((n, i) => [n, r[i]]))
      return 'cells' in r ? r.cells : {}
    }),
    total: data.total ?? null,
  }
}

const plus = (a: number | null | undefined, b: number | null) => (b === null ? (a ?? null) : (a ?? 0) + b)

/** Adds up what falls under one key once `to` has renamed them, keeping the order they came in. */
export function gather(points: Points, to: (key: string) => string): Points {
  const at = new Map<string, number>()
  const place = points.keys.map((k) => {
    const key = to(k)
    const found = at.get(key) ?? at.size
    at.set(key, found)
    return found
  })
  const series = points.series.map((s) => {
    const values: (number | null)[] = Array.from({ length: at.size }, () => null)
    s.values.forEach((v, i) => {
      const p = place[i] ?? 0
      values[p] = plus(values[p], v)
    })
    return { name: s.name, values }
  })
  return { ...points, keys: [...at.keys()], series, added: points.added || at.size < points.keys.length }
}

const reorder = (points: Points, order: readonly number[]): Points => ({
  ...points,
  keys: order.map((i) => points.keys[i] ?? ''),
  series: points.series.map((s) => ({ ...s, values: order.map((i) => s.values[i] ?? null) })),
})

/** Dates and numbers go in their own order whatever order the rows came in. */
export function read(data: NonNullable<ChartData>, x: string, ys: readonly string[]): Reading {
  const { has, rows, total } = table(data)
  const missing = rows.length ? [x, ...ys].find((c) => !has(c)) : undefined
  if (missing !== undefined) return { missing }

  const raw = rows.map((r) => r[x])
  const given = (v: unknown) => v !== null && v !== undefined && v !== ''
  const known = raw.filter(given)
  const kind = !known.length
    ? 'name'
    : known.every((v) => typeof v === 'number')
      ? 'number'
      : known.every((v) => typeof v === 'string' && isoDate.test(v))
        ? 'date'
        : 'name'
  // A row without a date has no place on a line of dates.
  const kept = kind === 'name' ? rows : rows.filter((r) => given(r[x]))
  const points = gather(
    {
      kind,
      added: false,
      keys: kept.map((r) => labelOf(r[x])),
      series: ys.map((name) => ({
        name,
        values: kept.map((r) => {
          const v = r[name]
          return typeof v === 'number' && Number.isFinite(v) ? v : null
        }),
      })),
    },
    (k) => k,
  )
  const order = points.keys.map((_, i) => i)
  if (kind === 'number') order.sort((a, b) => Number(points.keys[a]) - Number(points.keys[b]))
  if (kind === 'date') order.sort((a, b) => ((points.keys[a] ?? '') < (points.keys[b] ?? '') ? -1 : 1))
  return {
    missing: null,
    points: kind === 'name' ? points : reorder(points, order),
    partial: total !== null && total > rows.length ? { shown: rows.length, total } : null,
  }
}

export type Rest = { readonly count: number; readonly sums: readonly number[] }

/** Largest first. What is past `most` is only counted and added: drawn as a bar, it would dwarf the rest. */
export function ranked(points: Points, most: number): { points: Points; rest: Rest | null } {
  const size = (i: number) => points.series[0]?.values[i] ?? 0
  const fold = points.keys.length > most
  if (!fold && !points.added) return { points, rest: null }
  const order = points.keys.map((_, i) => i).sort((a, b) => size(b) - size(a))
  if (!fold) return { points: reorder(points, order), rest: null }
  const past = reorder(points, order.slice(most))
  return {
    points: reorder(points, order.slice(0, most)),
    rest: {
      count: past.keys.length,
      sums: past.series.map((s) => s.values.reduce<number>((sum, v) => sum + (v ?? 0), 0)),
    },
  }
}

const time = (key: string) => {
  const at = key.replace(' ', 'T')
  return Date.parse(at.length > 10 ? `${at}Z` : at)
}
export const positions = (points: Points): number[] =>
  points.keys.map((k, i) => (points.kind === 'date' ? time(k) : points.kind === 'number' ? Number(k) : i))

const lengths = [10, 7, 4] as const
type DateLength = (typeof lengths)[number]
/** Every day, month or year from the first to the last, or null when they are more than `most`. */
function calendar(first: string, last: string, length: DateLength, most: number): string[] | null {
  const d = new Date(time(first))
  const all: string[] = []
  for (;;) {
    const key = d.toISOString().slice(0, length)
    all.push(key)
    if (key >= last) return all
    if (all.length >= most) return null
    if (length === 10) d.setUTCDate(d.getUTCDate() + 1)
    else if (length === 7) d.setUTCMonth(d.getUTCMonth() + 1)
    else d.setUTCFullYear(d.getUTCFullYear() + 1)
  }
}

/**
 * One column for each day, with room for the days nothing happened on. When that is more than fit,
 * they are added up by month, then by year.
 */
export function columnsOf(points: Points, most: number): { points: Points; by: 'month' | 'year' | null } {
  const first = points.keys[0]
  const last = points.keys.at(-1)
  if (points.kind !== 'date' || first === undefined || last === undefined) return { points, by: null }
  const finest = Math.min(...points.keys.map((k) => k.length))
  // The hours of one day stay apart.
  if (finest > 10 && first.slice(0, 10) === last.slice(0, 10) && points.keys.length <= most) return { points, by: null }
  for (const length of lengths) {
    if (length > finest) continue
    const all = calendar(first.slice(0, length), last.slice(0, length), length, most)
    if (!all) continue
    const added = gather(points, (k) => k.slice(0, length))
    const place = new Map(added.keys.map((k, i) => [k, i]))
    const series = added.series.map((s) => ({
      ...s,
      values: all.map((k) => s.values[place.get(k) ?? -1] ?? null),
    }))
    const coarser = length < Math.min(finest, 10)
    return { points: { ...added, keys: all, series }, by: coarser ? (length === 7 ? 'month' : 'year') : null }
  }
  return { points, by: null }
}

/** Round numbers from below the smallest to above the largest, zero among them unless all are far from it. */
export function scale(points: Points, fromZero: boolean): { ticks: number[]; low: number; high: number } {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (const s of points.series)
    for (const v of s.values)
      if (v !== null) {
        min = Math.min(min, v)
        max = Math.max(max, v)
      }
  if (min > max) return { ticks: [0, 1], low: 0, high: 1 }
  if (fromZero || (min > 0 && min < max / 2)) min = Math.min(min, 0)
  if (fromZero || (max < 0 && max > min / 2)) max = Math.max(max, 0)
  if (min === max) {
    if (min >= 0) max = min + (min || 1)
    min = Math.min(min, 0)
  }
  const rough = (max - min) / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((n) => n * power).find((s) => s >= rough * 0.999) ?? rough
  const from = Math.floor(min / step + 1e-9)
  const to = Math.ceil(max / step - 1e-9)
  // Through toPrecision, so 3 × 0.1 is 0.3.
  const ticks = Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)))
  return { ticks, low: ticks[0] ?? min, high: ticks.at(-1) ?? max }
}

const parts = (key: string) => {
  const [y = '', m = '', d = ''] = key.slice(0, 10).split('-')
  return { y, m: Number(m), d: Number(d), clock: key.slice(11, 16) }
}

/** In full: 2026年4月1日 09:30. */
export function fullLabel(points: Points, key: string): string {
  if (points.kind !== 'date') return key
  const { y, m, d, clock } = parts(key)
  return `${y}年${m ? `${m}月` : ''}${d ? `${d}日` : ''}${clock ? ` ${clock}` : ''}`
}

/** For an axis: what every key shares, the year or the day, is left out. */
export function axisLabel(points: Points, key: string): string {
  if (points.kind !== 'date') return key
  const first = points.keys[0] ?? ''
  const last = points.keys.at(-1) ?? ''
  const { y, m, d, clock } = parts(key)
  if (clock && first.slice(0, 10) === last.slice(0, 10)) return clock
  if (!m) return y
  const year = first.slice(0, 4) === last.slice(0, 4) ? '' : `${y}/`
  if (!d) return year ? `${year}${m}` : `${m}月`
  return `${year}${m}/${d}`
}
