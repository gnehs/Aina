/**
 * The sample trip to Hokkaido, in any language: words.ts has what it says. Change the plan here. It is
 * always in July, for the lavender: the next 12 July that is at least two weeks away, so the weekdays and
 * the year are worked out each time. The flights, trains' seats, hotels, pass and prices are made up; the
 * places and where they are are real (© OpenStreetMap).
 */
import type { Language } from '../languages'
import { addDays, written } from './dates'
import type { StarterWords } from './words'

type TravelWords = StarterWords['travel']
type PlaceKey = keyof TravelWords['places']
type HotelKey = keyof TravelWords['hotels']

export const travelIcon = 'suitcase'
export const nodeIcons = {
  overview: 'notebook',
  app: 'map-point',
  data: 'checklist',
  costs: 'calendar',
  ideas: 'notebook',
} as const

/** The least there is between the day the project is made and the day the trip leaves. */
export const leastDaysAhead = 14
export const tripDays = 6
const travellers = 2
/** Estimates for what has no price of its own, for both of them. */
const estimates = { meals: 45_000, tickets: 16_000 }

/** The first 12 July that is `leastDaysAhead` or more after `today`. */
export function leavesOn(today: string): string {
  const earliest = addDays(today, leastDaysAhead)
  const year = Number(earliest.slice(0, 4))
  return earliest <= `${year}-07-12` ? `${year}-07-12` : `${year + 1}-07-12`
}

/** Where each place is, and whether its station is called by another name in the plan. */
const places: Readonly<Record<PlaceKey, readonly [lat: number, lon: number, station?: true]>> = {
  chitose: [42.7878079, 141.6808693],
  sapporo: [43.0686555, 141.350787, true],
  odori: [43.0599018, 141.3475101],
  susukino: [43.0553612, 141.3533762, true],
  tower: [43.0611129, 141.3564484],
  market: [43.0582472, 141.3584604],
  otaru: [43.1974531, 140.9941021, true],
  canal: [43.2020231, 141.0006005],
  musicBox: [43.1905785, 141.007792],
  asahikawa: [43.7627501, 142.3579263, true],
  zoo: [43.7686424, 142.4792729],
  biei: [43.5909601, 142.4612251, true],
  bluePond: [43.4934902, 142.6140976],
  shikisai: [43.5280873, 142.4660497],
  tomita: [43.4172981, 142.4254766],
  furano: [43.3469008, 142.3916593, true],
}

const hotels: readonly {
  readonly key: HotelKey
  readonly at: readonly [number, number]
  readonly city: PlaceKey
  readonly in: number
  readonly out: number
  readonly outTime: string
  readonly price: number
  readonly paid: keyof TravelWords['paid']
}[] = [
  {
    key: 'north',
    at: [43.064, 141.349],
    city: 'sapporo',
    in: 0,
    out: 2,
    outTime: '11:00',
    price: 28_000,
    paid: 'later',
  },
  {
    key: 'hill',
    at: [43.7665, 142.36],
    city: 'asahikawa',
    in: 2,
    out: 4,
    outTime: '10:00',
    price: 22_000,
    paid: 'done',
  },
  {
    key: 'lavender',
    at: [43.0655, 141.3545],
    city: 'sapporo',
    in: 4,
    out: 5,
    outTime: '11:00',
    price: 15_000,
    paid: 'later',
  },
]

const passPrice = 40_000

type Stop = {
  readonly key: keyof TravelWords['stops']
  readonly day: number
  readonly time: string
  readonly kind: keyof TravelWords['kinds']
  /** Where the day has got to by then. */
  readonly in: PlaceKey | keyof TravelWords['areas']
  readonly status?: 'booked' | 'open'
  readonly train?: keyof TravelWords['trains']
  /** A ride: from where, to where, and when it leaves and arrives once that is known. */
  readonly ride?: readonly [from: PlaceKey | 'taoyuan', to: PlaceKey | 'taoyuan', dep?: string, arr?: string]
  readonly seat?: readonly [car: number, seats: readonly [string, string]]
  readonly seatKind?: keyof TravelWords['seatKinds']
  /** The place on the map. A ride has its two ends instead. */
  readonly map?: PlaceKey | 'taoyuan'
}

