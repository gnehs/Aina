import type { ActorSnapshot } from './actor'

/**
 * How a picture becomes an avatar. The page that crops one shows what comes of it with the same rules, so
 * nothing here needs more than pixels (docs/decisions/42).
 */

/** Goes beside a name. Left out when there is none, or it is not for who asks. */
export type Image = { readonly image?: string }
/** What an avatar is drawn from. Without an image it is made of the id and the name. */
export type Face = { readonly id: string; readonly name: string } & Image
/** An agent comes with its person, whose picture is on its own when it is large enough. */
export type AgentFace = Face & { readonly owner: Face }

type HumanActor = Extract<ActorSnapshot, { kind: 'human' }>
type AgentActor = Extract<ActorSnapshot, { kind: 'agent' }>
/** Who did something, named as they were then, with the picture they have now. */
export type PicturedActor =
  | (HumanActor & Image)
  | (AgentActor & Image & { readonly onBehalfOf: AgentActor['onBehalfOf'] & Image })
  | Extract<ActorSnapshot, { kind: 'automation' }>

/** Pixels as red, green, blue and alpha, row after row, `side` by `side`. */
export type Square = { readonly side: number; readonly rgba: Uint8Array | Uint8ClampedArray }

export type Color = readonly [red: number, green: number, blue: number]

export const avatarPolicy = {
  /** Every avatar is this wide and high. */
  side: 256,
  /** The longest side of a picture that is opened. Its header is asked before anything is unpacked. */
  maxSourceSide: 4096,
  /** What a file from the library may weigh. */
  maxFileBytes: 10 * 1024 * 1024,
  /** What the page may send: it has already cropped, so even as a PNG this is plenty. */
  maxCroppedBytes: 512 * 1024,
  /** Far more than 256 by 256 takes. */
  maxStoredBytes: 256 * 1024,
  /** How far a picture can be zoomed into. */
  maxZoom: 5,
  /** How long a one-time upload address waits to be used. */
  linkMs: 15 * 60_000,
  /** How long a picture sent to such an address may take to arrive. */
  receiveMs: 60_000,
} as const

export type Size = { readonly width: number; readonly height: number }
/** The square that is kept: its middle in the picture's own pixels, and how far in. */
export type Crop = {
  readonly x: number
  readonly y: number
  /** 1: as much of the picture as a square can hold. */
  readonly zoom: number
}
/** The same, as parts of the picture's width and height. What is left out is the middle, not zoomed. */
export type Focus = {
  readonly x?: number | undefined
  readonly y?: number | undefined
  readonly zoom?: number | undefined
}

/** How wide and high the square is. */
export const sideOf = ({ width, height }: Size, { zoom }: Crop) => Math.min(width, height) / zoom

const within = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n))

/** The nearest one that lies inside the picture: past an edge it rests against it, so nothing is left blank. */
export function fitted(size: Size, crop: Crop): Crop {
  const zoom = within(crop.zoom, 1, avatarPolicy.maxZoom)
  const half = sideOf(size, { ...crop, zoom }) / 2
  return { x: within(crop.x, half, size.width - half), y: within(crop.y, half, size.height - half), zoom }
}

/** The square a focus asks for, in whole pixels. */
export function squareOf(size: Size, { x = 0.5, y = 0.5, zoom = 1 }: Focus = {}) {
  const crop = fitted(size, { x: x * size.width, y: y * size.height, zoom })
  const side = Math.max(1, Math.round(sideOf(size, crop)))
  return {
    side,
    left: within(Math.floor(crop.x - side / 2), 0, size.width - side),
    top: within(Math.floor(crop.y - side / 2), 0, size.height - side),
  }
}

/** Where a picture with see-through parts lies: `margin` of the whole is left on each side of it. */
const margin = 0.14
/** Behind a picture that is mostly dark, and behind one that is mostly light. The same in both themes. */
const behindDark: Color = [0xee, 0xf2, 0xea]
const behindLight: Color = [0x27, 0x33, 0x2c]
/** A few soft pixels at an edge do not make a picture see-through. */
const seeThroughShare = 0.01
/** With more of its edge covered than this, the picture was cut there, and room around it would show the cut. */
const cutShare = 0.3

/**
 * The square as an avatar: opaque, on the ground it needs. Only what the circle shows counts, so an icon whose
 * corners alone are see-through fills it, and so does a part of a larger picture. null: there is nothing to see.
 */
export function onGround({ side, rgba }: Square): (Square & { readonly ground: Color }) | null {
  const centre = (side - 1) / 2
  let inside = 0
  let seeThrough = 0
  let weight = 0
  let light = 0
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if ((x - centre) ** 2 + (y - centre) ** 2 > (side / 2) ** 2) continue
      const at = (y * side + x) * 4
      const [r = 0, g = 0, b = 0, a = 0] = [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]]
      inside++
      if (a < 250) seeThrough++
      weight += a
      light += a * (0.2126 * r + 0.7152 * g + 0.0722 * b)
    }
  }
  if (weight === 0) return null
  const ground = light / weight < 128 ? behindDark : behindLight
  const roomy = seeThrough / inside > seeThroughShare && coveredEdge({ side, rgba }) <= cutShare
  const whole = roomy ? Math.round(side / (1 - 2 * margin)) : side
  const before = Math.floor((whole - side) / 2)
  const out = new Uint8ClampedArray(whole * whole * 4)
  for (let at = 0; at < out.length; at++) out[at] = at % 4 === 3 ? 255 : (ground[at % 4] ?? 0)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const from = (y * side + x) * 4
      const to = ((y + before) * whole + x + before) * 4
      const a = (rgba[from + 3] ?? 0) / 255
      for (let c = 0; c < 3; c++) out[to + c] = (rgba[from + c] ?? 0) * a + (ground[c] ?? 0) * (1 - a)
    }
  }
  return { side: whole, rgba: out, ground }
}

/** How much of the outermost pixels, all the way round, hides what is behind it. */
function coveredEdge({ side, rgba }: Square): number {
  let covered = 0
  for (let i = 0; i < side; i++) {
    for (const pixel of [i, (side - 1) * side + i, i * side, i * side + side - 1]) {
      if ((rgba[pixel * 4 + 3] ?? 0) >= 250) covered++
    }
  }
  return covered / (side * 4)
}
