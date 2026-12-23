/** Which square of a picture becomes the avatar. All lengths are in the picture's own pixels. */
export type Size = { readonly width: number; readonly height: number }
export type Crop = {
  /** The middle of the square. */
  readonly x: number
  readonly y: number
  /** 1: as much of the picture as a square can hold. */
  readonly zoom: number
}

export const maxZoom = 5

export const whole = ({ width, height }: Size): Crop => ({ x: width / 2, y: height / 2, zoom: 1 })

/** How wide and high the square is. */
export const sideOf = ({ width, height }: Size, { zoom }: Crop) => Math.min(width, height) / zoom

const within = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n))

/** The nearest one that lies inside the picture. */
export function fitted(size: Size, crop: Crop): Crop {
  const zoom = within(crop.zoom, 1, maxZoom)
  const half = sideOf(size, { ...crop, zoom }) / 2
  return { x: within(crop.x, half, size.width - half), y: within(crop.y, half, size.height - half), zoom }
}

/** Moves the picture under the square, by parts of the square: to the right is what a drag to the right does. */
export function moved(size: Size, crop: Crop, right: number, down: number): Crop {
  const side = sideOf(size, crop)
  return fitted(size, { ...crop, x: crop.x - right * side, y: crop.y - down * side })
}

/** Zooms with one point staying where it is, given from the square's middle in parts of the square. */
export function zoomed(size: Size, crop: Crop, zoom: number, at = { x: 0, y: 0 }): Crop {
  const next = within(zoom, 1, maxZoom)
  const less = sideOf(size, crop) - sideOf(size, { ...crop, zoom: next })
  return fitted(size, { x: crop.x + at.x * less, y: crop.y + at.y * less, zoom: next })
}
