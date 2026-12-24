/**
 * What the sample trip is made of, in any language: words.ts has what it says. Change the plan here. Every
 * day is counted from the day the project is made, so it never goes out of date.
 */
import { addDays, written } from './dates'
import type { StarterWords } from './words'

type TravelWords = StarterWords['travel']

export const travelIcon = 'suitcase'
/** How long after making it the trip leaves, and how many days it lasts. */
export const leavesAfterDays = 60
export const tripDays = 5

export const nodeIcons = { overview: 'notebook', schedule: 'calendar', data: 'checklist', app: 'check-circle' } as const

/** The three tables, in the order they are made: each may only point at one before it. */
export function tablesOf(w: TravelWords) {
  const { places, bookings, plan } = w.columns
  const select = (name: string, options: object) => ({ name, type: 'select', options: Object.values(options) })
  const toPlace = (name: string) => ({ name, type: 'relation', table: w.tables.places })
  return {
    places: [
      { name: places.name, type: 'text' },
      select(places.city, w.cities),
      select(places.kind, w.placeKinds),
      select(places.wish, w.wishes),
      { name: places.note, type: 'text' },
    ],
    bookings: [
      { name: bookings.name, type: 'text' },
      select(bookings.kind, w.bookingKinds),
      { name: bookings.date, type: 'date' },
      { name: bookings.time, type: 'text' },
      select(bookings.status, w.statuses),
      toPlace(bookings.place),
      { name: bookings.cost, type: 'number' },
      { name: bookings.note, type: 'text' },
    ],
    plan: [
      { name: plan.item, type: 'text' },
      { name: plan.date, type: 'date' },
      { name: plan.time, type: 'text' },
      toPlace(plan.place),
      { name: plan.done, type: 'bool' },
      { name: plan.note, type: 'text' },
    ],
  }
}

type Place = keyof TravelWords['places']

const places = [
  { place: 'kiyomizu', city: 'kyoto', kind: 'temple', wish: 'must' },
  { place: 'inari', city: 'kyoto', kind: 'temple', wish: 'must' },
  { place: 'arashiyama', city: 'kyoto', kind: 'walk', wish: 'must' },
  { place: 'nishiki', city: 'kyoto', kind: 'market', wish: 'maybe' },
  { place: 'kinkakuji', city: 'kyoto', kind: 'temple', wish: 'maybe' },
  { place: 'nara', city: 'nara', kind: 'walk', wish: 'must' },
  { place: 'castle', city: 'osaka', kind: 'walk', wish: 'maybe' },
  { place: 'dotonbori', city: 'osaka', kind: 'night', wish: 'must' },
] as const satisfies readonly { place: Place; [key: string]: string }[]

type Booking = {
  readonly booking: keyof TravelWords['bookings']
  readonly kind: keyof TravelWords['bookingKinds']
  readonly day: number
  readonly time: string
  readonly status: keyof TravelWords['statuses']
  /** In the same made-up yen as the expense table of the sheet. */
  readonly cost: number
  readonly place?: Place
}

const bookings: readonly Booking[] = [
  { booking: 'outbound', kind: 'flight', day: 0, time: '09:00', status: 'confirmed', cost: 36_000 },
  { booking: 'inn', kind: 'stay', day: 0, time: '15:00', status: 'confirmed', cost: 48_000 },
  { booking: 'express', kind: 'transport', day: 0, time: '13:30', status: 'pending', cost: 9_000 },
  { booking: 'tofu', kind: 'food', day: 2, time: '12:00', status: 'pending', cost: 7_500, place: 'arashiyama' },
  { booking: 'dinner', kind: 'food', day: 3, time: '18:30', status: 'open', cost: 9_000, place: 'dotonbori' },
  { booking: 'homebound', kind: 'flight', day: 4, time: '17:00', status: 'confirmed', cost: 36_000 },
]

/** `hours` is how long it takes in the schedule: the colored block covers that many rows. */
type Stop = {
  readonly day: number
  readonly at: number
  readonly hours: number
  readonly color: keyof typeof colors
} & (
  | { readonly stop: keyof TravelWords['stops']; readonly place?: Place }
  /** Called what the place is called. */
  | { readonly stop?: undefined; readonly place: Place }
)

const colors = { move: '#cfe2ff', see: '#d3ecd6', eat: '#ffe6b3', rest: '#e6dcf5' } as const

const stops: readonly Stop[] = [
  { day: 0, at: 9, hours: 4, color: 'move', stop: 'flyOut' },
  { day: 0, at: 13, hours: 2, color: 'move', stop: 'toKyoto' },
  { day: 0, at: 15, hours: 1, color: 'rest', stop: 'luggage' },
  { day: 0, at: 17, hours: 2, color: 'eat', place: 'nishiki' },
  { day: 1, at: 9, hours: 3, color: 'see', place: 'kiyomizu' },
  { day: 1, at: 12, hours: 1, color: 'eat', stop: 'lunch' },
  { day: 1, at: 14, hours: 3, color: 'see', place: 'inari' },
  { day: 2, at: 9, hours: 3, color: 'see', stop: 'bamboo', place: 'arashiyama' },
  { day: 2, at: 12, hours: 2, color: 'eat', stop: 'tofu' },
  { day: 2, at: 15, hours: 2, color: 'see', place: 'kinkakuji' },
  { day: 3, at: 9, hours: 4, color: 'see', place: 'nara' },
  { day: 3, at: 14, hours: 3, color: 'see', place: 'castle' },
  { day: 3, at: 18, hours: 3, color: 'eat', place: 'dotonbori' },
  { day: 4, at: 10, hours: 2, color: 'see', stop: 'souvenirs' },
  { day: 4, at: 14, hours: 2, color: 'move', stop: 'toAirport' },
  { day: 4, at: 17, hours: 4, color: 'move', stop: 'flyHome' },
]

