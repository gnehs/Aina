import { mapUrl, useMap } from '@aina/sdk'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { labelRules, leafletLayer, paintRules } from 'protomaps-leaflet'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { mapColors } from './mapColors'
import { smoothZoom } from './smoothZoom'
import { type Found, isKnown, type Known, type Prize, sum } from './stores'
import { INDIGO, INK, MANGO, PINE, TOMATO } from './Tag'
import { words } from './words'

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

/** 從地圖檔讀需要的那幾段。網址會過期，所以每次讀之前都重新拿。 */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const headers = { range: `bytes=${offset}-${offset + length - 1}` }
    const response = await fetch(mapUrl(name), { headers, signal: signal ?? null })
    if (response.status !== 206) throw new Error(words.mapUnread)
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

const TAIWAN = L.latLngBounds([21.88, 119.95], [25.32, 122.02])
const LIMITS = L.latLngBounds([10, 108], [30, 130])

/** 圖磚會帶到福建沿海，切口很突兀。這幾塊以外用海的顏色蓋住。 */
const SHOWN: L.LatLngTuple[][] = [
  [
    [25.6, 121.0],
    [25.6, 122.4],
    [21.6, 122.4],
    [21.6, 119.2],
    [24.1, 119.2],
  ],
  [
    [24.54, 118.19],
    [24.54, 118.52],
    [24.35, 118.52],
    [24.35, 118.19],
  ],
  [
    [26.42, 119.86],
    [26.42, 120.55],
    [25.9, 120.55],
    [25.9, 119.86],
  ],
]
const SEA: L.LatLngTuple[] = [
  [40, 90],
  [40, 145],
  [5, 145],
  [5, 90],
]

/** 標記的大小：得獎數越多越大，縮小時一起變小才不會糊成一片。推薦沒有得獎數，大小固定，和得兩個獎的一樣。 */
const radiusAt = (score: number, zoom: number) =>
  Math.min(7 + Math.sqrt(score || 2) * 1.6, 17) * (zoom < 9 ? 0.5 : zoom < 12 ? 0.68 : zoom < 14 ? 0.85 : 1)

const DIGITS = '"Barlow Condensed"'

/** size 讓三種形狀看起來一樣大。 */
const drawn: Record<Known, { fill: string; ink: string; size: number }> = {
  plate: { fill: TOMATO, ink: '#ffffff', size: 0.92 },
  sweet: { fill: MANGO, ink: INK, size: 1 },
  bib: { fill: INDIGO, ink: '#ffffff', size: 1.25 },
}

const lookOf = (prize: Prize) => (isKnown(prize) ? drawn[prize] : { fill: PINE, ink: '#ffffff', size: 1 })

type Drawing = { _drawing: boolean; _ctx: CanvasRenderingContext2D }
type Inside = { _renderer: Drawing; _point: L.Point; _radius: number; _empty: () => boolean }

