import type { LatLngBoundsLiteral, LatLngTuple } from 'leaflet'
import { fill } from './fill'
import type { Hotel } from './trip'
import { words } from './words'

/** aina.json 的 maps 裡，放大才看的那幾塊。 */
export const CLOSE: Record<string, LatLngBoundsLiteral> = {
  sapporo: [
    [42.98, 140.96],
    [43.24, 141.46],
  ],
  chitose: [
    [42.74, 141.62],
    [42.83, 141.75],
  ],
  furano: [
    [43.32, 142.33],
    [43.8, 142.66],
  ],
}
export const START: { at: LatLngTuple; zoom: number } = { at: [43.3, 141.7], zoom: 8 }
/** 飯店是虛構的，Google 上找不到，所以開那一站。 */
export const hotelMap = (h: Hotel) => fill(words.station, { name: h.city })
