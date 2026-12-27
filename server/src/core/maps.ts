/**
 * The maps an app declares (docs/decisions/79): a piece of the world, down to one zoom level. Every app that
 * declares the same piece shares the one file Aina cuts for it.
 */
import { text } from './text'

export type Bbox = readonly [west: number, south: number, east: number, north: number]
export type MapArea = { readonly bbox: Bbox; readonly maxzoom: number }
/** `maxZoom`: the most detail the map data has. `maxBytes`: of one map. */
export const mapLimits = { perVersion: 5, maxZoom: 15, maxBytes: 1e9 } as const

/** What one entry of `maps` in aina.json says, or what to change about it, in the language of now. */
export function readMapArea(raw: unknown): { readonly area: MapArea } | { readonly problem: string } {
  const say = text.apps.build.maps
  const no = (problem: string) => ({ problem })
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return no(say.shape)
  const { bbox, maxzoom = mapLimits.maxZoom, ...rest } = raw as Record<string, unknown>
  const unknown = Object.keys(rest)
  if (unknown.length) return no(say.unknown(unknown.join(', ')))
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return no(say.shape)
  const [west, south, east, north] = bbox as [number, number, number, number]
  if (Math.abs(south) > 90 || Math.abs(north) > 90) return no(say.swapped)
  if (Math.abs(west) > 180 || Math.abs(east) > 180) return no(say.longitude)
  if (south >= north) return no(say.southNorth)
  if (west >= east) return no(say.westEast)
  if (!Number.isInteger(maxzoom) || (maxzoom as number) < 0 || (maxzoom as number) > mapLimits.maxZoom) {
    return no(say.maxzoom(mapLimits.maxZoom))
  }
  return { area: { bbox: [west, south, east, north], maxzoom: maxzoom as number } }
}
