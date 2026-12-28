// 把行程對到地圖上的位置。不碰畫面，也不碰 SDK。
import { fill } from './fill'
import { source } from './source'
import { type Hotel, isRide, type RawRow, type Stop } from './trip'
import { words } from './words'

export type Place = { name: string; lat: number; lon: number }

const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

/** 地點那張表。行程的「地圖」「起點」「終點」寫的文字，和「對應文字」一樣就是那個地點。 */
export function readPlaces(rows: RawRow[]): (text: string) => Place | undefined {
  const found = new Map<string, Place>()
  const k = source.columns.places
  for (const { cells } of rows) {
    const name = String(cells[k.name] ?? '').trim()
    const lat = cells[k.lat]
    const lon = cells[k.lon]
    if (!name || typeof lat !== 'number' || typeof lon !== 'number') continue
    for (const text of [name, ...String(cells[k.aliases] ?? '').split(words.list.trim())])
      if (text.trim()) found.set(key(text), { name, lat, lon })
  }
  return (text) => found.get(key(text))
}

export type Mark = {
  place: Place
  kind: 'spot' | 'station' | 'hotel'
  no: number
  stops: Stop[]
  notes: string[]
  hotel?: Hotel
}
export type Leg = { from: Place; to: Place; ride: boolean }
export type DayPlan = { marks: Mark[]; legs: Leg[]; missing: string[] }

/** 看一天時要放進畫面的：去的地方，加上附近的車站和飯店。遠方的出發站不算，不然會縮得太小。 */
export function around(marks: Mark[]): Place[] {
  const spots = marks.filter((m) => m.kind === 'spot').map((m) => m.place)
  if (!spots.length) return marks.map((m) => m.place)
  const near = (p: Place) => spots.some((s) => Math.hypot((s.lat - p.lat) * 111, (s.lon - p.lon) * 81) < 6)
  return [...spots, ...marks.filter((m) => m.kind !== 'spot' && near(m.place)).map((m) => m.place)]
}

const far = (a: Place, b: Place) => a.lat !== b.lat || a.lon !== b.lon

/** 一天去的地方，照時間順序編號。車站和飯店不編號。 */
export function planDay(stops: Stop[], hotel: Hotel | undefined, find: (text: string) => Place | undefined): DayPlan {
  const marks = new Map<string, Mark>()
  const legs: Leg[] = []
  const missing: string[] = []
  let last: Place | undefined
  let count = 0
  const put = (place: Place, kind: Mark['kind'], stop: Stop, note: string) => {
    const old = marks.get(place.name)
    if (old) {
      old.stops.push(stop)
      old.notes.push(note)
      // 車站本身也是景點時算景點。
      if (kind === 'spot' && old.kind === 'station') Object.assign(old, { kind, no: ++count })
      return
    }
    marks.set(place.name, { place, kind, no: kind === 'spot' ? ++count : 0, stops: [stop], notes: [note] })
  }
  const go = (place: Place, ride: boolean) => {
    if (last && far(last, place)) legs.push({ from: last, to: place, ride })
    last = place
  }
  for (const s of stops) {
    if (isRide(s)) {
      const from = find(s.from)
      const to = find(s.to)
      if (from) {
        put(from, 'station', s, `${s.dep || s.about} ${fill(words.departs, { train: s.train })}`)
        go(from, false)
      }
      if (to) {
        put(to, 'station', s, fill(s.arr ? words.arrives : words.comesFrom, { time: s.arr, from: s.from }))
        if (from) go(to, true)
        else last = to
      }
      continue
    }
    if (!s.map) continue
    const place = find(s.map)
    if (place) {
      put(place, 'spot', s, `${s.about} ${s.name}`.trim())
      go(place, false)
      // 桃園在台灣，不在這張地圖上。
    } else if (s.kind !== source.kinds.flight) missing.push(s.name)
  }
  if (hotel?.map) {
    const place = find(hotel.map)
    if (place) {
      marks.set(place.name, { place, kind: 'hotel', no: 0, stops: [], notes: [words.sleepHere], hotel })
      go(place, false)
    } else missing.push(hotel.name)
  }
  return { marks: [...marks.values()], legs, missing }
}
