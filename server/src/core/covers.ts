/**
 * What an app's cover and its icon on a home screen look like (docs/decisions/81): the colours there are to
 * choose from, the templates, and what aina.json may say about them.
 */
import type { NodeId } from './ids'
import type { LookWish } from './looks'

export const coverSize = { width: 1200, height: 630 } as const

/** Text and shapes stand on `deep` and `pale`, and white shapes on `main`. covers.test.ts holds them apart. */
export type Hues = { readonly deep: string; readonly main: string; readonly pale: string }
export const coverColors = {
  red: { deep: '#8c1f28', main: '#d2434d', pale: '#fdeeee' },
  orange: { deep: '#853510', main: '#d15f22', pale: '#fdf1e8' },
  amber: { deep: '#6b4400', main: '#a96d00', pale: '#fcf3dc' },
  olive: { deep: '#434d14', main: '#6d7d1c', pale: '#f3f5df' },
  green: { deep: '#0f5535', main: '#17834f', pale: '#eaf6ef' },
  teal: { deep: '#0b5257', main: '#0f8088', pale: '#e6f5f5' },
  sky: { deep: '#0c4a75', main: '#1779b8', pale: '#e8f4fc' },
  blue: { deep: '#1d3f8f', main: '#2f6bd0', pale: '#edf3fd' },
  indigo: { deep: '#37338f', main: '#5b57ce', pale: '#f0f0fd' },
  purple: { deep: '#5a2a86', main: '#8b4bc4', pale: '#f6effc' },
  pink: { deep: '#85214f', main: '#c9447f', pale: '#fdeef5' },
  gray: { deep: '#333c3a', main: '#5d6a66', pale: '#f1f4f3' },
} as const satisfies Record<string, Hues>
export type CoverColor = keyof typeof coverColors
export const coverColorNames = Object.keys(coverColors) as [CoverColor, ...CoverColor[]]
/** Of the words on `pale`. */
export const coverInks = { ink: '#161c1a', muted: '#4c5754' } as const

export const coverTemplates = ['plain', 'bold', 'points'] as const
export type CoverTemplate = (typeof coverTemplates)[number]

/** As many letters of a wide script as fit where they are drawn. A Latin letter takes half as much. */
export const coverLimits = { line: 40, points: 4, point: 11 } as const
/** How many wide letters a text is as long as. */
export const coverLength = (s: string): number =>
  [...s].reduce((sum, c) => sum + (/^[^\u3000-\uffff]$/.test(c) ? 0.5 : 1), 0)

/** What aina.json says. Whatever it leaves out has a good default. */
export type CoverWish = {
  readonly template?: CoverTemplate | undefined
  readonly color?: CoverColor | undefined
  readonly line?: string | undefined
  readonly points?: readonly string[] | undefined
}

/** The cover a version draws itself, as it was drawn when it was built. `ground`: the colour at its bottom left. */
export type OwnCover = { readonly type: 'png' | 'jpeg'; readonly ground: string }

/**
 * The colour of an app's pages (docs/decisions/83) and of its cover and icon. Each may be named in its own place,
 * and the one that is not takes the other's, so that they match unless an app says otherwise.
 */
export function colorsOf(
  node: NodeId,
  wish: { readonly cover?: CoverWish; readonly look?: LookWish } | undefined,
): { readonly page: CoverColor; readonly cover: CoverColor } {
  const [page, cover] = [wish?.look?.color, wish?.cover?.color]
  const own = page ?? cover ?? ownColor(node)
  return { page: own, cover: cover ?? own }
}

/**
 * An app that names no colour keeps this one for good: it comes from the node alone, so neither a new name nor
 * another icon changes it.
 */
function ownColor(node: NodeId): CoverColor {
  const [first] = coverColorNames
  let sum = 0
  for (const c of node) sum = (sum * 31 + c.charCodeAt(0)) >>> 0
  return coverColorNames[sum % coverColorNames.length] ?? first
}

export const templateOf = (wish: CoverWish | undefined): CoverTemplate =>
  wish?.template ?? (wish?.points?.length ? 'points' : 'bold')

/** In the app's folder. */
export const coverFile = 'cover.html'
/** What it may show of that folder. */
export const coverPictures = { count: 8, bytes: 4 * 1024 * 1024 } as const
/** Chat apps leave out previews of pictures that are much larger than the first. */
export const coverBytes = { asPng: 300 * 1024, most: 2 * 1024 * 1024 } as const
