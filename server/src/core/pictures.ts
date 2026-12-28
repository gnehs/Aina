/** Smaller copies of pictures (docs/decisions/80): which sizes there are, and for which files one is made. */

/** The longest side of each, in pixels. No others, so the cache cannot be filled with every size. */
export const pictureSizes = { small: 640, large: 2560 } as const
export type PictureSize = keyof typeof pictureSizes

/** Raise it when the same original would come out differently: it is in the file's name and its ETag. */
export const pictureRecipe = 1

export const pictureLimits = {
  maxSourceBytes: 100 * 1024 * 1024,
  maxPixels: 64_000_000,
  /** What a child may hand back; a WebP of the large size is far below it. */
  maxMadeBytes: 16 * 1024 * 1024,
  /** A picture this small that a browser shows by itself is given as it is. */
  smallEnoughBytes: 64 * 1024,
} as const

export const sizeAsked = (value: string | null): PictureSize | null =>
  value === 'small' || value === 'large' ? value : null

/** By the type the bytes say (core/filetype.ts). true: a browser shows it by itself. */
const made: Readonly<Record<string, boolean>> = {
  'image/jpeg': true,
  'image/png': true,
  'image/webp': true,
  'image/bmp': true,
  'image/heic': false,
}

/** A kind a smaller one is made of that a browser cannot draw as it is. */
export const needsSmaller = (mime: string) => Object.hasOwn(made, mime) && made[mime] === false

/** Whether a smaller one is made of this file at all. Moving pictures are only known once opened. */
export function makesSmaller(file: { readonly mime: string; readonly size: number }): boolean {
  const shown = Object.hasOwn(made, file.mime) ? made[file.mime] : undefined
  if (shown === undefined || file.size > pictureLimits.maxSourceBytes) return false
  return !shown || file.size > pictureLimits.smallEnoughBytes
}
