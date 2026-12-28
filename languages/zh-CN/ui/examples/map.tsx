// 整页是一张地图，放几个地点。要装 leaflet、protomaps-leaflet、pmtiles，见 maps.md。
import { mapUrl, useMap } from '@aina/sdk'
import { Loading, Notice, Page } from '@aina/ui'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { leafletLayer } from 'protomaps-leaflet'
import { useEffect, useRef, useState } from 'react'

// aina.json 的 maps 里的名称。
const MAP = 'area'
// 要标的地点：[纬度, 经度]。注意和 bbox 的顺序相反。
const places: { name: string; at: [number, number] }[] = [{ name: '京都车站', at: [34.9858, 135.7588] }]

export function App() {
  const map = useMap(MAP)
  return (
    <Page title="地图">
      {map.state === 'failed' ? (
        <Notice tone="danger">{map.message}</Notice>
      ) : map.state === 'preparing' ? (
        <>
          <p role="status">
            地图准备中{map.progress === undefined ? '' : ` ${Math.round(map.progress * 100)}%`}
            。第一次看这一区要等一下。
          </p>
          <Loading of="cards" />
        </>
      ) : (
        <Area name={MAP} />
      )}
    </Page>
  )
}

/** 从地图文件读需要的那几段。网址会过期，所以每次读之前都重新拿。 */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const headers = { range: `bytes=${offset}-${offset + length - 1}` }
    const response = await fetch(mapUrl(name), { headers, signal: signal ?? null })
    if (response.status !== 206) throw new Error('读不到地图，请刷新')
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

/*
 * Leaflet 每一格都把瓦片、标记和圆的位置各自舍入到整数像素，连续缩放时会各跳各的，看起来在抖。
 * 缩放途中改用小数，停下来才对齐像素，字才不会糊。
 */
const gliding = new WeakSet<L.Map>()

type Level = { el: HTMLElement; origin: L.Point; zoom: number }
type RoundMap = L.Map & { _getNewPixelOrigin(center: L.LatLng, zoom?: number): L.Point; _getMapPanePos(): L.Point }

L.GridLayer.include({
  _setZoomTransform(this: L.GridLayer & { _map: RoundMap }, level: Level, center: L.LatLng, zoom: number) {
    const scale = this._map.getZoomScale(zoom, level.zoom)
    L.DomUtil.setTransform(
      level.el,
      level.origin.multiplyBy(scale).subtract(this._map._getNewPixelOrigin(center, zoom)),
      scale,
    )
  },
})
L.Marker.include({
  update(this: L.Marker & { _icon?: HTMLElement; _map?: L.Map; _setPos(at: L.Point): void }) {
    if (this._icon && this._map) {
      const at = this._map.latLngToLayerPoint(this.getLatLng())
      this._setPos(gliding.has(this._map) ? at : at.round())
    }
    return this
  },
})
L.SVG.include({
  _updateCircle(
    this: { _setPath(layer: L.Layer, path: string): void },
    layer: L.Layer & { _point: L.Point; _radius: number; _radiusY?: number; _empty(): boolean },
  ) {
    const { x, y } = layer._point
    const r = Math.max(layer._radius, 1)
    const arc = `a${r},${Math.max(layer._radiusY ?? r, 1)} 0 1,0 `
    this._setPath(layer, layer._empty() ? 'M0 0' : `M${x - r},${y}${arc}${r * 2},0 ${arc}${-r * 2},0 `)
  },
})

/**
 * 滚轮和触摸板连续缩放，停在哪里都可以，光标指的地点不会跑掉。Leaflet 内置的是一次跳一级。
 */
