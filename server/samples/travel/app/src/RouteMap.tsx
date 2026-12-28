import { mapUrl as fileOf, useMap } from '@aina/sdk'
import { type Flavor, namedFlavor } from '@protomaps/basemaps'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { labelRules, leafletLayer, paintRules } from 'protomaps-leaflet'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CLOSE, START } from './config'
import { around, type Mark, type Place } from './places'
import './RouteMap.css'
import { smoothZoom } from './smoothZoom'
import type { Day } from './state'
import { words } from './words'

/** aina.json 的 maps。wide 是全部的粗略地圖，其他是放大才看的街道。 */
const WIDE = 'wide'
const NAMES = Object.keys(CLOSE)

const DARK: Flavor = {
  ...namedFlavor('dark'),
  water: '#1f3a4d',
  park_a: '#1d3528',
  park_b: '#1d3528',
  roads_label_minor: '#a3a8a5',
  roads_label_major: '#c2c7c4',
  city_label: '#c2c7c4',
  ocean_label: '#8fb8d3',
}

const media = matchMedia('(prefers-color-scheme: dark)')
const isDark = () => {
  const chosen = document.documentElement.dataset.ainaScheme
  return chosen ? chosen === 'dark' : media.matches
}
const onScheme = (tell: () => void) => {
  media.addEventListener('change', tell)
  const chosen = new MutationObserver(tell)
  chosen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-aina-scheme'] })
  return () => {
    media.removeEventListener('change', tell)
    chosen.disconnect()
  }
}

/** 網址會過期，所以每次讀之前都重新拿。 */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const response = await fetch(fileOf(name), {
      headers: { range: `bytes=${offset}-${offset + length - 1}` },
      signal: signal ?? null,
    })
    if (response.status !== 206) throw new Error(words.cannotRead)
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

function tiles(name: string, dark: boolean, deepest: number, more: L.GridLayerOptions) {
  const flavor = dark ? DARK : namedFlavor('light')
  const layer = leafletLayer({
    url: new PMTiles(sourceOf(name)),
    paintRules: paintRules(flavor),
    labelRules: labelRules(flavor, words.mapLang),
    backgroundColor: flavor.background,
    maxDataZoom: deepest,
    maxZoom: 18,
    className: dark ? '' : 'tiles-light',
    attribution: '© OpenStreetMap',
    ...more,
  })
  // 預設只記得 16 塊資料的地名，來回縮放時整個分頁會卡死。這行不能省。
  layer.labelers.maxLabeledTiles = 1024
  return layer
}

const at = (p: Place): L.LatLngTuple => [p.lat, p.lon]

/** 標記裡的字用 textContent 放：Aina 會擋掉 HTML 字串裡的 style。 */
function badge(m: Mark, tone: number, all: boolean) {
  const el = document.createElement('span')
  el.className = 'mark'
  el.dataset.kind = m.kind
  el.dataset.tone = String(tone)
  const dot = document.createElement('b')
  dot.textContent = all ? '' : m.kind === 'spot' ? String(m.no) : m.kind === 'hotel' ? words.hotelMark : ''
  const name = document.createElement('span')
  name.textContent = m.place.name
  el.append(dot, name)
  if (all) el.dataset.small = ''
  return el
}

/** 名稱先放下面，會疊到別的就換上面、右邊、左邊，都不行才藏起來。重要的先挑位置。 */
function declutter(box: HTMLElement) {
  const marks = [...box.querySelectorAll<HTMLElement>('.mark:not([data-small])')]
  const weight = (m: HTMLElement) =>
    (m.closest('[data-picked]') ? 100 : 0) +
    (m.dataset.when === 'next' ? 50 : 0) +
    (m.dataset.kind === 'spot' ? 10 : m.dataset.kind === 'hotel' ? 5 : 0)
  const taken = [
    ...[...marks, ...box.querySelectorAll<HTMLElement>('.leaflet-bar')].map((m) => ({
      of: m,
      at: (m.classList.contains('mark') ? (m.firstElementChild ?? m) : m).getBoundingClientRect(),
    })),
    ...[...(box.parentElement?.parentElement?.querySelectorAll<HTMLElement>('.map-all, .bigger') ?? [])].map((m) => ({
      of: m,
      at: m.getBoundingClientRect(),
    })),
  ]
  const edge = box.getBoundingClientRect()
  for (const m of [...marks].sort((a, b) => weight(b) - weight(a))) {
    const fits = ['below', 'above', 'right', 'left'].some((side) => {
      m.dataset.side = side
      const label = m.lastElementChild?.getBoundingClientRect()
      if (
        !label ||
        label.left < edge.left ||
        label.right > edge.right ||
        label.top < edge.top ||
        label.bottom > edge.bottom
      )
        return false
      const hit = taken.some(
        (t) =>
          t.of !== m &&
          label.left < t.at.right &&
          t.at.left < label.right &&
          label.top < t.at.bottom &&
          t.at.top < label.bottom,
      )
      if (!hit) taken.push({ of: m, at: label })
      return !hit
    })
    m.toggleAttribute('data-mute', !fits)
    if (!fits) m.dataset.side = 'below'
  }
}

/** 已經拆掉的地圖。拆掉和換新的之間，其他 effect 可能還拿著舊的那張。 */
const gone = new WeakSet<L.Map>()

type Props = {
  /** 要畫的那幾天。只有一天時標記有號碼和名稱。 */
  days: Day[]
  one: boolean
  picked: string | null
  onPick: (name: string) => void
  onDay: (date: string) => void
  /** 接下來要去的地方，用主色。 */
  next?: string
  /** 手機上夾在頁面中間時不能拖，手指往上滑才會捲頁面。 */
  still?: boolean
}

