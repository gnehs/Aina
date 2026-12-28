// 地図といくつかの場所を表示するページです。leaflet、protomaps-leaflet、pmtilesが必要です。maps.mdを見てください。
import { mapUrl, useMap } from '@aina/sdk'
import { Loading, Notice, Page } from '@aina/ui'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { leafletLayer } from 'protomaps-leaflet'
import { useEffect, useRef, useState } from 'react'

// aina.jsonのmapsにある名前。
const MAP = 'area'
// 印を付ける場所：[緯度, 経度]。bboxとは順序が逆です。
const places: { name: string; at: [number, number] }[] = [{ name: '京都駅', at: [34.9858, 135.7588] }]

export function App() {
  const map = useMap(MAP)
  return (
    <Page title="地図">
      {map.state === 'failed' ? (
        <Notice tone="danger">{map.message}</Notice>
      ) : map.state === 'preparing' ? (
        <>
          <p role="status">
            地図を準備しています{map.progress === undefined ? '' : ` ${Math.round(map.progress * 100)}%`}
            。この範囲を初めて表示するときは少し時間がかかります。
          </p>
          <Loading of="cards" />
        </>
      ) : (
        <Area name={MAP} />
      )}
    </Page>
  )
}

/** 地図ファイルから必要な部分を読みます。URLには期限があるので、読むたびに取り直します。 */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const headers = { range: `bytes=${offset}-${offset + length - 1}` }
    const response = await fetch(mapUrl(name), { headers, signal: signal ?? null })
    if (response.status !== 206) throw new Error('地図を読み込めません。ページを読み込み直してください')
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

/*
 * Leafletは1コマごとに、タイル、マーカー、円の位置を別々に整数ピクセルへ丸めます。そのため、なめらかに拡大・縮小すると揺れて見えます。
 * 動いている間は小数のまま使い、止まったら整数ピクセルにそろえて文字をくっきりさせます。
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
 * ホイールやトラックパッドでなめらかに拡大・縮小します。どの大きさでも止まり、ポインターの下の地点は動きません。Leaflet標準の動きは1段ずつです。
 */
function smoothZoom(view: L.Map) {
  // 1コマごとに呼ぶLeafletのメソッドは非公開で、型にありません。setZoomはタイルをすべて消して描き直すので、画面がちらつきます。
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
    // 1コマごとに残りの一部を進めます。画面のフレームレートには左右されません。
    const zoom = done ? glide.goal : view.getZoom() + left * (1 - Math.exp((glide.time - now) / 60))
    glide.time = now
    // maxBoundsの端で止めます。止めないと、動き終わったときに押し戻されます。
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
    // トラックパッドのピンチは、ctrlKey付きのホイールとして届きます。数値はずっと小さくなります。
    const pixels = event.deltaY * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1)
    const change = Math.max(-1, Math.min(1, -pixels / (event.ctrlKey ? 50 : 200)))
    const zoom = view.getZoom()
    const goal = Math.max(view.getMinZoom(), Math.min(view.getMaxZoom(), (glide?.goal ?? zoom) + change))
    if (!glide && goal === zoom) return
    // ポインターの下の地点を覚え、拡大・縮小しても同じ位置に保ちます。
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
  // 拡大・縮小の途中も、点と線の太さを保ちます。これがないと地図と一緒に大きくなり、止まったときに元へ戻ります。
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
          lang: 'ja',
          maxDataZoom: header.maxZoom,
          // この著作権表示は必ず見えるようにします。
          attribution: '© OpenStreetMap',
        })
        // パッケージが地名を覚えておくのはデータ16枚分だけです。画面が大きいと足りず、拡大と縮小を繰り返すと
        // 地名の配置が終わらなくなり、タブが固まります。この行は消さないでください。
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