function smoothZoom(view: L.Map) {
  // Leaflet 每一格都要调用的方法没有公开，类型里没有。setZoom 会把瓦片全部清掉重画，画面会闪。
  const map = view as RoundMap & {
    _limitCenter(center: L.LatLng, zoom: number, bounds?: L.LatLngBoundsExpression): L.LatLng
    _moveStart(zoomChanged: boolean): void
    _move(center: L.LatLng, zoom: number): void
    _moveEnd(zoomChanged: boolean): void
  }
  map._getNewPixelOrigin = (center, zoom) => {
    const at = view.project(center, zoom).subtract(view.getSize().divideBy(2)).add(map._getMapPanePos())
    return gliding.has(view) ? at : at.round()
  }
  view.latLngToLayerPoint = (place) => {
    const at = view.project(L.latLng(place))
    return (gliding.has(view) ? at : at.round()).subtract(view.getPixelOrigin())
  }
  let glide: { goal: number; center: L.LatLng; under: L.LatLng; at: L.Point; time: number; frame: number } | null = null
  let animating = false
  const stop = () => {
    if (glide) cancelAnimationFrame(glide.frame)
    glide = null
    gliding.delete(view)
  }
  const settle = () => {
    if (!glide) return
    const { center } = glide
    stop()
    map._move(center, view.getZoom())
    map._moveEnd(true)
  }
  const step = (now: number) => {
    if (!glide) return
    const left = glide.goal - view.getZoom()
    const done = Math.abs(left) < 0.002
    // 每一格追上剩下的一部分，和屏幕一秒几格无关。
    const zoom = done ? glide.goal : view.getZoom() + left * (1 - Math.exp((glide.time - now) / 60))
    glide.time = now
    // 超出范围的先挡在边上，不然停下来时会再弹回去。
    glide.center = map._limitCenter(
      view.unproject(view.project(glide.under, zoom).subtract(glide.at), zoom),
      zoom,
      view.options.maxBounds,
    )
    map._move(glide.center, zoom)
    if (done) settle()
    else glide.frame = requestAnimationFrame(step)
  }
  const wheel = (event: WheelEvent) => {
    event.preventDefault()
    if (animating) return
    // 触摸板用两指开合时，浏览器送的是 ctrlKey 的滚轮，数字小很多。
    const pixels = event.deltaY * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1)
    const change = Math.max(-1, Math.min(1, -pixels / (event.ctrlKey ? 50 : 200)))
    const zoom = view.getZoom()
    const goal = Math.max(view.getMinZoom(), Math.min(view.getMaxZoom(), (glide?.goal ?? zoom) + change))
    if (!glide && goal === zoom) return
    // 记住光标下面是哪里，缩放时让它留在原位。
    const at = view.mouseEventToContainerPoint(event).subtract(view.getSize().divideBy(2))
    const center = glide?.center ?? view.getCenter()
    const under = view.unproject(view.project(center, zoom).add(at), zoom)
    if (glide) {
      Object.assign(glide, { goal, under, at })
      return
    }
    view.stop()
    map._moveStart(true)
    gliding.add(view)
    glide = { goal, center, under, at, time: performance.now(), frame: requestAnimationFrame(step) }
  }
  view.scrollWheelZoom.disable()
  const box = view.getContainer()
  box.addEventListener('wheel', wheel, { passive: false })
  box.addEventListener('pointerdown', settle, { capture: true })
  view.on('zoomanim', () => {
    stop()
    animating = true
  })
  view.on('zoomend', () => {
    animating = false
  })
  view.on('viewprereset unload', stop)
  // 缩放途中圆点和线维持原本的粗细。不写的话会先跟着放大，停下来才缩回去。
  view.on('zoom', () => {
    view.eachLayer((layer) => {
      if (layer instanceof L.Renderer) (layer as L.Renderer & { _reset(): void })._reset()
    })
  })
}

function Area({ name }: { name: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    const element = box.current
    if (!element) return
    let view: L.Map | null = null
    let gone = false
    const tiles = new PMTiles(sourceOf(name))
    tiles.getHeader().then(
      (header) => {
        if (gone) return
        view = L.map(element, { minZoom: Math.max(0, header.maxZoom - 7), maxZoom: header.maxZoom + 3, zoomSnap: 0 })
        smoothZoom(view)
        view.fitBounds([
          [header.minLat, header.minLon],
          [header.maxLat, header.maxLon],
        ])
        const layer = leafletLayer({
          url: tiles,
          flavor: 'light',
          lang: 'zh-Hans',
          maxDataZoom: header.maxZoom,
          // 这行版权标示一定要看得到。
          attribution: '© OpenStreetMap',
        })
        // 软件包只记得 16 块数据的地名，画面大一点就不够：来回缩放时会一直重排，整个标签页卡死。这行不能省。
        layer.labelers.maxLabeledTiles = 1024
        layer.addTo(view)
        for (const place of places) {
          L.circleMarker(place.at, { radius: 7 }).bindTooltip(place.name, { permanent: true }).addTo(view)
        }
      },
      (error: Error) => {
        if (!gone) setFailed(error.message)
      },
    )
    return () => {
      gone = true
      view?.remove()
    }
  }, [name])
  if (failed) return <Notice tone="danger">{failed}</Notice>
  return <div ref={box} style={{ height: '70vh', isolation: 'isolate' }} />
}