const firstHour = 9
const lastHour = 21
const travellers = 3
/** Estimates for what has no booking: meals out and tickets, for everyone. */
const estimates = { meals: 30_000, tickets: 12_000 }

const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`
const calledOf = (s: Stop, w: TravelWords) => (s.stop ? w.stops[s.stop] : w.places[s.place])
/** Not everything has a note. */
const noteOf = (notes: Readonly<Record<string, string>>, key: string | undefined) => (key && notes[key]) || ''

export function travelPlan(today: string, words: StarterWords) {
  const w = words.travel
  const days = Array.from({ length: tripDays }, (_, i) => addDays(today, leavesAfterDays + i))
  const day = (i: number) => days[i] ?? days[0] ?? today

  const { places: p, bookings: b, plan: s } = w.columns
  const rows = {
    places: places.map((x) => ({
      [p.name]: w.places[x.place],
      [p.city]: w.cities[x.city],
      [p.kind]: w.placeKinds[x.kind],
      [p.wish]: w.wishes[x.wish],
      [p.note]: noteOf(w.placeNotes, x.place),
    })),
    bookings: bookings.map((x) => ({
      [b.name]: w.bookings[x.booking],
      [b.kind]: w.bookingKinds[x.kind],
      [b.date]: day(x.day),
      [b.time]: x.time,
      [b.status]: w.statuses[x.status],
      ...(x.place ? { [b.place]: [w.places[x.place]] } : {}),
      [b.cost]: x.cost,
      [b.note]: noteOf(w.bookingNotes, x.booking),
    })),
    plan: stops.map((x) => ({
      [s.item]: calledOf(x, w),
      [s.date]: day(x.day),
      [s.time]: hourText(x.at),
      ...(x.place ? { [s.place]: [w.places[x.place]] } : {}),
      [s.done]: false,
      [s.note]: noteOf(w.stopNotes, x.stop),
    })),
  }

  const costs: readonly (readonly [string, number])[] = [
    ...(['flight', 'stay', 'transport', 'food'] as const).map(
      (kind) =>
        [
          w.sheet.booked(w.bookingKinds[kind]),
          bookings.filter((x) => x.kind === kind).reduce((sum, x) => sum + x.cost, 0),
        ] as const,
    ),
    [w.sheet.meals, estimates.meals],
    [w.sheet.tickets, estimates.tickets],
  ]
  return { days, written: days.map((d) => written(d, words.days)), rows, costs }
}

export type TravelPlan = ReturnType<typeof travelPlan>

export function overview(
  plan: TravelPlan,
  w: TravelWords,
  paths: { readonly calendar: string; readonly data: string; readonly schedule: string; readonly app: string },
): string {
  const [first, last] = [plan.written[0], plan.written.at(-1)]
  return w.overview({
    ...paths,
    first: first?.long ?? '',
    last: last?.long ?? '',
    leaving: first?.short ?? '',
    days: tripDays,
  })
}

/** The schedule as cells: one column a day, one row an hour, and the expenses below. */
export function scheduleGrid(plan: TravelPlan, w: TravelWords) {
  const hours = Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i)
  const header = [w.sheet.time, ...plan.written.map((d, i) => w.sheet.day(i + 1, d.short))]
  const body = hours.map((h) => [
    // A time of day, as a sheet keeps one: the part of the day that has passed.
    h / 24,
    ...plan.days.map((_, day) => {
      const stop = stops.find((s) => s.day === day && s.at === h)
      return stop ? calledOf(stop, w) : ''
    }),
  ])
  const blocks = stops.map((s) => ({
    row: 1 + s.at - firstHour,
    col: 1 + s.day,
    rows: Math.min(s.hours, lastHour - s.at + 1),
    color: colors[s.color],
  }))

  /** Zero-based row where the expense table starts, one empty row below the hours. */
  const expensesAt = body.length + 2
  const firstItem = expensesAt + 2
  const lastItem = firstItem + plan.costs.length - 1
  const expenses: (readonly [string, string | number])[] = [
    [w.sheet.expenses, ''],
    [w.sheet.item, w.sheet.yen],
    ...plan.costs,
    [w.sheet.total, `=SUM(B${firstItem + 1}:B${lastItem + 1})`],
    [w.sheet.each, `=ROUND(B${lastItem + 2}/${travellers},0)`],
  ]
  const widths = header.map((_, c) => (c === 0 ? w.sheet.widths.hours : w.sheet.widths.day))
  return { header, body, blocks, expensesAt, expenses, widths }
}

export type ScheduleGrid = ReturnType<typeof scheduleGrid>
