/**
 * The pictures of a PDF (docs/decisions/87): no larger than the large size of decision 80, so the file stays
 * small enough to send. Where no copy can be made the original goes, if the browser draws its kind.
 */
import { open } from 'node:fs/promises'
import { headerBytes, imageSizeOf, imageTypes } from '../core/image-size'
import { makesSmaller, pictureLimits, pictureSizes } from '../core/pictures'
import { printablePicture } from '../kinds/files/smaller/make'
import type { ImageSource } from './shape'

/** After this long no more copies are begun, so that the request is answered in time. */
const budgetMs = 15_000
const atOnce = 2
/** The browser takes a picture in one message, which has a limit. */
const maxSentBytes = 20 * 1024 * 1024

async function tooManyPixels(path: string): Promise<boolean> {
  const file = await open(path, 'r')
  try {
    const head = Buffer.alloc(headerBytes)
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    const is = imageSizeOf(head.subarray(0, bytesRead))
    return !!is && is.width * is.height > pictureLimits.maxPixels
  } finally {
    await file.close()
  }
}

/** `images` comes back with a number on each that can be shown, and `pictures` is in that order. */
export async function printPictures(
  images: Readonly<Record<string, ImageSource>>,
  owner: string,
  to: (n: number) => string,
) {
  const until = Date.now() + budgetMs
  const sources = [...new Map(Object.values(images).map((i) => [i.path, i])).values()]
  const ready = new Map<string, { path: string; type: string }>()
  let next = 0
  async function work() {
    for (let n = next++; n < sources.length; n = next++) {
      const source = sources[n] as ImageSource
      if (makesSmaller(source) && Date.now() < until) {
        const type = await printablePicture(owner, { from: source.path, to: to(n), side: pictureSizes.large })
        if (type) {
          ready.set(source.path, { path: to(n), type })
          continue
        }
      }
      if (imageTypes.has(source.mime) && source.size <= maxSentBytes && !(await tooManyPixels(source.path))) {
        ready.set(source.path, { path: source.path, type: source.mime })
      }
    }
  }
  await Promise.all(Array.from({ length: atOnce }, work))
  const paths = [...ready.keys()]
  return {
    pictures: paths.map((path) => ready.get(path) as { path: string; type: string }),
    images: Object.fromEntries(
      Object.entries(images).map(([id, i]) => [id, ready.has(i.path) ? { ...i, number: paths.indexOf(i.path) } : i]),
    ),
  }
}
