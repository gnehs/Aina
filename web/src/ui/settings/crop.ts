/** Which square of a picture becomes the avatar. All lengths are in the picture's own pixels. */
import { avatarPolicy, type Crop, fitted, type Size, sideOf } from '../../../../server/src/core/avatar'

export { type Crop, fitted, type Size, sideOf }
export const { maxZoom } = avatarPolicy

export const whole = ({ width, height }: Size): Crop => ({ x: width / 2, y: height / 2, zoom: 1 })

/** Moves the picture under the square, by parts of the square: to the right is what a drag to the right does. */
export function moved(size: Size, crop: Crop, right: number, down: number): Crop {
  const side = sideOf(size, crop)
  return fitted(size, { ...crop, x: crop.x - right * side, y: crop.y - down * side })
}

/** Zooms with one point staying where it is, given from the square's middle in parts of the square. */
export function zoomed(size: Size, crop: Crop, zoom: number, at = { x: 0, y: 0 }): Crop {
  const next = Math.min(maxZoom, Math.max(1, zoom))
  const less = sideOf(size, crop) - sideOf(size, { ...crop, zoom: next })
  return fitted(size, { x: crop.x + at.x * less, y: crop.y + at.y * less, zoom: next })
}
