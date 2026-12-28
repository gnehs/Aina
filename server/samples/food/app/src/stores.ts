import { type AinaError, sql, watch } from '@aina/sdk'
import { useEffect, useState } from 'react'
import { source } from './source'
import { words } from './words'

/** `plate`, `sweet` or `bib`, or else the name of an award added to the database later. */
export type Prize = string
/** 排在前面的先當主要的樣子。bib 是推薦，沒有得獎數，不算進總獎數。 */
export const KNOWN = ['plate', 'sweet', 'bib'] as const
export type Known = (typeof KNOWN)[number]
export const isKnown = (prize: Prize): prize is Known => (KNOWN as readonly string[]).includes(prize)
export const prizeName = (prize: Prize) => (isKnown(prize) ? words[prize] : prize)
const rank = (prize: Prize) => (isKnown(prize) ? KNOWN.indexOf(prize) : KNOWN.length)
const byRank = (a: Prize, b: Prize) => rank(a) - rank(b) || a.localeCompare(b)
/** 這些紀錄裡有哪幾種獎。 */
export const prizesIn = (awards: Award[]) => [...new Set(awards.map((a) => a.prize))].sort(byRank)
export type Award = {
  prize: Prize
  year: string
  count: number
  dishes: string
  name: string
  source: string
  /** 今年第一次入選。 */
  fresh: boolean
}
export type Store = {
  id: string
  name: string
  city: string
  address: string
  phone: string
  cuisine: string
  at: [number, number] | null
  located: string
  otherNames: string
  note: string
  /** 範例附的虛構店家。 */
  demo: boolean
  awards: Award[]
}

const PAGE = 500
const { stores: shop, awards: won } = source
const s = (column: keyof typeof shop.columns) => `s."${shop.columns[column]}"`
const r = (column: keyof typeof won.columns) => `r."${won.columns[column]}"`
const page = (offset: number) => `
  WITH a AS (
    SELECT j.value AS store, json_group_array(json_array(${r('prize')}, ${r('year')}, ${r('count')}, ${r('dishes')}, ${r('name')}, ${r('source')}, ${r('fresh')})) AS awards
    FROM "${won.table}" r, json_each(${r('store')}) j
    GROUP BY j.value
  )
  SELECT s._row_id, ${s('name')}, ${s('city')}, ${s('address')}, ${s('phone')}, ${s('cuisine')}, ${s('lat')}, ${s('lng')}, ${s('located')}, ${s('otherNames')}, ${s('note')}, ${s('demo')}, a.awards
  FROM "${shop.table}" s JOIN a ON a.store = s._row_id
  ORDER BY s._row_id
  LIMIT ${PAGE} OFFSET ${offset}`

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value))
const prizeOf = (name: string): Prize => KNOWN.find((prize) => source.prizes[prize] === name) ?? name

type Listed = [string, string | null, number | null, string | null, string | null, string | null, number | null]

function toStore(row: (string | number | null)[]): Store {
  const [id, name, city, address, phone, cuisine, lat, lng, located, otherNames, note, demo, awards] = row
  const list = JSON.parse(text(awards) || '[]') as Listed[]
  return {
    id: text(id),
    name: text(name),
    city: text(city),
    address: text(address),
    phone: text(phone),
    cuisine: text(cuisine),
    at: typeof lat === 'number' && typeof lng === 'number' ? [lat, lng] : null,
    located: text(located),
    otherNames: text(otherNames),
    note: text(note),
    demo: !!demo,
    awards: list
      .flatMap(([option, year, count, dishes, listed, from, fresh]) => {
        const prize = prizeOf(text(option))
        if (!prize) return []
        return {
          prize,
          year: text(year),
          // 沒填得獎數的紀錄算一個。
          count: Number(count ?? 1),
          dishes: text(dishes),
          name: text(listed),
          source: text(from),
          fresh: !!fresh,
        }
      })
      .sort((a, b) => b.year.localeCompare(a.year) || byRank(a.prize, b.prize)),
  }
}

async function loadAll(): Promise<Store[]> {
  const stores: Store[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { rows, more } = await sql(page(offset))
    stores.push(...rows.map(toStore))
    if (!more && rows.length < PAGE) return stores
  }
}

/** 名單裡有哪幾年，新的在前。選了獎項時只算那一種。 */
export const yearsOf = (stores: Store[], prize: Prize | null) =>
  [...new Set(stores.flatMap((x) => x.awards.flatMap((a) => (!prize || a.prize === prize ? a.year || [] : []))))]
    .sort()
    .reverse()

export function useStores() {
  const [stores, setStores] = useState<Store[] | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  useEffect(() => {
    let latest = 0
    const load = () => {
      const turn = ++latest
      loadAll().then(
        (all) => {
          if (turn !== latest) return
          setStores(all)
          setError(null)
        },
        (e: AinaError) => {
          if (turn === latest) setError(e)
        },
      )
    }
    load()
    const stop = watch([source.database], load)
    return () => {
      latest = -1
      stop()
    }
  }, [])
  return { stores, error }
}

/** atLeast 只看算得獎數的獎，fresh 只看 bib。 */
export type Filter = {
  prize: Prize | null
  year: string | null
  city: string
  atLeast: number
  fresh: boolean
  words: string
}

/** 那一年的紀錄，不分獎項，這樣選了一種還看得出這家也有別的。得獎數的門檻看單一年份。 */
const shown = (store: Store, f: Filter) =>
  store.awards.filter((a) => (!f.year || a.year === f.year) && (a.prize === 'bib' || a.count >= f.atLeast))

/** 讓這家店留在清單上的紀錄。限定得獎數時，只有推薦的店不算。 */
const matches = (a: Award, f: Filter) =>
  f.prize ? a.prize === f.prize && (!f.fresh || a.fresh) : a.prize !== 'bib' || f.atLeast === 1

const plain = (s: string) =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFKC').toLowerCase().replaceAll('臺', '台')

/** main 是牌子和標記的樣子，others 是這家也有的。score 是符合條件的得獎數，只看 bib 時是 0。 */
export type Found = { store: Store; awards: Award[]; main: Prize; others: Prize[]; score: number }

const wins = (awards: Award[]) => awards.reduce((total, a) => (a.prize === 'bib' ? total : total + a.count), 0)

export function search(stores: Store[], f: Filter): Found[] {
  const words = plain(f.words).split(/\s+/).filter(Boolean)
  const found: Found[] = []
  for (const store of stores) {
    if (f.city && store.city !== f.city) continue
    const awards = shown(store, f)
    const matched = awards.filter((a) => matches(a, f))
    if (!matched.length) continue
    if (words.length) {
      const all = plain(
        [
          store.name,
          store.otherNames,
          store.address,
          store.cuisine,
          ...store.awards.map((a) => `${a.name} ${a.dishes}`),
        ].join(' '),
      )
      if (!words.every((w) => all.includes(w))) continue
    }
    const has = prizesIn(awards)
    const main = f.prize ?? has[0] ?? 'bib'
    found.push({ store, awards, main, others: has.filter((prize) => prize !== main), score: wins(matched) })
  }
  return found.sort(
    (a, b) =>
      b.score - a.score || wins(b.awards) - wins(a.awards) || a.store.name.localeCompare(b.store.name, 'zh-Hant'),
  )
}

export const sum = (awards: Award[], prize: Prize) =>
  awards.reduce((total, a) => (a.prize === prize ? total + a.count : total), 0)
