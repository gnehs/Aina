import L from 'leaflet'

/*
 * Leaflet 每一格都把圖磚、標記和圓的位置各自捨入到整數像素，連續縮放時會各跳各的，看起來在抖。
 * 縮放途中改用小數，停下來才對齊像素，字才不會糊。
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
 * 滾輪和觸控板連續縮放，停在哪裡都可以，游標指的地點不會跑掉。Leaflet 內建的是一次跳一級。
 */
export function smoothZoom(view: L.Map) {
  // Leaflet 每一格都要呼叫的方法沒有公開，型別裡沒有。setZoom 會把圖磚全部清掉重畫，畫面會閃。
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
    // 每一格追上剩下的一部分，和螢幕一秒幾格無關。
    const zoom = done ? glide.goal : view.getZoom() + left * (1 - Math.exp((glide.time - now) / 60))
    glide.time = now
    // 超出範圍的先擋在邊上，不然停下來時會再彈回去。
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
    // 觸控板用兩指開合時，瀏覽器送的是 ctrlKey 的滾輪，數字小很多。
    const pixels = event.deltaY * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1)
    const change = Math.max(-1, Math.min(1, -pixels / (event.ctrlKey ? 50 : 200)))
    const zoom = view.getZoom()
    const goal = Math.max(view.getMinZoom(), Math.min(view.getMaxZoom(), (glide?.goal ?? zoom) + change))
    if (!glide && goal === zoom) return
    // 記住游標底下是哪裡，縮放時讓它留在原位。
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
  // 縮放途中圓點和線維持原本的粗細。不寫的話會先跟著放大，停下來才縮回去。
  view.on('zoom', () => {
    view.eachLayer((layer) => {
      if (layer instanceof L.Renderer) (layer as L.Renderer & { _reset(): void })._reset()
    })
  })
}
