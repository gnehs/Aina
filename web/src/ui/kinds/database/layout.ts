/** Column widths and what fits on screen, in pixels. The CSS gets them as custom properties. */
import type { Column, ColumnType, ViewConfig } from '../../../../../server/src/kinds/database/model'

export type Layout = {
  readonly compact: boolean
  readonly rowHeight: number
  readonly headHeight: number
  readonly footHeight: number
  readonly gutter: number
  readonly add: number
}
/** `compact` is for phones and touch: taller rows, narrower columns, and only the first column stays put. */
export const layoutFor = (compact: boolean): Layout =>
  compact
    ? { compact, rowHeight: 44, headHeight: 44, footHeight: 44, gutter: 36, add: 48 }
    : { compact, rowHeight: 38, headHeight: 34, footHeight: 38, gutter: 48, add: 44 }

const widths: { readonly [T in ColumnType]: readonly [wide: number, compact: number] } = {
  text: [220, 150],
  number: [110, 84],
  date: [172, 120],
  bool: [84, 64],
  select: [120, 96],
  multi: [190, 140],
  url: [200, 140],
  file: [190, 130],
  relation: [200, 140],
}
const COMPACT_MAX = 220
export const MIN_WIDTH = 60
export const MAX_WIDTH = 1000

export function widthOf(column: Column, first: boolean, config: ViewConfig, layout: Layout): number {
  const [wide, compact] = widths[column.type]
  const own = config.widths[column.id]
  if (layout.compact) return Math.min(own ?? compact, first ? 150 : COMPACT_MAX)
  return own ?? (first ? 240 : wide)
}
