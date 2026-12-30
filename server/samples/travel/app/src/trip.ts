// 行程的計算：不碰畫面，也不碰 SDK，可以單獨測試。

import { fill } from './fill'
import { source } from './source'
import { words } from './words'

export type Cells = { [column: string]: unknown }
export type RawRow = { rowId: string; cells: Cells }

const { columns, statuses } = source

export type Status = 'booked' | 'plan' | 'open'
export type Stop = {
  id: string
  date: string
  name: string
  kind: string
  status: Status
  /** 「時間」欄的整點，只是大約的時間。 */
  about: string
  /** 真正的發車、起飛時間。 */
  dep: string
  arr: string
  from: string
  to: string
  train: string
  seat: string
  seatKind: string
  note: string
  map: string
  start: number | null
  end: number | null
  order: number
}

export type Hotel = {
  id: string
  name: string
  city: string
  checkIn: string
  checkOut: string
  inTime: string
  outTime: string
  room: string
  site: string
  code: string
  price: number | null
  paid: string
  breakfast: string
  cancel: string
  note: string
  map: string
  tone: number
}

const text = (cells: Cells, column: string): string => {
  const v = cells[column]
  return v == null ? '' : String(v).trim()
}

/** 9:06、９:06、09:06 都變成 09:06，看不懂就是空字串。 */
export function clock(s: string): string {
  const m = /^(\d{1,2})[:：](\d{2})$/.exec(s.normalize('NFKC').trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return ''
  return `${(m[1] ?? '').padStart(2, '0')}:${m[2]}`
}

/** 桃園用台灣時間，其他都用日本時間。哪些名字算台灣，寫在 words.ts。 */
export const offsetOf = (place: string): number => (words.taiwan.some((w) => place.includes(w)) ? 8 : 9)

export function at(date: string, time: string, offset = 9): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)
  const t = clock(time)
  if (!d || !t) return null
  const [h = 0, m = 0] = t.split(':').map(Number)
  return Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h - offset, m)
}

export function toStop(row: RawRow): Stop {
  const c = row.cells
  const k = columns.plan
  const date = text(c, k.date).slice(0, 10)
  const dep = clock(text(c, k.dep))
  const arr = clock(text(c, k.arr))
  const from = text(c, k.from)
  const to = text(c, k.to)
  const about = clock(text(c, k.time))
  const status = text(c, k.status)
  const place = from || text(c, k.area)

  const start = at(date, dep || about, offsetOf(place))
  let end = arr ? at(date, arr, offsetOf(to)) : null
  if (start != null && end != null && end < start) end += 86_400_000

  return {
    id: row.rowId,
    date,
    name: text(c, k.name),
    kind: text(c, k.kind),
    status: status === statuses.booked ? 'booked' : status === statuses.open ? 'open' : 'plan',
    about,
    dep,
    arr,
    from,
    to,
    train: text(c, k.train),
    seat: text(c, k.seat),
    seatKind: text(c, k.seatKind),
    note: text(c, k.note),
    map: text(c, k.map),
    start,
    end,
    order: Number(c[k.order] ?? 0),
  }
}

/** 照真正的時間排，不是照整點格。沒有時間的放最前面。 */
export function byTime(a: Stop, b: Stop): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  return (a.start ?? -Infinity) - (b.start ?? -Infinity) || a.order - b.order
}

export function toHotel(row: RawRow, tone: number): Hotel {
  const c = row.cells
  const k = columns.stays
  const price = c[k.price]
  return {
    id: row.rowId,
    name: text(c, k.name),
    city: text(c, k.city),
    checkIn: text(c, k.checkIn).slice(0, 10),
    checkOut: text(c, k.checkOut).slice(0, 10),
    inTime: clock(text(c, k.inTime)),
    outTime: clock(text(c, k.outTime)),
    room: text(c, k.room),
    site: text(c, k.site),
    code: text(c, k.code),
    price: typeof price === 'number' ? price : null,
    paid: text(c, k.paid),
    breakfast: text(c, k.breakfast),
    cancel: text(c, k.cancel),
    note: text(c, k.note),
    map: text(c, k.map),
    tone,
  }
}

/** 這一天晚上睡哪裡。 */
export const nightOf = (hotels: Hotel[], date: string) => hotels.find((h) => h.checkIn <= date && date < h.checkOut)
export const nights = (h: Hotel): number => dayGap(h.checkIn, h.checkOut)

export const dayGap = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** 日本時間的今天。 */
export const japanDate = (now: number): string => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10)

/** 台灣時間的今天。 */
export const taiwanDate = (now: number): string => new Date(now + 8 * 3_600_000).toISOString().slice(0, 10)

const parts = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`)
  return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: words.weekdays[d.getUTCDay()] ?? '' }
}
export const weekday = (date: string): string => parts(date).w
export const shortDate = (date: string): string => fill(words.shortDate, parts(date))
export const longDate = (date: string): string => fill(words.longDate, parts(date))

export function span(ms: number): string {
  const min = Math.max(0, Math.ceil(ms / 60_000))
  const h = Math.floor(min / 60)
  if (h === 0) return fill(words.minutes, { m: min })
  return min % 60 ? fill(words.hoursMinutes, { h, m: min % 60 }) : fill(words.hours, { h })
}

export const isRide = (s: Stop): boolean => Boolean(s.from && s.to)
export const isTimed = (s: Stop): boolean => isRide(s) && Boolean(s.dep)

/** 現在該看哪一件：正在搭的、下一班訂好的車、下一件事。 */
export function focus(stops: Stop[], now: number) {
  const riding = stops.find((s) => isTimed(s) && s.start != null && s.end != null && s.start <= now && now < s.end)
  const ahead = stops.filter((s) => s.start != null && s.start > now)
  return { riding, ride: ahead.find(isTimed), next: ahead[0] }
}

export const isPast = (s: Stop, stops: Stop[], now: number): boolean => {
  if (s.end != null) return s.end <= now
  if (s.start == null) return false
  const after = stops.find((o) => o.start != null && s.start != null && o.start > s.start)
  return after?.start != null ? after.start <= now : false
}

export const mapUrl = (q: string): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
const station = (s: string) => s.replace(/\s*(TPE|CTS)$/, words.airport)
export const routeUrl = (from: string, to: string): string =>
  `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(hub(from))}&destination=${encodeURIComponent(hub(to))}&travelmode=transit`
/** 只寫地名的當作車站。 */
export const hub = (s: string) => {
  const name = station(s)
  return words.stationWords.some((w) => name.includes(w)) ? name : fill(words.station, { name })
}

/** 從提案文件切出某一天的段落。 */
export function dayIdeas(markdown: string, date: string): string {
  const { m, d } = parts(date)
  const out: string[] = []
  let on = false
  for (const line of markdown.split('\n')) {
    const h = /^##\s+(?!#)(.*)$/.exec(line)
    if (h) {
      const found = /^(\d{1,2})\/(\d{1,2})/.exec(h[1] ?? '')
      on = Boolean(found && Number(found[1]) === m && Number(found[2]) === d)
      continue
    }
    if (on) out.push(line)
  }
  return out.join('\n').trim()
}
