/**
 * 主角：整個畫面的台灣地圖，紅色方牌和黃色圓牌上的數字是得了幾個獎；藍色菱形是推薦，不算數。
 * 第一眼：哪裡的得獎店最多、最大的是哪幾家。
 * 第二眼：左邊照得獎數排的店，每一列的牌子和地圖上的一樣，按了看得過獎的是哪幾道菜。推薦沒有得獎數，寫料理類型。
 */
import '@fontsource/barlow-condensed/700.css'
import {
  Button,
  EmptyState,
  FilterBar,
  Input,
  List,
  ListItem,
  Loading,
  LoadMore,
  Notice,
  SegmentedControl,
  Select,
  Switch,
} from '@aina/ui'
import type { LatLngBounds } from 'leaflet'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import './app.css'
import { FoodMap } from './FoodMap'
import { dishesOf, StoreDetail } from './StoreDetail'
import { say } from './say'
import { source } from './source'
import {
  type Filter,
  type Found,
  isKnown,
  KNOWN,
  type Prize,
  prizeName,
  prizesIn,
  search,
  sum,
  useStores,
  yearsOf,
} from './stores'
import { Marker, Swatch, Tag } from './Tag'
import { words as w } from './words'

const everything: Filter = { prize: null, year: null, city: '', atLeast: 1, fresh: false, words: '' }
const FEW = 50

/**
 * 名字下面的字：讓人不用打開就知道這家有名的是什麼。搜尋時是找到的那道菜或料理類型，其他時候和左邊的牌子一致：
 * 算得獎數的是最近一次得獎的菜，推薦是料理類型。
 */
function known({ store, awards, main }: Found, words: string) {
  const all = [...awards.flatMap(dishesOf), store.cuisine]
  const asked = words ? all.filter((dish) => words.split(/\s+/).some((w) => dish.includes(w))) : []
  const latest = awards.find((a) => a.prize === main)
  if (asked.length) return [...new Set(asked)].slice(0, 2).join(w.dishSep)
  return main === 'bib' || !latest ? store.cuisine : dishesOf(latest).slice(0, 2).join(w.dishSep)
}

/** 清單怎麼排。推薦沒有得獎數，所以有別的獎的排前面，其他照店名。 */
function order(found: Found[], prize: Prize | null) {
  const only = found.filter((item) => item.main === 'bib' && !item.others.length).length
  if (only === found.length) return w.byName
  if (prize === 'bib') return w.byNameAfterWins
  return only ? w.byWinsThenBib : w.byWins
}

function Results({ found, words, onSelect }: { found: Found[]; words: string; onSelect: (id: string) => void }) {
  const [count, setCount] = useState(FEW)
  return (
    <>
      <List label={w.list}>
        {found.slice(0, count).map((item) => {
          const { store, awards, main, others } = item
          const place = store.city || w.nowhere
          return (
            <ListItem
              key={store.id}
              icon={<Marker prize={main} count={sum(awards, main)} />}
              title={store.name}
              meta={
                <span className="known">
                  {!store.at && store.city !== source.online && store.city ? say(w.unplaced, { place }) : place}
                  <span>{known(item, words)}</span>
                  {main === 'bib' && awards.some((a) => a.fresh) && <b>{w.fresh}</b>}
                </span>
              }
              value={
                others.length > 0 ? (
                  <span className="others">
                    {others.map((prize) => (
                      <Tag key={prize} prize={prize} count={sum(awards, prize)} />
                    ))}
                  </span>
                ) : undefined
              }
              onClick={() => onSelect(store.id)}
            />
          )
        })}
      </List>
      <LoadMore shown={Math.min(count, found.length)} total={found.length} onLoadMore={() => setCount(count + FEW)} />
    </>
  )
}

