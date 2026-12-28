// A whole page with a map and a few places on it. It needs leaflet, protomaps-leaflet and pmtiles: see maps.md.
import { mapUrl, useMap } from '@aina/sdk'
import { Loading, Notice, Page } from '@aina/ui'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { leafletLayer } from 'protomaps-leaflet'
import { useEffect, useRef, useState } from 'react'

// The name under maps in aina.json.
const MAP = 'area'
// The places to mark: [latitude, longitude]. Note that bbox has them the other way round.
const places: { name: string; at: [number, number] }[] = [{ name: 'Kyoto Station', at: [34.9858, 135.7588] }]

export function App() {
  const map = useMap(MAP)
  return (
    <Page title="Map">
      {map.state === 'failed' ? (
        <Notice tone="danger">{map.message}</Notice>
      ) : map.state === 'preparing' ? (
        <>
          <p role="status">
            Preparing the map{map.progress === undefined ? '' : ` ${Math.round(map.progress * 100)}%`}. The first time
            for an area takes a moment.
          </p>
          <Loading of="cards" />
        </>
      ) : (
        <Area name={MAP} />
      )}
    </Page>
  )
}

/** Reads the parts of the map file that are needed. The URL expires, so it is asked for before each read. */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const headers = { range: `bytes=${offset}-${offset + length - 1}` }
    const response = await fetch(mapUrl(name), { headers, signal: signal ?? null })
    if (response.status !== 206) throw new Error('The map could not be read. Reload the page.')
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

/*
 * Leaflet rounds the position of tiles, markers and circles to whole pixels in every frame, each on its own, so a smooth zoom shakes.
 * Use fractions while zooming, and whole pixels once it stops, which keeps the text sharp.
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
 * Zooms smoothly with a wheel or a trackpad, stops anywhere, and keeps the place under the pointer where it is. Leaflet itself jumps a whole level at a time.
 */
function smoothZoom(view: L.Map) {
  // Leaflet keeps the methods needed for each frame private, so its types lack them. setZoom drops every tile and flashes.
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
    // Each frame covers a share of what is left, whatever the frame rate of the screen.
    const zoom = done ? glide.goal : view.getZoom() + left * (1 - Math.exp((glide.time - now) / 60))
    glide.time = now
    // Hold the view at the edge of maxBounds, or it springs back when the zoom stops.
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
    // A pinch on a trackpad arrives as a wheel with ctrlKey and much smaller numbers.
    const pixels = event.deltaY * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1)
    const change = Math.max(-1, Math.min(1, -pixels / (event.ctrlKey ? 50 : 200)))
    const zoom = view.getZoom()
    const goal = Math.max(view.getMinZoom(), Math.min(view.getMaxZoom(), (glide?.goal ?? zoom) + change))
    if (!glide && goal === zoom) return
    // Remember the place under the pointer, and keep it there while zooming.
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
  // Keeps dots and lines at their own size while zooming. Without this they grow with the map and shrink back when it stops.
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
          lang: 'en',
          maxDataZoom: header.maxZoom,
          // This credit has to be visible.
          attribution: '© OpenStreetMap',
        })
        // The package keeps the place names of only 16 pieces of data. A larger view needs more: zooming in and out then
        // lays them out again without end and freezes the tab. Keep this line.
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
