import { me, type QueryOptions, readDoc, useRows, watch } from '@aina/sdk'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { type DayPlan, planDay, readPlaces } from './places'
import { source } from './source'
import {
  at,
  byTime,
  dayGap,
  type Hotel,
  japanDate,
  nightOf,
  type Stop,
  shortDate,
  taiwanDate,
  toHotel,
  toStop,
} from './trip'

export type Row = { rowId: string; cells: { [column: string]: unknown } }
export type Day = {
  date: string
  title: string
  note: string
  stops: Stop[]
  hotel?: Hotel
  tone: number
  plan: DayPlan
}

const ALL: QueryOptions = { limit: 500 }
const { database: DB, ideas: IDEAS, tables, columns } = source
export const cell = (r: Row, column: string) => (r.cells[column] == null ? '' : String(r.cells[column]))
export const isDone = (r: Row) => r.cells[columns.prep.done] === true
export const dueOf = (r: Row) => cell(r, columns.prep.due).slice(0, 10)
export const dayPath = (date: string) => `${Number(date.slice(5, 7))}-${Number(date.slice(8))}`

function readHash() {
  const [path, query] = window.location.hash.replace(/^#\/?/, '').split('?')
  return { path: path ?? '', query: new URLSearchParams(query ?? '') }
}

export function useHash() {
  const [hash, setHash] = useState(readHash)
  useEffect(() => {
    const on = () => setHash(readHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = useCallback((path: string) => {
    const query = readHash().query.toString()
    window.location.hash = `/${path}${query ? `?${query}` : ''}`
  }, [])
  return { ...hash, go }
}

export function useNow(fake: string | null) {
  const pinned = useMemo(() => {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(fake ?? '')
    return m?.[1] && m[2] ? at(m[1], m[2]) : null
  }, [fake])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const id = window.setInterval(tick, 20_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return { now: pinned ?? now, pinned: pinned != null }
}

function useIdeas() {
  const [text, setText] = useState('')
  useEffect(() => {
    const load = () =>
      readDoc(IDEAS).then(
        (d) => setText(d.markdown),
        () => setText(''),
      )
    void load()
    return watch([IDEAS], load)
  }, [])
  return text
}

export function useCanWrite() {
  const [can, setCan] = useState(false)
  useEffect(() => {
    me().then(
      (m) => setCan(m.canWrite),
      () => setCan(false),
    )
  }, [])
  return can
}

export function useWide(query = '(min-width: 1000px)') {
  const [wide, setWide] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return wide
}

/** 整趟行程：每天的行程、飯店、周遊券和要準備的事。 */
export function useTrip(now: number) {
  const plan = useRows({ database: DB, table: tables.plan }, ALL)
  const dayRows = useRows({ database: DB, table: tables.days }, ALL)
  const stay = useRows({ database: DB, table: tables.stays }, ALL)
  const passes = useRows({ database: DB, table: tables.passes }, ALL)
  const prep = useRows({ database: DB, table: tables.prep }, ALL)
  const places = useRows({ database: DB, table: tables.places }, ALL)
  const ideas = useIdeas()

  const hotels = useMemo(
    () =>
      (stay.data?.rows ?? [])
        .map((r) => toHotel(r, 0))
        .sort((a, b) => (a.checkIn < b.checkIn ? -1 : 1))
        .map((h, i) => ({ ...h, tone: (i % 3) + 1 })),
    [stay.data],
  )
  const days = useMemo<Day[]>(() => {
    const stops = (plan.data?.rows ?? [])
      .map(toStop)
      .filter((s) => s.date)
      .sort(byTime)
    const info = new Map((dayRows.data?.rows ?? []).map((r) => [cell(r, columns.days.date).slice(0, 10), r.cells]))
    const find = readPlaces(places.data?.rows ?? [])
    const dates = [...new Set([...stops.map((s) => s.date), ...info.keys()])].filter(Boolean).sort()
    return dates.map((date) => {
      const own = stops.filter((s) => s.date === date)
      const hotel = nightOf(hotels, date)
      return {
        date,
        title: String(info.get(date)?.[columns.days.title] ?? '') || hotel?.city || own[0]?.name || shortDate(date),
        note: String(info.get(date)?.[columns.days.note] ?? ''),
        stops: own,
        hotel,
        tone: hotel?.tone ?? 0,
        plan: planDay(own, hotel, find),
      }
    })
  }, [plan.data, dayRows.data, hotels, places.data])

  const first = days[0]
  const prepRows: Row[] = prep.data?.rows ?? []
  return {
    loading: !plan.data,
    problem: plan.error ?? stay.error ?? dayRows.error ?? passes.error ?? prep.error ?? places.error,
    days,
    hotels,
    passes: (passes.data?.rows ?? []) as Row[],
    prep: prepRows,
    refreshPrep: prep.refresh,
    ideas,
    today: japanDate(now),
    // 出發前人在台灣，倒數用台灣的日期
    away: first ? dayGap(taiwanDate(now), first.date) : 0,
  }
}
export type Trip = ReturnType<typeof useTrip>

/** 這天要做的。看今天時，之前過期還沒做的也算。整天空白的那天，「決定這天怎麼過」已經寫在畫面上，不再列一次。 */
export function todoOf(day: Day, prep: Row[], live: boolean) {
  const blank = day.stops.some((s) => s.start == null)
  return prep
    .filter((r) => !isDone(r) && dueOf(r) && (dueOf(r) === day.date || (live && dueOf(r) < day.date)))
    .filter((r) => !(blank && dueOf(r) === day.date && cell(r, columns.prep.task).includes(shortDate(day.date))))
    .sort((a, b) => (dueOf(a) < dueOf(b) ? 1 : -1))
}
