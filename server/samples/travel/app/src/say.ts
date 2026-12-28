import { fill } from './fill'
import { source } from './source'
import { isRide, isTimed, offsetOf, type Stop, span } from './trip'
import { words } from './words'

/** 車次和座位不拆成兩行。 */
export const whole = (t: string) => t.replaceAll(' ', '\u00a0')
export const titleOf = (s: Stop) => (isRide(s) ? `${s.from} → ${s.to}` : s.name)
export const timeOf = (s: Stop) => s.dep || s.about
/** 只有整點格的時間是大約的，在大字旁邊要說。 */
export const saidTime = (s: Stop) => (s.dep ? s.dep : s.about ? fill(words.about, { time: s.about }) : '')

/** 寫座位的樣子是 words.car，照著它拆回車廂和座位。 */
const seatPattern = new RegExp(
  `^${words.car
    .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s*')
    .replace('{car}', '(?<car>\\d+)')
    .replace('{seats}', '(?<seats>.+)')}$`,
)
export const splitSeat = (seat: string) => {
  const found = seatPattern.exec(seat)?.groups
  return found?.car && found.seats ? { car: found.car, seats: found.seats } : null
}
const zoneOf = (place: string) => (offsetOf(place) === 8 ? words.taiwanTime : words.japanTime)
export const zones = (s: Stop) =>
  isRide(s) && offsetOf(s.from) !== offsetOf(s.to) ? fill(words.zones, { from: zoneOf(s.from), to: zoneOf(s.to) }) : ''
export const lasts = (s: Stop) => (s.start != null && s.end != null ? span(s.end - s.start) : '')

/** 車次、座位和說明，一行小字。上面的大字已經說過車次和座位時，只留說明。 */
export const metaOf = (s: Stop, said = false) =>
  (said
    ? [s.note]
    : [
        isRide(s) ? [whole(s.train), whole(s.seat || s.seatKind)].filter(Boolean).join(words.comma) : '',
        zones(s),
        s.note,
      ]
  )
    .filter(Boolean)
    .join(words.stop)

/** 今天過了幾件，和時間軸要從哪裡開始亮。用真正的時刻比，所以跨時區的飛機也對。 */
export function clockFor(stops: Stop[], now: number): string {
  const last = stops.findLast((s) => s.start != null && s.start <= now)
  if (!last) return '00:00'
  return last.end != null && last.end <= now ? last.arr : timeOf(last)
}
/** 有座位就看得出訂好了，沒有座位的（飛機）才寫。 */
export const reserved = (s: Stop) => (s.status === 'booked' && !s.seat ? words.booked : '')
export const bigSeat = (s: Stop) => (s.seatKind === source.seatKinds.luggage ? s.seatKind : '')
/** 大字：訂好的車是幾點在哪裡上車，其他的是幾點做什麼。很長的名稱不放大，寫在下一行。 */
export function headline(s: Stop): { value: string; more: string } {
  const [time, name] = isTimed(s) ? [s.dep, s.from] : [saidTime(s), titleOf(s)]
  return name.length > 14 || /\d/.test(name)
    ? { value: time, more: name }
    : { value: `${time} ${name}`.trim(), more: '' }
}
export const booked = (stops: Stop[]) => stops.filter(isTimed)