const stops: readonly Stop[] = [
  { key: 'early', day: 0, time: '07:00', kind: 'flight', in: 'taoyuanAirport', map: 'taoyuan' },
  {
    key: 'flyOut',
    day: 0,
    time: '09:00',
    kind: 'flight',
    in: 'newChitose',
    status: 'booked',
    train: 'dm101',
    ride: ['taoyuan', 'chitose', '09:10', '13:50'],
  },
  {
    key: 'airportIn',
    day: 0,
    time: '15:00',
    kind: 'rail',
    in: 'sapporo',
    status: 'booked',
    train: 'airport901',
    ride: ['chitose', 'sapporo', '15:00', '15:37'],
    seat: [4, ['5A', '5B']],
    seatKind: 'luggage',
  },
  { key: 'odori', day: 0, time: '17:00', kind: 'sight', in: 'sapporo', map: 'odori' },
  { key: 'soupCurry', day: 0, time: '19:00', kind: 'food', in: 'susukinoArea', map: 'susukino' },
  {
    key: 'toOtaru',
    day: 1,
    time: '09:00',
    kind: 'rail',
    in: 'otaru',
    train: 'airportLine',
    ride: ['sapporo', 'otaru'],
    seatKind: 'free',
  },
  { key: 'canal', day: 1, time: '10:00', kind: 'sight', in: 'otaru', map: 'canal' },
  { key: 'musicBox', day: 1, time: '11:30', kind: 'sight', in: 'otaru', map: 'musicBox' },
  { key: 'sushi', day: 1, time: '13:00', kind: 'food', in: 'otaru', status: 'open' },
  {
    key: 'fromOtaru',
    day: 1,
    time: '16:00',
    kind: 'rail',
    in: 'sapporo',
    train: 'airportLine',
    ride: ['otaru', 'sapporo'],
    seatKind: 'free',
  },
  { key: 'tower', day: 1, time: '19:00', kind: 'sight', in: 'sapporo', map: 'tower' },
  {
    key: 'toAsahikawa',
    day: 2,
    time: '09:00',
    kind: 'rail',
    in: 'asahikawa',
    status: 'booked',
    train: 'lilac',
    ride: ['sapporo', 'asahikawa', '09:00', '10:25'],
    seat: [3, ['7C', '7D']],
    seatKind: 'luggage',
  },
  { key: 'zoo', day: 2, time: '12:00', kind: 'sight', in: 'asahikawa', map: 'zoo' },
  { key: 'ramen', day: 2, time: '18:00', kind: 'food', in: 'nearAsahikawa', map: 'asahikawa' },
  {
    key: 'toBiei',
    day: 3,
    time: '08:30',
    kind: 'rail',
    in: 'biei',
    train: 'furanoLine',
    ride: ['asahikawa', 'biei'],
    seatKind: 'free',
  },
  { key: 'bluePond', day: 3, time: '10:00', kind: 'sight', in: 'biei', map: 'bluePond' },
  { key: 'shikisai', day: 3, time: '12:00', kind: 'sight', in: 'biei', map: 'shikisai' },
  { key: 'tomita', day: 3, time: '14:30', kind: 'sight', in: 'nakafurano', map: 'tomita' },
  {
    key: 'fromFurano',
    day: 3,
    time: '17:00',
    kind: 'rail',
    in: 'asahikawa',
    train: 'furanoLine',
    ride: ['furano', 'asahikawa'],
    seatKind: 'free',
  },
  {
    key: 'toSapporo',
    day: 4,
    time: '10:00',
    kind: 'rail',
    in: 'sapporo',
    status: 'booked',
    train: 'kamui',
    ride: ['asahikawa', 'sapporo', '10:00', '11:25'],
    seat: [4, ['2A', '2B']],
    seatKind: 'reserved',
  },
  { key: 'free', day: 4, time: '', kind: 'sight', in: 'sapporo', status: 'open' },
  { key: 'seafood', day: 5, time: '08:00', kind: 'food', in: 'sapporo', map: 'market' },
  {
    key: 'airportOut',
    day: 5,
    time: '10:30',
    kind: 'rail',
    in: 'newChitose',
    status: 'booked',
    train: 'airport906',
    ride: ['sapporo', 'chitose', '10:30', '11:08'],
    seat: [4, ['8C', '8D']],
    seatKind: 'luggage',
  },
  {
    key: 'flyHome',
    day: 5,
    time: '14:30',
    kind: 'flight',
    in: 'taoyuan',
    status: 'booked',
    train: 'dm102',
    ride: ['chitose', 'taoyuan', '14:30', '17:40'],
  },
]

