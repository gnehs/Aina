/** Words from a page, made fit to be kept and shown: bounded, on one line, and unable to turn the text around them. */

/** Control characters, line and paragraph separators, and the marks that change the direction of text. */
const unruly = /[\p{Cc}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/gu

export function cut(s: string, most: number): string {
  if (s.length <= most) return s
  const last = s.charCodeAt(most - 1)
  return s.slice(0, last >= 0xd800 && last < 0xdc00 ? most - 1 : most)
}

export const plain = (s: string, most: number): string =>
  cut(
    cut(s, most * 4)
      .replace(unruly, ' ')
      .replace(/ {2,}/g, ' ')
      .trim(),
    most,
  )
