import { readFileSync } from 'node:fs'
import { type CoverColor, coverColors } from '../core/covers'
import { isIcon } from '../core/icons'
import { writePng } from '../core/png'
import { drawingsIn } from '../core/solar-drawings'
import { solarDrawings } from './platform'

/**
 * An app's icon for a home screen (docs/decisions/55): the one its node has in Aina, in white on the
 * colour of its cover. Phones take a PNG and no SVG, so it is drawn here. Nothing an app sends is in it.
 */
const pictures = {
  /** For an iPhone, which rounds the corners itself. */
  touch: { side: 180, round: false },
  small: { side: 192, round: true },
  large: { side: 512, round: true },
  /** Android cuts a shape of its own out of this one, as small as a circle over 80% of it. */
  shaped: { side: 512, round: false },
} as const

/** What the tree shows for an app without an icon of its own (web/src/ui/icons.tsx). */
export const usualIcon = 'window-frame'
/** The icons' own grid, and how much of the picture it fills. */
const grid = 24
const share = 0.54
const roundness = 0.225

type Point = readonly [x: number, y: number]
type Shape = { readonly outlines: readonly (readonly Point[])[]; readonly evenOdd: boolean }

/** The set is drawn with these six letters and nothing else (picture.test.ts). */
function outlinesOf(d: string): Point[][] {
  const outlines: Point[][] = []
  let line: Point[] = []
  let [x, y] = [0, 0]
  for (const [, letter = '', rest = ''] of d.matchAll(/([A-Z])([^A-Z]*)/gi)) {
    const n = [...rest.matchAll(/-?(?:\d+\.?\d*|\.\d+)/g)].map(Number)
    const at = (i: number) => n[i] ?? 0
    const size = { M: 2, L: 2, H: 1, V: 1, C: 6 }[letter] ?? 0
    for (let i = 0; size && i < n.length; i += size) {
      if (letter === 'C') {
        const from = [x, y] as const
        for (let s = 1; s <= 12; s++) {
          const t = s / 12
          const u = 1 - t
          const on = (k: 0 | 1) =>
            u ** 3 * from[k] + 3 * u * u * t * at(i + k) + 3 * u * t * t * at(i + 2 + k) + t ** 3 * at(i + 4 + k)
          line.push([on(0), on(1)])
        }
        ;[x, y] = [at(i + 4), at(i + 5)]
        continue
      }
      if (letter === 'M' && i === 0) {
        line = []
        outlines.push(line)
      }
      if (letter !== 'V') x = at(i)
      if (letter !== 'H') y = at(letter === 'V' ? i : i + 1)
      line.push([x, y])
    }
  }
  return outlines
}

/** One icon of the set is a circle, and all the others are paths. */
const circle = (x: number, y: number, r: number): Point[] =>
  Array.from({ length: 64 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 32), y + r * Math.sin((i * Math.PI) / 32)])

function shapesOf(name: string): Shape[] {
  read ??= drawingsIn(readFileSync(solarDrawings, 'utf8'))
  return [...(read.get(name) ?? '').matchAll(/<(path|circle) ([^>]*)>/g)].map(([, kind, said = '']) => {
    const of = (attribute: string) => said.match(new RegExp(`(?:^| )${attribute}="([^"]*)"`))?.[1] ?? ''
    const outlines =
      kind === 'circle' ? [circle(Number(of('cx')), Number(of('cy')), Number(of('r')))] : outlinesOf(of('d'))
    return { outlines, evenOdd: of('fill-rule') === 'evenodd' }
  })
}
let read: ReadonlyMap<string, string> | null = null

const named = (icon: string | null): string => (icon !== null && isIcon(icon) ? icon : usualIcon)

/** An app's icon as a drawing its own page can cut a shape out of, in any colour and at any size. */
export function appDrawing(icon: string | null): string {
  read ??= drawingsIn(readFileSync(solarDrawings, 'utf8'))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid} ${grid}">${read.get(named(icon)) ?? ''}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** How much of each pixel a shape covers, 0 to 1. Sideways it is exact; downwards, four lines to a pixel. */
function cover(shape: Shape, side: number, scale: number, offset: number): Float32Array {
  const lines = 4
  const covered = new Float32Array(side * side)
  const place = (v: number) => v * scale + offset
  const edges = shape.outlines.flatMap((line) =>
    line.map((from, i) => {
      const to = line[(i + 1) % line.length] ?? from
      return [place(from[0]), place(from[1]), place(to[0]), place(to[1])] as const
    }),
  )
  for (let row = 0; row < side * lines; row++) {
    const y = (row + 0.5) / lines
    const crossed = edges
      .flatMap(([x1, y1, x2, y2]) =>
        y1 <= y === y2 <= y ? [] : [{ x: x1 + ((y - y1) / (y2 - y1)) * (x2 - x1), turn: y2 > y1 ? 1 : -1 }],
      )
      .toSorted((a, b) => a.x - b.x)
    let turns = 0
    for (const [i, { x, turn }] of crossed.entries()) {
      turns += turn
      const until = crossed[i + 1]?.x ?? x
      if (shape.evenOdd ? i % 2 : turns === 0) continue
      const start = Math.floor(y) * side
      for (let px = Math.max(0, Math.floor(x)); px < Math.min(side, until); px++) {
        const part = Math.min(px + 1, until) - Math.max(px, x)
        covered[start + px] = (covered[start + px] ?? 0) + Math.max(0, part) / lines
      }
    }
  }
  return covered
}

/** `round`: with corners of its own, for where nothing cuts them. */
function draw(shapes: readonly Shape[], color: CoverColor, side: number, round: boolean): Buffer {
  const ground = [...Buffer.from(coverColors[color].main.slice(1), 'hex')]
  const scale = (side * share) / grid
  const covers = shapes.map((shape) => cover(shape, side, scale, (side * (1 - share)) / 2))
  const pixels = new Uint8ClampedArray(side * side * 4)
  const radius = side * roundness
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const i = y * side + x
      const white = 1 - covers.reduce((left, c) => left * (1 - Math.min(1, c[i] ?? 0)), 1)
      for (const k of [0, 1, 2] as const) {
        const under = ground[k] ?? 0
        pixels[i * 4 + k] = under + (255 - under) * white
      }
      const past = (v: number) => Math.max(0, radius - v - 0.5, v + 0.5 - (side - radius))
      const corner = round ? radius - Math.hypot(past(x), past(y)) + 0.5 : 1
      pixels[i * 4 + 3] = 255 * Math.min(1, Math.max(0, corner))
    }
  }
  return writePng(side, pixels)
}

const drawn = new Map<string, string>()
const kept = 400

/**
 * As an address that has the picture in it, so that nobody has to be let in to ask for one: an iPhone asks for
 * a manifest's icons without the login. `icon`: as the node has it. One that is not in the set, from before
 * there was one, shows as none.
 */
export function appPicture(icon: string | null, color: CoverColor, size: keyof typeof pictures): string {
  const name = named(icon)
  const key = `${name} ${color} ${size}`
  const had = drawn.get(key)
  if (had) {
    // The one longest unused goes first.
    drawn.delete(key)
    drawn.set(key, had)
    return had
  }
  const { side, round } = pictures[size]
  const picture = `data:image/png;base64,${draw(shapesOf(name), color, side, round).toString('base64')}`
  if (drawn.size >= kept) drawn.delete(drawn.keys().next().value ?? '')
  drawn.set(key, picture)
  return picture
}
