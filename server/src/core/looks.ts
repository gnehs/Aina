/**
 * What an app's aina.json may say of how its pages look (docs/decisions/83). @aina/ui draws it, from the marks
 * adapters/pages.ts puts on the page. The colours are the covers', and which one a page has is in covers.ts.
 */
import type { CoverColor } from './covers'

/** tool: to come back to and work in. story: to read. poster: an invitation or an event. */
export const lookStyles = ['tool', 'story', 'poster'] as const
export type LookStyle = (typeof lookStyles)[number]
/** Left out: neither. */
export const lookDensities = ['compact', 'roomy'] as const
export type LookDensity = (typeof lookDensities)[number]

export type LookWish = {
  readonly style: LookStyle
  readonly density?: LookDensity | undefined
  readonly color?: CoverColor | undefined
}
/** Of one version, with everything decided. */
export type Look = {
  readonly style: LookStyle
  readonly density: LookDensity | null
  readonly color: CoverColor
}