/** Days from the first one: before the trip is below zero. */
const prep: readonly { readonly key: keyof TravelWords['prep']; readonly due: number; readonly done?: true }[] = [
  { key: 'passport', due: -72, done: true },
  { key: 'insurance', due: -7 },
  { key: 'sushi', due: -6 },
  { key: 'sim', due: -4 },
  { key: 'afternoon', due: 4 },
]

/** The day of the trip with the afternoon still open, which the ideas are about. */
const openDay = 4

type Cells = Record<string, string | number | boolean>

const listed = <K extends string>(record: Readonly<Record<K, unknown>>) => Object.keys(record) as K[]

export function travelPlan(today: string, words: StarterWords) {
  const w = words.travel
  const c = w.columns
  const first = leavesOn(today)
  const days = Array.from({ length: tripDays }, (_, i) => addDays(first, i))
  const day = (i: number) => addDays(first, i)
  const short = (i: number) => written(day(i), words.days).short
  /** Month and day without the weekday, as the headings and the things to do name a day. */
  const bare = (i: number) => `${Number(day(i).slice(5, 7))}/${Number(day(i).slice(8))}`
  const dates = { sushi: bare(1), open: bare(openDay) }
  const filled = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => dates[k as keyof typeof dates] ?? '')
  const placeName = (key: PlaceKey | 'taoyuan') => (key === 'taoyuan' ? w.taoyuan : w.places[key])
  const areaName = (key: Stop['in']) =>
    key in w.areas ? w.areas[key as keyof TravelWords['areas']] : w.places[key as PlaceKey]
  const note = (notes: Readonly<Record<string, string>>, key: string) => filled(notes[key] ?? '')

  const rows: Readonly<Record<keyof TravelWords['tables'], readonly Cells[]>> = {
    plan: stops.map((s, i) => {
      const [from, to, dep, arr] = s.ride ?? []
      return {
        [c.plan.name]: w.stops[s.key],
        [c.plan.date]: day(s.day),
        ...(s.time ? { [c.plan.time]: s.time } : {}),
        [c.plan.order]: i + 1,
        [c.plan.kind]: w.kinds[s.kind],
        [c.plan.area]: areaName(s.in),
        [c.plan.status]: w.statuses[s.status ?? 'plan'],
        ...(s.train ? { [c.plan.train]: w.trains[s.train] } : {}),
        ...(from && to ? { [c.plan.from]: placeName(from), [c.plan.to]: placeName(to) } : {}),
        ...(dep && arr ? { [c.plan.dep]: dep, [c.plan.arr]: arr } : {}),
        ...(s.seat
          ? {
              [c.plan.seat]: w.app.car
                .replace('{car}', String(s.seat[0]))
                .replace('{seats}', s.seat[1].join(w.app.seatSep)),
            }
          : {}),
        ...(s.seatKind ? { [c.plan.seatKind]: w.seatKinds[s.seatKind] } : {}),
        [c.plan.note]: note(w.stopNotes, s.key),
        ...(s.map ? { [c.plan.map]: placeName(s.map) } : {}),
      }
    }),
    days: days.map((date, i) => {
      const key = listed(w.dayTitles)[i] ?? 'd0'
      return { [c.days.title]: w.dayTitles[key], [c.days.date]: date, [c.days.note]: note(w.dayNotes, key) }
    }),
    stays: hotels.map((h) => {
      const said = w.hotels[h.key]
      return {
        [c.stays.name]: said.name,
        [c.stays.city]: w.places[h.city],
        [c.stays.checkIn]: day(h.in),
        [c.stays.checkOut]: day(h.out),
        [c.stays.inTime]: '15:00',
        [c.stays.outTime]: h.outTime,
        [c.stays.room]: said.room,
        [c.stays.site]: w.bookingSite,
        [c.stays.code]: `DEMO-${day(h.in).slice(5, 7)}${day(h.in).slice(8)}`,
        [c.stays.price]: h.price,
        [c.stays.paid]: w.paid[h.paid],
        [c.stays.breakfast]: said.breakfast,
        [c.stays.cancel]: said.cancel,
        [c.stays.note]: w.hotelNote,
        [c.stays.map]: said.short,
      }
    }),
    passes: [
      {
        [c.passes.name]: w.pass.name,
        [c.passes.start]: day(0),
        [c.passes.end]: day(openDay),
        [c.passes.code]: 'DEMO-PASS',
        [c.passes.count]: travellers,
        [c.passes.price]: passPrice,
        [c.passes.collect]: w.pass.collect,
        [c.passes.bring]: w.pass.bring,
        [c.passes.covers]: w.pass.covers,
        [c.passes.excludes]: w.pass.excludes,
        [c.passes.note]: w.pass.note,
      },
    ],
    prep: prep.map((p) => ({
      [c.prep.task]: filled(w.prep[p.key]),
      [c.prep.due]: day(p.due),
      [c.prep.done]: p.done === true,
      [c.prep.note]: note(w.prepNotes, p.key),
    })),
    places: [
      ...listed(places).map((key) => {
        const [lat, lon, station] = places[key]
        return {
          [c.places.name]: w.places[key],
          ...(station ? { [c.places.aliases]: w.app.station.replace('{name}', w.places[key]) } : {}),
          [c.places.lat]: lat,
          [c.places.lon]: lon,
          [c.places.source]: 'OpenStreetMap',
        }
      }),
      ...hotels.map((h) => ({
        [c.places.name]: w.hotels[h.key].name,
        [c.places.aliases]: w.hotels[h.key].short,
        [c.places.lat]: h.at[0],
        [c.places.lon]: h.at[1],
        [c.places.source]: w.madeUp,
      })),
    ],
  }

  const costs: readonly (readonly [item: string, yen: number, note: string])[] = [
    ...hotels.map((h) => [w.hotels[h.key].name, h.price, w.paid[h.paid]] as const),
    [w.pass.name, passPrice, ''],
    [w.costs.meals, estimates.meals, w.costs.estimate],
    [w.costs.tickets, estimates.tickets, w.costs.estimate],
  ]
  return {
    first,
    days,
    written: days.map((d) => written(d, words.days)),
    /** The first evening with nothing booked for dinner after it, as the welcome doc asks for one. */
    openEvening: short(openDay),
    ideasDay: bare(openDay),
    rows,
    costs,
  }
}

