// 整頁是一張地圖，放幾個地點。要裝 leaflet、protomaps-leaflet、pmtiles，見 maps.md。
import { mapUrl, useMap } from '@aina/sdk'
import { Loading, Notice, Page } from '@aina/ui'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PMTiles, type Source } from 'pmtiles'
import { leafletLayer } from 'protomaps-leaflet'
import { useEffect, useRef, useState } from 'react'

// aina.json 的 maps 裡的名稱。
const MAP = 'area'
// 要標的地點：[緯度, 經度]。注意和 bbox 的順序相反。
const places: { name: string; at: [number, number] }[] = [{ name: '京都車站', at: [34.9858, 135.7588] }]

export function App() {
  const map = useMap(MAP)
  return (
    <Page title="地圖">
      {map.state === 'failed' ? (
        <Notice tone="danger">{map.message}</Notice>
      ) : map.state === 'preparing' ? (
        <>
          <p role="status">
            地圖準備中{map.progress === undefined ? '' : ` ${Math.round(map.progress * 100)}%`}
            。第一次看這一區要等一下。
          </p>
          <Loading of="cards" />
        </>
      ) : (
        <Area name={MAP} />
      )}
    </Page>
  )
}

/** 從地圖檔讀需要的那幾段。網址會過期，所以每次讀之前都重新拿。 */
const sourceOf = (name: string): Source => ({
  getKey: () => name,
  async getBytes(offset, length, signal) {
    const headers = { range: `bytes=${offset}-${offset + length - 1}` }
    const response = await fetch(mapUrl(name), { headers, signal: signal ?? null })
    if (response.status !== 206) throw new Error('讀不到地圖，請重新整理')
    const etag = response.headers.get('etag') ?? undefined
    return { data: await response.arrayBuffer(), ...(etag && { etag }) }
  },
})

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
        view = L.map(element, { minZoom: Math.max(0, header.maxZoom - 7), maxZoom: header.maxZoom + 3 })
        view.fitBounds([
          [header.minLat, header.minLon],
          [header.maxLat, header.maxLon],
        ])
        const layer = leafletLayer({
          url: tiles,
          flavor: 'light',
          lang: 'zh-Hant',
          maxDataZoom: header.maxZoom,
          // 這行版權標示一定要看得到。
          attribution: '© OpenStreetMap',
        })
        // 套件只記得 16 塊資料的地名，畫面大一點就不夠：來回縮放時會一直重排，整個分頁卡死。這行不能省。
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
