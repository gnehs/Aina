/** Fonts that come in pieces (@fontsource): which file of a stylesheet draws which characters. */
export type Span = [from: number, to: number]

export type FontPiece = {
  /** As the stylesheet names it, beside itself: `files/…woff2`. */
  readonly file: string
  /** Its `unicode-range`, as written and as numbers. */
  readonly range: string
  readonly spans: Span[]
}

export const spansOf = (range: string): Span[] =>
  range.split(',').map((said) => {
    const [from = '', to = from] = said.trim().slice(2).split('-')
    return [Number.parseInt(from, 16), Number.parseInt(to, 16)]
  })

export const covers = (spans: readonly Span[], point: number): boolean =>
  spans.some(([from, to]) => point >= from && point <= to)

export const fontPieces = (css: string): FontPiece[] =>
  [...css.matchAll(/url\(\.\/(files\/[^)]+)\)[^}]*?unicode-range: ([^;]+);/g)].map(([, file = '', range = '']) => ({
    file,
    range,
    spans: spansOf(range),
  }))