export type TravelPlan = ReturnType<typeof travelPlan>

/** The six tables of the database, in the order they are made. */
export function tablesOf(w: TravelWords) {
  const c = w.columns
  const text = (name: string) => ({ name, type: 'text' })
  const numeric = (name: string) => ({ name, type: 'number' })
  const date = (name: string) => ({ name, type: 'date' })
  const select = (name: string, options: Readonly<Record<string, string>>) => ({
    name,
    type: 'select',
    options: Object.values(options),
  })
  const p = c.plan
  const s = c.stays
  const x = c.passes
  return {
    plan: [
      text(p.name),
      date(p.date),
      text(p.time),
      numeric(p.order),
      select(p.kind, w.kinds),
      text(p.area),
      select(p.status, w.statuses),
      text(p.train),
      text(p.from),
      text(p.to),
      text(p.dep),
      text(p.arr),
      text(p.seat),
      select(p.seatKind, w.seatKinds),
      text(p.note),
      text(p.map),
    ],
    days: [text(c.days.title), date(c.days.date), text(c.days.note)],
    stays: [
      text(s.name),
      text(s.city),
      date(s.checkIn),
      date(s.checkOut),
      text(s.inTime),
      text(s.outTime),
      text(s.room),
      text(s.site),
      text(s.code),
      numeric(s.price),
      text(s.paid),
      text(s.breakfast),
      text(s.cancel),
      text(s.note),
      text(s.map),
    ],
    passes: [
      text(x.name),
      date(x.start),
      date(x.end),
      text(x.code),
      numeric(x.count),
      numeric(x.price),
      text(x.collect),
      text(x.bring),
      text(x.covers),
      text(x.excludes),
      text(x.note),
    ],
    prep: [text(c.prep.task), date(c.prep.due), { name: c.prep.done, type: 'bool' }, text(c.prep.note)],
    places: [
      text(c.places.name),
      text(c.places.aliases),
      numeric(c.places.lat),
      numeric(c.places.lon),
      text(c.places.source),
    ],
  }
}