export function RouteMap({ days, one, picked, onPick, onDay, next, still = false }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<L.Map | null>(null)
  const dark = useSyncExternalStore(onScheme, isDark)
  const wide = useMap(WIDE)
  // CLOSE 是固定的名單，所以每次呼叫的次數和順序都一樣。
  const close = NAMES.map((n) => useMap(n))
  const ready = NAMES.filter((_, i) => close[i]?.state === 'ready').join(' ')
  const wideReady = wide.state === 'ready'
  const failed = [wide, ...close].find((p) => p.state === 'failed')
  const waiting = [wide, ...close].some((p) => p.state === 'preparing')
  const act = useRef({ onPick, onDay })
  act.current = { onPick, onDay }

  useEffect(() => {
    if (!box.current) return
    const el = box.current
    const m = L.map(el, {
      zoomControl: false,
      minZoom: 6,
      maxZoom: 18,
      zoomSnap: 0,
      dragging: !still,
      touchZoom: !still,
      doubleClickZoom: !still,
      keyboard: !still,
    })
    m.setView(START.at, START.zoom)
    m.attributionControl.setPrefix(false)
    if (still) m.scrollWheelZoom.disable()
    else {
      smoothZoom(m)
      L.control.zoom({ position: 'topright', zoomInTitle: words.zoomIn, zoomOutTitle: words.zoomOut }).addTo(m)
    }
    const sized = new ResizeObserver(() => m.invalidateSize())
    sized.observe(el)
    const tidy = () => declutter(el)
    m.on('zoomend moveend', tidy)
    setMap(m)
    return () => {
      sized.disconnect()
      gone.add(m)
      m.remove()
      setMap(null)
    }
  }, [still])

  useEffect(() => {
    if (!map || gone.has(map)) return
    const layers = [
      ...(wideReady ? [tiles(WIDE, dark, 10, { zIndex: 1 })] : []),
      ...ready.split(' ').flatMap((n) => {
        const bounds = CLOSE[n]
        return bounds ? [tiles(n, dark, 15, { zIndex: 2, minZoom: 11, bounds: L.latLngBounds(bounds) })] : []
      }),
    ]
    for (const l of layers) l.addTo(map)
    return () => {
      for (const l of layers) l.remove()
    }
  }, [map, wideReady, ready, dark])

  // 標記和連線。
  const pins = useRef(new Map<string, L.Marker>())
  useEffect(() => {
    if (!map || gone.has(map)) return
    const group = L.layerGroup().addTo(map)
    pins.current = new Map()
    const done = new Set<string>()
    for (const d of days) {
      for (const leg of d.plan.legs) {
        if (!one && !leg.ride) continue
        L.polyline([at(leg.from), at(leg.to)], {
          className: `leg tone-${one ? 'day' : d.tone}${leg.ride ? ' ride' : ''}`,
          interactive: false,
        }).addTo(group)
      }
      for (const m of d.plan.marks) {
        // 全部一起看時，同一個地方只標一次。
        if (!one && done.has(m.place.name)) continue
        done.add(m.place.name)
        const html = badge(m, d.tone, !one)
        if (one && m.place.name === next) html.dataset.when = 'next'
        const icon = L.divIcon({ className: 'mark-anchor', iconSize: [0, 0], html })
        const marker = L.marker(at(m.place), {
          icon,
          title: m.place.name,
          zIndexOffset: m.kind === 'spot' ? 500 : m.kind === 'hotel' ? 300 : 0,
        }).addTo(group)
        marker.on('click', () => (one ? act.current.onPick(m.place.name) : act.current.onDay(d.date)))
        pins.current.set(m.place.name, marker)
      }
    }
    return () => void group.remove()
  }, [map, days, one, next])

  const all = useMemo(
    () => days.flatMap((d) => (one ? around(d.plan.marks) : d.plan.marks.map((m) => m.place)).map(at)),
    [days, one],
  )
  // 換日期時把那天去的地方都放進畫面。選到一個就靠過去，再按一次回到整天。
  const seen = useRef<{ points: unknown; picked: string | null }>({ points: null, picked: null })
  useEffect(() => {
    if (!map || gone.has(map) || !all.length) return
    for (const [name, marker] of pins.current) marker.getElement()?.toggleAttribute('data-picked', name === picked)
    const fresh = seen.current.points !== all
    const place = one ? days[0]?.plan.marks.find((m) => m.place.name === picked)?.place : undefined
    const room: L.FitBoundsOptions = {
      paddingTopLeft: [56, still ? 40 : 84],
      paddingBottomRight: [64, 56],
      maxZoom: 16,
    }
    if (place && !still) map.flyTo(at(place), Math.max(map.getZoom(), 15), { duration: 0.6 })
    else if (fresh) map.fitBounds(L.latLngBounds(all), { ...room, animate: false })
    else if (seen.current.picked && !picked && !still) map.flyToBounds(L.latLngBounds(all), { ...room, duration: 0.6 })
    if (box.current) declutter(box.current)
    seen.current = { points: all, picked }
  }, [map, all, picked, days, one, still, next])

  return (
    <div className="route-map" data-still={still || undefined}>
      <div ref={box} className="map-box" role="application" aria-label={words.mapLabel} />
      {failed?.state === 'failed' ? (
        <p className="map-note" role="status">
          {failed.message ?? words.mapFailed}
        </p>
      ) : waiting ? (
        <p className="map-note" role="status">
          {words.mapPreparing}
        </p>
      ) : null}
    </div>
  )
}