/** 紅色方牌、黃色圓牌、藍色菱形是範例的三種獎，後來加的是綠色六邊形。也有別的獎時，在上面兩個角加那個獎的小標記。夠大時寫上得獎數。 */
class CountMarker extends L.CircleMarker {
  main: Prize = 'plate'
  others: Prize[] = []
  count = 0
  /** 標記外圈和地圖隔開的那一圈。 */
  edge = '#ffffff'
  _updatePath() {
    const { _renderer, _point: p, _radius: r, _empty } = this as unknown as Inside
    if (!_renderer._drawing || _empty.call(this)) return
    const ctx = _renderer._ctx
    const shape = (prize: Prize, x: number, y: number, radius: number, fill: string) => {
      ctx.beginPath()
      if (prize === 'sweet') ctx.arc(x, y, radius, 0, Math.PI * 2)
      else if (prize === 'plate') ctx.roundRect(x - radius, y - radius, radius * 2, radius * 2, radius * 0.42)
      else if (prize === 'bib') {
        ctx.moveTo(x, y - radius)
        ctx.lineTo(x + radius, y)
        ctx.lineTo(x, y + radius)
        ctx.lineTo(x - radius, y)
        ctx.closePath()
      } else {
        // 後來加的獎是六邊形。
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI / 3) * i
          ctx.lineTo(x + radius * 1.1 * Math.cos(angle), y + radius * 1.1 * Math.sin(angle))
        }
        ctx.closePath()
      }
      ctx.fillStyle = fill
      ctx.fill()
    }
    const plate = (prize: Prize, x: number, y: number, radius: number, gap: number) => {
      const { fill, size } = lookOf(prize)
      // 菱形的邊是斜的，外圈要多留一點才會一樣寬。
      shape(prize, x, y, radius * size + (prize === 'bib' ? gap * 1.4 : gap), this.edge)
      shape(prize, x, y, radius * size, fill)
    }
    plate(this.main, p.x, p.y, r, 1.2)
    for (const [i, prize] of this.others.entries()) {
      plate(prize, p.x + r * (i ? -0.86 : 0.86), p.y - r * 0.86, r * 0.32, 1)
    }
    if (r < 8) return
    const bib = this.main === 'bib'
    const size = r * (bib ? 1 : 1.3)
    ctx.font = bib ? `600 ${size}px sans-serif` : `700 ${size}px ${DIGITS}, sans-serif`
    ctx.textAlign = 'center'
    ctx.fillStyle = lookOf(this.main).ink
    ctx.fillText(bib ? words.bibMark : String(this.count), p.x, p.y + size * 0.35)
  }
}

/** 面板蓋住的地方不算在畫面裡，對準和「只看畫面內」都要扣掉。 */
function covered(map: L.Map) {
  const { x, y } = map.getSize()
  return x >= 900
    ? { paddingTopLeft: L.point(440, 32), paddingBottomRight: L.point(32, 32) }
    : { paddingTopLeft: L.point(16, 16), paddingBottomRight: L.point(16, Math.round(y * 0.6)) }
}

/** 對準到範圍裡。街道的字只在整數的倍率清楚，看全台灣時才填滿。 */
function frame(map: L.Map, bounds: L.LatLngBounds, more?: L.FitBoundsOptions) {
  const padding = covered(map)
  const exact = map.getBoundsZoom(bounds, false, padding.paddingTopLeft.add(padding.paddingBottomRight))
  map.options.zoomSnap = exact < 9 ? 0 : 1
  map.fitBounds(bounds, { ...padding, ...more })
  map.options.zoomSnap = 0
}

function inSight(map: L.Map) {
  const { paddingTopLeft, paddingBottomRight } = covered(map)
  const size = map.getSize()
  return L.latLngBounds(
    map.containerPointToLatLng(paddingTopLeft),
    map.containerPointToLatLng(size.subtract(paddingBottomRight)),
  )
}

type Props = {
  found: Found[]
  selected: string | null
  /** 換了篩選條件就會變，用來決定要不要重新對準範圍。 */
  fitKey: string
  onSelect: (id: string) => void
  onView: (bounds: L.LatLngBounds) => void
}

export function FoodMap(props: Props) {
  const main = useMap('taiwan')
  const kinmen = useMap('kinmen')
  const matsu = useMap('matsu')
  if (main.state === 'failed') return <p className="map-word">{main.message}</p>
  if (main.state === 'preparing')
    return (
      <p className="map-word" role="status">
        {words.mapPreparing}
        {main.progress === undefined ? '' : ` ${Math.round(main.progress * 100)}%`}
      </p>
    )
  const islands = [kinmen.state === 'ready' && 'kinmen', matsu.state === 'ready' && 'matsu'].filter((n) => n !== false)
  return <Canvas {...props} islands={islands.join(' ')} />
}

function useLatest<T>(value: T) {
  const ref = useRef(value)
  useEffect(() => {
    ref.current = value
  })
  return ref
}