export function App() {
  const { stores, error } = useStores()
  const [filter, setFilter] = useState(everything)
  const [selected, setSelected] = useState<string | null>(null)
  const [onlyView, setOnlyView] = useState(false)
  const [view, setView] = useState<LatLngBounds | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const listAt = useRef<[number, number]>([0, 0])

  // 清單留在原處，看完一家回來時接著往下看。電腦捲的是面板，手機捲的是整頁。
  const select = useCallback((id: string) => {
    setSelected((before) => {
      if (before === null) listAt.current = [panel.current?.scrollTop ?? 0, window.scrollY]
      return id
    })
  }, [])
  const close = useCallback(() => setSelected(null), [])
  useEffect(() => {
    const [inPanel, inPage] = selected ? [0, 0] : listAt.current
    panel.current?.scrollTo(0, inPanel)
    window.scrollTo(0, inPage)
  }, [selected])
  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, close])

  const change = (part: Partial<Filter>) => {
    listAt.current = [0, window.scrollY]
    setFilter((f) => ({ ...f, ...part }))
  }

  const [before, after] = w.shops.split('{n}')
  const pick = (value: string) => {
    const prize: Prize | null = value === 'all' ? null : value
    const year = filter.year && yearsOf(stores ?? [], prize).includes(filter.year) ? filter.year : null
    change({ prize, year, fresh: false, ...(prize === 'bib' && { atLeast: 1 }) })
  }

  const settled = useDeferredValue(filter)
  const found = useMemo(() => search(stores ?? [], settled), [stores, settled])
  // 名單裡後來加的獎。有的話，四個一排放不下，改用選單。
  const added = useMemo(() => prizesIn((stores ?? []).flatMap((s) => s.awards)).filter((p) => !isKnown(p)), [stores])
  const demos = useMemo(() => (stores ?? []).filter((s) => s.demo).length, [stores])
  const cities = useMemo(() => {
    const count = new Map<string, number>()
    for (const s of stores ?? []) if (s.city) count.set(s.city, (count.get(s.city) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1])
  }, [stores])
  const listed = useMemo(
    () => (onlyView && view ? found.filter(({ store }) => store.at && view.contains(store.at)) : found),
    [found, onlyView, view],
  )
  const store = stores?.find((s) => s.id === selected)
  const years = useMemo(() => yearsOf(stores ?? [], filter.prize), [stores, filter.prize])
  const place = listed.findIndex((item) => item.store.id === selected)
  const words = settled.words.trim()
  const fitKey = settled.city || words ? `${settled.city}|${words}` : ''
  const filtered = JSON.stringify(filter) !== JSON.stringify(everything)
  const step = (by: number) => {
    const next = place < 0 ? undefined : listed[place + by]
    return next && (() => select(next.store.id))
  }

  return (
    <main className="app">
      <div className="stage">
        <FoodMap found={found} selected={selected} fitKey={fitKey} onSelect={select} onView={setView} />
      </div>
      <div className="panel" ref={panel}>
        {store && <StoreDetail key={store.id} store={store} onClose={close} onBefore={step(-1)} onAfter={step(1)} />}
        <div hidden={!!store}>
          <div className="top">
            <h1>{w.title}</h1>
            {filtered && (
              <Button small onClick={() => change(everything)}>
                {w.clear}
              </Button>
            )}
          </div>
          {demos > 0 && <p className="demo">{demos === stores?.length ? w.demoAll : say(w.demoSome, { n: demos })}</p>}
          <div className="filters">
            <Input
              type="search"
              enterKeyHint="search"
              aria-label={w.searchLabel}
              placeholder={w.searchHint}
              value={filter.words}
              onChange={(e) => {
                const { value } = e.currentTarget
                change({ words: value })
              }}
            />
            {added.length ? (
              <Select
                aria-label={w.prizeLabel}
                value={filter.prize ?? 'all'}
                onChange={(e) => pick(e.currentTarget.value)}
              >
                <option value="all">{w.all}</option>
                {[...KNOWN, ...added].map((prize) => (
                  <option key={prize} value={prize}>
                    {prizeName(prize)}
                  </option>
                ))}
              </Select>
            ) : (
              <SegmentedControl
                label={w.prizeLabel}
                value={filter.prize ?? 'all'}
                onChange={pick}
                options={[
                  { value: 'all', label: w.all },
                  ...KNOWN.map((prize) => ({
                    value: prize as Prize,
                    label: (
                      <>
                        <Swatch prize={prize} />
                        {w[`${prize}Tab`]}
                      </>
                    ),
                  })),
                ]}
              />
            )}
            {years.length > 0 && (
              <FilterBar
                label={w.yearLabel}
                options={years}
                value={filter.year}
                onChange={(year) => change({ year })}
              />
            )}
            <div className="picks">
              <Select
                aria-label={w.cityLabel}
                value={filter.city}
                onChange={(e) => change({ city: e.currentTarget.value })}
              >
                <option value="">{w.allCities}</option>
                {cities.map(([city, n]) => (
                  <option key={city} value={city}>
                    {city === filter.city ? city : say(w.cityCount, { city, n })}
                  </option>
                ))}
              </Select>
              {filter.prize === 'bib' ? (
                <Switch checked={filter.fresh} onChange={(e) => change({ fresh: e.currentTarget.checked })}>
                  {w.onlyNew}
                </Switch>
              ) : (
                <Select
                  aria-label={w.countLabel}
                  value={String(filter.atLeast)}
                  onChange={(e) => change({ atLeast: Number(e.currentTarget.value) })}
                >
                  <option value="1">{w.anyCount}</option>
                  {[2, 3, 5].map((n) => (
                    <option key={n} value={n}>
                      {say(w.atLeast, { n })}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>
          <div className="count">
            <p role="status">
              {stores && (
                <>
                  {before}
                  <b>{listed.length.toLocaleString(w.lang)}</b>
                  {after}
                </>
              )}
            </p>
            <Switch checked={onlyView} onChange={(e) => setOnlyView(e.currentTarget.checked)}>
              {w.onlyView}
            </Switch>
          </div>
          {listed.length > 0 && <p className="order">{order(listed, settled.prize)}</p>}
          {error && (
            <Notice tone="danger" title={stores ? w.stale : w.unread}>
              <p>{error.message}</p>
              <Button small onClick={() => location.reload()}>
                {w.reload}
              </Button>
            </Notice>
          )}
          {!stores && !error && <Loading count={6} />}
          {stores && !listed.length && (
            <EmptyState title={stores.length ? w.nothing : w.empty}>{stores.length ? w.tryOther : null}</EmptyState>
          )}
          {listed.length > 0 && (
            <Results key={JSON.stringify(settled)} found={listed} words={words} onSelect={select} />
          )}
        </div>
      </div>
    </main>
  )
}