/** The expenses as cells, the sums left to the sheet. */
export function costGrid(plan: TravelPlan, w: TravelWords) {
  const last = plan.costs.length + 1
  const values: (string | number | null)[][] = [
    [w.costs.item, w.costs.yen, w.costs.note],
    ...plan.costs.map(([item, yen, note]) => [item, yen, note || null]),
    [w.costs.total, `=SUM(B2:B${last})`, null],
    [w.costs.each, `=ROUND(B${last + 1}/${travellers},0)`, null],
  ]
  return { values, widths: w.costs.widths }
}

export type CostGrid = ReturnType<typeof costGrid>

type Paths = {
  readonly title: string
  readonly app: string
  readonly data: string
  readonly costs: string
  readonly ideas: string
}

export function overview(plan: TravelPlan, w: TravelWords, paths: Paths): string {
  return w.overview({
    ...paths,
    first: plan.written[0]?.long ?? '',
    last: plan.written.at(-1)?.long ?? '',
  })
}

export const ideasDoc = (plan: TravelPlan, w: TravelWords) => w.ideas(plan.ideasDay)

/** What the APP is told about what it reads: written into its `source.ts`. */
export type TripSource = {
  readonly database: string
  readonly ideas: string
  readonly tables: TravelWords['tables']
  readonly columns: TravelWords['columns']
  readonly kinds: TravelWords['kinds']
  readonly statuses: TravelWords['statuses']
  readonly seatKinds: TravelWords['seatKinds']
}

/** How the labels on the map are asked for in each language. */
const mapLanguages = { 'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans', en: 'en', ja: 'ja' } as const

/** The files the APP's source is given beside its own, in the maker's language. */
export function travelGenerated(database: string, ideas: string, w: TravelWords, language: Language) {
  const module = (name: string, value: object) => `export const ${name} = ${JSON.stringify(value, null, 2)} as const\n`
  const { tables, columns, kinds, statuses, seatKinds } = w
  const source: TripSource = { database, ideas, tables, columns, kinds, statuses, seatKinds }
  const words = { ...w.app, lang: language, mapLang: mapLanguages[language] }
  return { 'src/words.ts': module('words', words), 'src/source.ts': module('source', source) }
}

export const appTitle = (plan: TravelPlan, w: TravelWords) => w.pages.app.replace('{month}', plan.first.slice(0, 7))
