/**
 * What the sample food map is made of. The shops and awards are made up (food-data.ts); words.ts has their
 * names and what the project says about them, in each language.
 */
import { type MadeUpShop, shops } from './food-data'
import type { StarterWords } from './words'

type FoodWords = StarterWords['food']
type StoreColumn = keyof FoodWords['columns']['stores']
type AwardColumn = keyof FoodWords['columns']['awards']
type Prize = keyof FoodWords['prizes']

export const foodIcon = 'map-point'
export const nodeIcons = { app: 'map-point', data: 'checklist', about: 'notebook' } as const

/** What the APP is told about the database it reads: written into its `source.ts`. */
export type FoodSource = {
  readonly database: string
  readonly stores: { readonly table: string; readonly columns: Readonly<Record<StoreColumn, string>> }
  readonly awards: { readonly table: string; readonly columns: Readonly<Record<AwardColumn, string>> }
  readonly prizes: Readonly<Record<Prize, string>>
  /** The city of a shop that only sells online. */
  readonly online: string
}

type Cells = Record<string, string | number | boolean | string[]>
export type FoodRow = { readonly rowId?: string; readonly create?: true; readonly cells: Cells }

const prizeOf = { p: 'plate', s: 'sweet', b: 'bib' } as const satisfies Record<string, Prize>

/** The awards of a shop, out of the short way food-data.ts writes them. */
function awardsOf(written: string) {
  return written.split(' ').map((one) => {
    const [, kind = 'b', year = '', count, fresh] = /^([psb])(\d\d)(?:=(\d+))?(!)?$/.exec(one) ?? []
    return {
      prize: prizeOf[kind as keyof typeof prizeOf],
      year: `20${year}`,
      count: Number(count ?? 1),
      fresh: !!fresh,
    }
  })
}

/** As many dishes as there were wins, so far as the shop has them; each year starts at another. */
function won(dishes: readonly string[], count: number, year: string) {
  const turned = Number(year) % dishes.length
  return [...dishes.slice(turned), ...dishes.slice(0, turned)].slice(0, count)
}

function shopRows(w: FoodWords, shop: MadeUpShop) {
  const [id, city, district, at, cuisine, dishes, awards] = shop
  const { stores: s, awards: a } = w.columns
  const name = w.shops[id]
  const rowId = `row_${id}`
  const address = district
    ? w.address.replace('{city}', w.cities[city]).replace('{district}', w.districts[district])
    : ''
  const cooks = dishes.split(' ').map((dish) => w.dishes[dish as keyof FoodWords['dishes']])
  const store: FoodRow = {
    rowId,
    create: true,
    cells: {
      [s.name]: name,
      [s.city]: w.cities[city],
      ...(address ? { [s.address]: address } : {}),
      [s.cuisine]: w.cuisines[cuisine],
      ...(at ? { [s.lat]: at[0], [s.lng]: at[1] } : {}),
      [s.demo]: true,
    },
  }
  const prizes: FoodRow[] = awardsOf(awards).map(({ prize, year, count, fresh }) => ({
    cells: {
      [a.name]: name,
      [a.store]: [rowId],
      [a.prize]: w.prizes[prize],
      [a.year]: year,
      [a.count]: count,
      // A pick names no dishes, only that the place is worth it.
      ...(prize === 'bib' ? {} : { [a.dishes]: won(cooks, count, year).join(w.app.dishSep) }),
      ...(fresh ? { [a.fresh]: true } : {}),
    },
  }))
  return { store, prizes }
}

export function foodRows(w: FoodWords) {
  const made = shops.map((shop) => shopRows(w, shop))
  return { stores: made.map((x) => x.store), awards: made.flatMap((x) => x.prizes) }
}

export type FoodRows = ReturnType<typeof foodRows>

const distinct = (rows: readonly FoodRow[], column: string) => [
  ...new Set(rows.flatMap(({ cells }) => (typeof cells[column] === 'string' ? [cells[column]] : []))),
]

/** The two tables, the shops first since the awards point at them. A choice offers what the rows hold. */
export function foodTables(w: FoodWords, rows: FoodRows) {
  const { stores: s, awards: a } = w.columns
  const text = (name: string) => ({ name, type: 'text' })
  const numeric = (name: string) => ({ name, type: 'number' })
  const select = (name: string, options: readonly string[]) => ({ name, type: 'select', options })
  return [
    {
      name: w.tables.stores,
      columns: [
        text(s.name),
        select(s.city, distinct(rows.stores, s.city)),
        text(s.address),
        text(s.phone),
        text(s.cuisine),
        numeric(s.lat),
        numeric(s.lng),
        select(s.located, Object.values(w.methods)),
        text(s.otherNames),
        text(s.note),
        { name: s.demo, type: 'bool' },
      ],
    },
    {
      name: w.tables.awards,
      columns: [
        text(a.name),
        { name: a.store, type: 'relation', table: w.tables.stores },
        select(a.prize, Object.values(w.prizes)),
        select(a.year, distinct(rows.awards, a.year).sort().reverse()),
        numeric(a.count),
        text(a.dishes),
        { name: a.source, type: 'url' },
        { name: a.fresh, type: 'bool' },
      ],
    },
  ]
}

export const foodSource = (database: string, w: FoodWords): FoodSource => ({
  database,
  stores: { table: w.tables.stores, columns: w.columns.stores },
  awards: { table: w.tables.awards, columns: w.columns.awards },
  prizes: w.prizes,
  online: w.cities.online,
})

export const foodDoc = (w: FoodWords, at: { readonly project: string; readonly app: string; readonly data: string }) =>
  w.doc({
    app: at.app,
    data: at.data,
    names: { project: at.project, stores: w.tables.stores, awards: w.tables.awards, app: w.pages.app },
    stores: w.columns.stores,
    awards: w.columns.awards,
  })

/** Nothing on the cover goes out of date when the shops are changed, only when the awards are others. */
export const foodCover = (w: FoodWords) => ({
  line: w.cover.line,
  points: [w.app.plate, w.app.sweet, w.app.bib, w.cover.dishes],
})

/** The files the APP's source is given beside its own, in the maker's language. */
export function foodGenerated(database: string, w: FoodWords) {
  const module = (name: string, value: object) => `export const ${name} = ${JSON.stringify(value, null, 2)} as const\n`
  return {
    'src/words.ts': module('words', w.app),
    'src/source.ts': module('source', foodSource(database, w)),
  }
}
