import { isKnown, type Known, type Prize } from './stores'
import { words } from './words'

export const TOMATO = '#d42a1a'
export const MANGO = '#ffbe1a'
export const INDIGO = '#2f6be0'
export const INK = '#1c1c1e'
export const PINE = '#1f7a5c'

const looks: Record<Known, { kind: string; unit: string }> = {
  plate: { kind: 'is-plate', unit: words.plateUnit },
  sweet: { kind: 'is-sweet', unit: words.sweetUnit },
  bib: { kind: 'is-bib', unit: words.bibUnit },
}

/** 後來加的獎共用一個樣子，寫獎項名稱的前幾個字。 */
const lookOf = (prize: Prize) =>
  isKnown(prize) ? looks[prize] : { kind: 'is-other', unit: [...prize].slice(0, 4).join('') }

/** 獎項的牌子：紅色方牌、黃色圓牌、藍色尖牌，後來加的獎是綠色。藍色的沒有得獎數，只寫名字。 */
export function Tag({ prize, count, big }: { prize: Prize; count: number; big?: boolean }) {
  const { kind, unit } = lookOf(prize)
  return (
    <span className={`tag ${kind}${big ? ' is-big' : ''}`}>
      {prize !== 'bib' && <b>{count}</b>}
      {unit}
    </span>
  )
}

/** 清單左邊的牌子，和地圖上的標記同一個樣子。 */
export function Marker({ prize, count }: { prize: Prize; count: number }) {
  const { kind, unit } = lookOf(prize)
  return (
    <span className={`marker ${kind}`}>
      {prize !== 'bib' && count}
      <small>{unit}</small>
    </span>
  )
}

export function Swatch({ prize }: { prize: Prize }) {
  return <i className={`swatch ${lookOf(prize).kind}`} aria-hidden="true" />
}
