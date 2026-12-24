import { type Focus, type Square, squareOf } from '../../core/avatar'
import type { Pixels } from '../../core/png'

/**
 * The square of a picture that `focus` asks for, at most `most` wide. Each new pixel is the average of what it covers,
 * each colour counting as much as it can be seen. Bun's own resize lets the colour under see-through pixels
 * into the edges.
 */
export function cut({ width, height, channels, data }: Pixels, most: number, focus?: Focus): Square {
  const { side: from, left, top } = squareOf({ width, height }, focus)
  const side = Math.min(from, most)
  const sums = new Float64Array(side * side * 4)
  for (let y = 0; y < from; y++) {
    for (const [row, tall] of shares(y, from, side)) {
      for (let x = 0; x < from; x++) {
        const at = ((y + top) * width + x + left) * channels
        const alpha = channels === 4 ? (data[at + 3] ?? 0) : 255
        if (alpha === 0) continue
        const first = Math.floor((x * side) / from)
        const second = Math.min(side - 1, Math.floor(((x + 1) * side - 1) / from))
        const wide = first === second ? 1 : ((first + 1) * from - x * side) / side
        for (let column = first; column <= second; column++) {
          const seen = tall * (column === first ? wide : 1 - wide) * alpha
          const to = (row * side + column) * 4
          sums[to] = (sums[to] ?? 0) + seen * (data[at] ?? 0)
          sums[to + 1] = (sums[to + 1] ?? 0) + seen * (data[at + 1] ?? 0)
          sums[to + 2] = (sums[to + 2] ?? 0) + seen * (data[at + 2] ?? 0)
          sums[to + 3] = (sums[to + 3] ?? 0) + seen
        }
      }
    }
  }
  const rgba = new Uint8ClampedArray(sums.length)
  const covered = (from / side) ** 2
  for (let at = 0; at < sums.length; at += 4) {
    const seen = sums[at + 3] ?? 0
    if (seen === 0) continue
    for (let c = 0; c < 3; c++) rgba[at + c] = (sums[at + c] ?? 0) / seen
    rgba[at + 3] = seen / covered
  }
  return { side, rgba }
}

/** The one or two of `side` lines that line `i` of `from` falls into, with how much of it each gets. */
function shares(i: number, from: number, side: number): [number, number][] {
  const first = Math.floor((i * side) / from)
  const second = Math.floor(((i + 1) * side - 1) / from)
  const share = first === second ? 1 : ((first + 1) * from - i * side) / side
  return first === second
    ? [[first, 1]]
    : [
        [first, share],
        [second, 1 - share],
      ]
}