async function addTiles(map: L.Map, name: string, dark: boolean, gone: () => boolean) {
  const { water, flavor } = dark ? mapColors.dark : mapColors.light
  const tiles = new PMTiles(sourceOf(name))
  const header = await tiles.getHeader()
  if (gone()) return
  const layer = leafletLayer({
    url: tiles,
    paintRules: paintRules(flavor),
    labelRules: labelRules(flavor, words.mapLang),
    backgroundColor: water,
    maxDataZoom: header.maxZoom,
    bounds: [
      [header.minLat, header.minLon],
      [header.maxLat, header.maxLon],
    ],
    attribution: '© OpenStreetMap',
  })
  // 預設只記得 16 塊的地名，畫面大一點會一直重排而卡死。
  layer.labelers.maxLabeledTiles = 1024
  layer.addTo(map)
  return layer
}

function Canvas({ found, selected, fitKey, islands, onSelect, onView }: Props & { islands: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<L.Map | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const dark = useSyncExternalStore(onScheme, isDark)
  const select = useLatest(onSelect)
  const view = useLatest(onView)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const created = L.map(element, {
      minZoom: 6,
      maxZoom: 18,
      zoomSnap: 0,
      zoomDelta: 1,
      maxBounds: LIMITS,
      preferCanvas: true,
      zoomControl: false,
    })
    smoothZoom(created)
    L.control.zoom({ position: 'topright', zoomInTitle: words.zoomIn, zoomOutTitle: words.zoomOut }).addTo(created)
    created.attributionControl.setPosition('topright')
    created.attributionControl.setPrefix(false)
    frame(created, TAIWAN)
    created.createPane('sea', created.getPane('tilePane')).style.zIndex = '300'
    // 還沒讀到的地方，看全台灣時是海的顏色，放大到街道時是陸地的顏色。
    const ground = () => element.toggleAttribute('data-near', created.getZoom() >= 10)
    created.on('zoomend', ground)
    created.on('moveend', () => view.current(inSight(created)))
    // 建立時版面可能還沒排好，第一次量到大小時再對準一次。
    let measured = false
    const watcher = new ResizeObserver(() => {
      created.invalidateSize({ pan: false })
      if (!measured) frame(created, TAIWAN, { animate: false })
      measured = true
    })
    watcher.observe(element)
    view.current(inSight(created))
    setMap(created)
    return () => {
      watcher.disconnect()
      setMap(null)
      created.remove()
    }
  }, [view])

  useEffect(() => {
    if (!map) return
    const sea = L.polygon([SEA, ...SHOWN], {
      renderer: L.svg({ pane: 'sea', padding: 1 }),
      pane: 'sea',
      stroke: false,
      fillColor: dark ? mapColors.dark.water : mapColors.light.water,
      fillOpacity: 1,
      interactive: false,
    }).addTo(map)
    return () => {
      sea.remove()
    }
  }, [map, dark])

  useEffect(() => {
    if (!map) return
    let gone = false
    const undo: (() => void)[] = []
    const add = async (name: string) => {
      const layer = await addTiles(map, name, dark, () => gone)
      if (layer) undo.push(() => layer.remove())
    }
    add('taiwan').catch((e: Error) => {
      if (!gone) setFailed(e.message)
    })
    // 離島是另外的小地圖，讀不到時不影響本島。
    for (const name of islands.split(' ').filter(Boolean)) add(name).catch(console.warn)
    return () => {
      gone = true
      for (const remove of undo) remove()
    }
  }, [map, islands, dark])

  useEffect(() => {
    if (!map) return
    const group = L.layerGroup()
    const dots: { dot: CountMarker; score: number }[] = []
    // 得獎多的最後畫，疊在上面。
    for (const item of [...found].reverse()) {
      const { store } = item
      if (!store.at) continue
      const dot = new CountMarker(store.at, { radius: radiusAt(item.score, map.getZoom()), weight: 2 })
      if (dark) dot.edge = '#24282a'
      dot.main = item.main
      dot.others = item.others
      dot.count = sum(item.awards, item.main)
      const label = document.createElement('span')
      label.textContent = store.name
      dot.bindTooltip(label, { direction: 'top', className: 'dish-tip', opacity: 1 }).on('click', () => {
        // 選中後店名會寫在標記下面，提示不用再留著。
        dot.closeTooltip()
        select.current(store.id)
      })
      dots.push({ dot, score: item.score })
      group.addLayer(dot)
    }
    group.addTo(map)
    const resize = () => {
      for (const { dot, score } of dots) dot.setRadius(radiusAt(score, map.getZoom()))
    }
    map.on('zoomend', resize)
    // 畫布不會等字體，載好後重畫一次。
    let gone = false
    document.fonts.load(`700 16px ${DIGITS}`).then(() => {
      if (!gone) for (const { dot } of dots) dot.redraw()
    }, console.warn)
    return () => {
      gone = true
      map.off('zoomend', resize)
      group.remove()
    }
  }, [map, found, select, dark])

  // 放大後直接寫出店名，得獎多的先放，會疊到的就不放。
  useEffect(() => {
    if (!map) return
    const names = L.layerGroup().addTo(map)
    const write = () => {
      names.clearLayers()
      const zoom = map.getZoom()
      const picked = found.find((item) => item.store.id === selected)
      if (zoom < 13 && !picked) return
      const bounds = map.getBounds()
      const taken: L.Bounds[] = []
      const order = zoom < 13 ? [] : found
      for (const item of picked ? [picked, ...order] : order) {
        const { id, name, at } = item.store
        if (!at || !bounds.contains(at) || (item !== picked && id === selected)) continue
        if (taken.length >= 60) break
        const radius = radiusAt(item.score, zoom)
        const point = map.latLngToContainerPoint(at)
        const half =
          Math.min(
            [...name].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 13 : 7.5), 0),
            170,
          ) /
            2 +
          6
        const area = L.bounds([point.x - half, point.y - radius], [point.x + half, point.y + radius + 20])
        if (item !== picked && taken.some((t) => t.intersects(area))) continue
        taken.push(area)
        const word = document.createElement('span')
        word.textContent = name
        const icon = L.divIcon({
          className: item === picked ? 'dish-name is-picked' : 'dish-name',
          html: word,
          iconSize: [0, 0],
        })
        L.marker(at, { icon, interactive: false, keyboard: false }).addTo(names)
        word.style.top = `${radius + (item === picked ? 10 : 3)}px`
      }
    }
    write()
    map.on('moveend', write)
    return () => {
      map.off('moveend', write)
      names.remove()
    }
  }, [map, found, selected])

  const target = found.find((item) => item.store.id === selected)
  const lat = target?.store.at?.[0]
  const lng = target?.store.at?.[1]
  const score = target?.score ?? 0
  useEffect(() => {
    if (!map || lat === undefined || lng === undefined) return
    const ring = L.circleMarker([lat, lng], {
      className: 'picked-ring',
      renderer: L.svg(),
      weight: 3,
      fill: false,
      interactive: false,
    }).addTo(map)
    const size = () => ring.setRadius(radiusAt(score, map.getZoom()) + 6)
    size()
    map.on('zoomend', size)
    const here = L.latLngBounds([lat, lng], [lat, lng])
    frame(map, here, { maxZoom: Math.max(map.getZoom(), 15) })
    return () => {
      map.off('zoomend', size)
      ring.remove()
    }
  }, [map, lat, lng, score])

  const places = useLatest(found)
  const lastFit = useRef('')
  useEffect(() => {
    if (!map || lastFit.current === fitKey) return
    lastFit.current = fitKey
    const points = places.current.flatMap((item) => (item.store.at ? [item.store.at] : []))
    if (!fitKey) frame(map, TAIWAN)
    else if (points.length) frame(map, L.latLngBounds(points), { maxZoom: 16 })
  }, [map, fitKey, places])

  return (
    <>
      <div ref={box} className="map" role="application" aria-label={words.mapLabel} />
      {failed && <p className="map-word">{failed}</p>}
    </>
  )
}
